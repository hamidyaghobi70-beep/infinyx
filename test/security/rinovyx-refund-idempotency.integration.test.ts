import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);

postgresDescribe("RINOVYX manual refund idempotency PostgreSQL concurrency", () => {
  let admin: Pool;
  let retryPool: Pool;
  let retryApplicationName: string;

  beforeAll(() => {
    if (!databaseUrl) throw new Error("PostgreSQL integration database URL is required.");
    admin = new Pool({ connectionString: databaseUrl, ssl: false, max: 4 });
    const retryUrl = new URL(databaseUrl);
    retryApplicationName = `rinovyx-refund-retry-${randomUUID()}`;
    retryUrl.searchParams.set("application_name", retryApplicationName);
    retryPool = new Pool({ connectionString: retryUrl.toString(), ssl: false, max: 1 });
  });

  afterAll(async () => {
    await retryPool?.end();
    await admin?.end();
  });

  it("observes a committed retry after waiting on the order lock instead of returning a stale not-eligible result", async () => {
    const tenantId = `refund-race-${randomUUID()}`;
    const storeSlug = `refund-race-${randomUUID().replaceAll("-", "").slice(0, 16)}`;
    const orderId = randomUUID();
    const actorId = randomUUID();
    const provisionerId = randomUUID();
    const evidenceReviewId = randomUUID();
    const refundReference = `refund-${randomUUID()}`;
    const objectDigest = "a".repeat(64);
    const objectKey = `refund-evidence/${evidenceReviewId}/${objectDigest}`;
    const bankTransactionId = `bank-${randomUUID()}`;
    const transferReference = `transfer-${randomUUID()}`;
    const idempotencyKey = `retry-${randomUUID()}`;
    const beneficiaryAccountRef = "bankref:fixture-1234";
    const contentType = "application/pdf";
    const sizeBytes = 12;
    const amountMinorUnits = 1000;
    const currencyCode = "USD";
    const reviewReason = "Verified retry fixture";
    const bankSettledAt = new Date(Date.now() - 60_000);

    await admin.query(
      `INSERT INTO public.tenants
         (id, name, currency_code, currency_minor_unit_exponent,
          storefront_slug, storefront_status, storefront_published_at)
       VALUES ($1, 'Refund retry fixture', 'USD', 2, $2, 'published', clock_timestamp())`,
      [tenantId, storeSlug]
    );
    await admin.query("INSERT INTO public.users (id) VALUES ($1::uuid), ($2::uuid)", [actorId, provisionerId]);
    await admin.query(
      "INSERT INTO public.platform_staff_accounts (user_id, created_by_user_id) VALUES ($1::uuid, $2::uuid)",
      [actorId, provisionerId]
    );
    await admin.query(
      "INSERT INTO public.platform_staff_role_assignments (user_id, role_key, assigned_by_user_id) VALUES ($1::uuid, 'platform_finance_refund_operator', $2::uuid)",
      [actorId, provisionerId]
    );
    await admin.query(
      `INSERT INTO public.orders
         (order_id, tenant_id, status, currency_code, currency_minor_unit_exponent,
          subtotal_minor_units, total_minor_units)
       VALUES ($1::uuid, $2, 'draft', 'USD', 2, 0, 0)`,
      [orderId, tenantId]
    );

    const holder = await admin.connect();
    const retryClient = await retryPool.connect();
    let holderCommitted = false;
    let retryTransactionOpen = false;
    try {
      await holder.query("BEGIN");
      await holder.query(
        "SELECT order_id FROM public.orders WHERE tenant_id=$1 AND order_id=$2::uuid FOR UPDATE",
        [tenantId, orderId]
      );

      await retryClient.query("SELECT set_config('application_name', $1, false)", [retryApplicationName]);
      await retryClient.query("BEGIN");
      retryTransactionOpen = true;
      await retryClient.query("SELECT set_config('app.user_id', $1, true)", [actorId]);
      await retryClient.query("SET LOCAL ROLE infinyx_app");
      const callPromise = retryClient.query<{ result: { kind: string; evidenceReviewId?: string } }>(
        `SELECT public.platform_complete_manual_refund(
           $1::uuid,$2::uuid,$3::text,$4::uuid,$5::text,$6::text,$7::text,$8::integer,
           $9::text,$10::text,$11::timestamptz,$12::text,$13::text,$14::bigint,
           $15::text,$16::text,$17::text
         ) AS result`,
        [
          actorId, evidenceReviewId, tenantId, orderId, refundReference, objectKey,
          contentType, sizeBytes, objectDigest, bankTransactionId, bankSettledAt,
          beneficiaryAccountRef, transferReference, amountMinorUnits, currencyCode,
          reviewReason, idempotencyKey
        ]
      );

      let waiting = false;
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        const activity = await admin.query<{ waiting: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM pg_catalog.pg_stat_activity
              WHERE application_name=$1 AND state='active'
                AND wait_event_type='Lock'
                AND query ILIKE '%platform_complete_manual_refund%'
           ) AS waiting`,
          [retryApplicationName]
        );
        if (activity.rows[0]?.waiting) {
          waiting = true;
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      if (!waiting) throw new Error("Retry transaction did not reach the expected order-row lock.");

      await holder.query(
        `INSERT INTO public.rinovyx_refund_bank_evidence_reviews (
           evidence_review_id,tenant_id,order_id,refund_reference,object_key,content_type,
           size_bytes,sha256,bank_transaction_id,bank_settled_at,beneficiary_account_ref,
           transfer_reference,amount_minor_units,currency_code,reviewer_user_id,
           review_reason,idempotency_key
         ) VALUES (
           $1::uuid,$2,$3::uuid,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::uuid,$16,$17
         )`,
        [
          evidenceReviewId, tenantId, orderId, refundReference, objectKey, contentType,
          sizeBytes, objectDigest, bankTransactionId, bankSettledAt, beneficiaryAccountRef,
          transferReference, amountMinorUnits, currencyCode, actorId, reviewReason,
          idempotencyKey
        ]
      );
      await holder.query("COMMIT");
      holderCommitted = true;

      const retry = await callPromise;
      expect(retry.rows[0]?.result).toEqual({
        kind: "already_completed",
        evidenceReviewId
      });
      await retryClient.query("COMMIT");
      retryTransactionOpen = false;

      const readClient = await admin.connect();
      try {
        await readClient.query("BEGIN");
        await readClient.query("SELECT set_config('app.user_id', $1, true)", [actorId]);
        await readClient.query("SET LOCAL ROLE infinyx_app");
        const read = await readClient.query<{ result: Record<string, unknown> | null }>(
          "SELECT public.platform_read_manual_refund_evidence($1::uuid,$2::uuid,$3::text) AS result",
          [actorId, orderId, refundReference]
        );
        expect(read.rows[0]?.result).toEqual({
          evidenceReviewId,
          objectKey,
          contentType,
          sizeBytes,
          sha256: objectDigest
        });
        const audit = await readClient.query<{ recorded: boolean }>(
          "SELECT public.platform_record_manual_refund_evidence_viewed($1::uuid,$2::uuid) AS recorded",
          [actorId, evidenceReviewId]
        );
        expect(audit.rows[0]?.recorded).toBe(true);
        await readClient.query("COMMIT");
      } catch (error) {
        await readClient.query("ROLLBACK");
        throw error;
      } finally {
        readClient.release();
      }

      const readAudit = await admin.query<{ count: string }>(
        `SELECT count(*)::text AS count
           FROM public.security_audit_events
          WHERE correlation_id=$1::uuid
            AND actor_user_id=$2::uuid
            AND resource_type='rinovyx.refund.evidence'
            AND resource_id=$1::uuid::text
            AND reason_code='manual_refund_evidence_viewed'`,
        [evidenceReviewId, actorId]
      );
      expect(readAudit.rows[0]?.count).toBe("1");

      const unauthorizedActorId = randomUUID();
      await admin.query("INSERT INTO public.users (id) VALUES ($1::uuid)", [unauthorizedActorId]);
      const deniedClient = await admin.connect();
      try {
        await deniedClient.query("BEGIN");
        await deniedClient.query("SELECT set_config('app.user_id', $1, true)", [unauthorizedActorId]);
        await deniedClient.query("SET LOCAL ROLE infinyx_app");
        await expect(deniedClient.query(
          "SELECT public.platform_read_manual_refund_evidence($1::uuid,$2::uuid,$3::text)",
          [unauthorizedActorId, orderId, refundReference]
        )).rejects.toMatchObject({ code: "42501" });
        await deniedClient.query("ROLLBACK");
      } finally {
        deniedClient.release();
      }

      const deniedReadAudit = await admin.query<{ count: string }>(
        `SELECT count(*)::text AS count
           FROM public.security_audit_events
          WHERE correlation_id=$1::uuid
            AND resource_type='rinovyx.refund.evidence'
            AND reason_code='manual_refund_evidence_viewed'`,
        [evidenceReviewId]
      );
      expect(deniedReadAudit.rows[0]?.count).toBe("1");
    } finally {
      if (!holderCommitted) await holder.query("ROLLBACK");
      if (retryTransactionOpen) await retryClient.query("ROLLBACK").catch(() => undefined);
      retryClient.release();
      holder.release();
    }
  }, 30_000);
});
