import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createRinovyxPhoneOtpChallenge, createRinovyxPhoneOtpVerificationProof } from "../../src/core/rinovyx-phone-otp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

const databaseUrl = process.env.INFINYX_POSTGRES_INTEGRATION_URL;
const postgresDescribe = describe.skipIf(!databaseUrl);
const policyVersion = "rinovyx-flat-7-percent-eight-categories-v1";
const policyDigest = "5c6746121268a226fb34890be0fdf511fc96f367b9b184abb049c976f084b299";
const depositMinorUnits = 7_000;
const productTotalMinorUnits = 100_000;

postgresDescribe("RINOVYX two-hour financial settlement PostgreSQL integration", () => {
  let admin: Pool;
  let appPool: Pool;
  let fixtureRoleName: string | undefined;

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("PostgreSQL integration database URL is required.");
    admin = new Pool({ connectionString: databaseUrl, ssl: false, max: 8 });
    fixtureRoleName = `rinovyx_financial_fixture_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    const password = randomBytes(32).toString("hex");
    await admin.query(
      `CREATE ROLE ${fixtureRoleName} LOGIN PASSWORD '${password}' INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`
    );
    await admin.query(`GRANT infinyx_app TO ${fixtureRoleName}`);
    const appUrl = new URL(databaseUrl);
    appUrl.username = fixtureRoleName;
    appUrl.password = password;
    appPool = new Pool({ connectionString: appUrl.toString(), ssl: false, max: 4 });
  }, 30_000);

  afterAll(async () => {
    await appPool?.end();
    if (fixtureRoleName) await admin?.query(`DROP ROLE IF EXISTS ${fixtureRoleName}`);
    await admin?.end();
  });

  it("keeps OTP digests and challenge mutation outside direct application-role privileges", async () => {
    const privileges = await admin.query<{
      can_read_digest: boolean;
      can_update_challenge: boolean;
      can_insert_verified_at: boolean;
      can_insert_digest: boolean;
      can_read_metadata: boolean;
      can_execute_verifier: boolean;
    }>(
      `SELECT
         has_column_privilege($1,'public.rinovyx_phone_otp_challenges','code_digest','SELECT') AS can_read_digest,
         has_table_privilege($1,'public.rinovyx_phone_otp_challenges','UPDATE') AS can_update_challenge,
         has_column_privilege($1,'public.rinovyx_phone_otp_challenges','verified_at','INSERT') AS can_insert_verified_at,
         has_column_privilege($1,'public.rinovyx_phone_otp_challenges','code_digest','INSERT') AS can_insert_digest,
         has_column_privilege($1,'public.rinovyx_phone_otp_challenges','phone_fingerprint','SELECT') AS can_read_metadata,
         has_function_privilege($1,'public.rinovyx_verify_phone_otp_challenge(text,uuid,uuid,text,bytea)','EXECUTE') AS can_execute_verifier`,
      [fixtureRoleName]
    );
    expect(privileges.rows[0]).toEqual({
      can_read_digest: false,
      can_update_challenge: false,
      can_insert_verified_at: false,
      can_insert_digest: true,
      can_read_metadata: true,
      can_execute_verifier: true
    });
  });

  it("atomically consumes OTP proofs once and records failed attempts without exposing the digest", async () => {
    const tenantId = `rinovyx-otp-${randomUUID()}`;
    const userId = randomUUID();
    const secrets = {
      challengeHmacKey: randomBytes(32),
      phoneFingerprintHmacKey: randomBytes(32)
    };
    await admin.query("BEGIN");
    try {
      await admin.query(
        `INSERT INTO public.tenants (id,name,currency_code,currency_minor_unit_exponent)
         VALUES ($1,'OTP integration fixture','EUR',2)`,
        [tenantId]
      );
      await admin.query("INSERT INTO public.users (id) VALUES ($1::uuid)", [userId]);
      await admin.query(
        `INSERT INTO public.tenant_memberships
           (tenant_id,user_id,internal_user_id,role,status)
         VALUES ($1,$2::text,$3::uuid,'owner','active')`,
        [tenantId,userId,userId]
      );
      await admin.query("COMMIT");
    } catch (error) {
      await admin.query("ROLLBACK");
      throw error;
    }

    async function insertChallenge(phoneE164: string, deliveryStatus: "accepted" | "pending" | "rejected" = "accepted") {
      const generated = createRinovyxPhoneOtpChallenge({ tenantId, userId, phoneE164, secrets });
      const client = await appPool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
        await client.query("SELECT set_config('app.user_id',$1,true)", [userId]);
        await client.query(
          `INSERT INTO public.rinovyx_phone_otp_challenges
             (event_id,tenant_id,user_id,phone_fingerprint,purpose,code_digest,expires_at)
           VALUES ($1::uuid,$2,$3::uuid,$4,'seller_deposit_terms',$5,
                   statement_timestamp()+interval '5 minutes')`,
          [generated.challenge.eventId,tenantId,userId,generated.challenge.phoneFingerprint,generated.challenge.codeDigest]
        );
        if (deliveryStatus !== "pending") {
          const delivery = await client.query<{ updated: boolean }>(
            `SELECT public.rinovyx_set_phone_otp_delivery(
               $1,$2::uuid,$3::uuid,$4,$5
             ) AS updated`,
            [tenantId,userId,generated.challenge.eventId,deliveryStatus,`mock-${randomUUID()}`]
          );
          expect(delivery.rows[0]?.updated).toBe(true);
        }
        const auditEvents = await client.query<{ event_type: string }>(
          `SELECT event_type FROM public.rinovyx_phone_otp_events
            WHERE challenge_event_id=$1::uuid ORDER BY occurred_at`,
          [generated.challenge.eventId]
        );
        const expectedEvents = deliveryStatus === "accepted"
          ? ["challenge_created","delivery_accepted"]
          : deliveryStatus === "rejected"
            ? ["challenge_created","delivery_rejected"]
            : ["challenge_created"];
        expect(auditEvents.rows.map(row => row.event_type)).toEqual(expectedEvents);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
      return generated;
    }

    async function verify(eventId: string, phoneE164: string, code: string) {
      const proof = createRinovyxPhoneOtpVerificationProof({
        code,eventId,tenantId,userId,phoneE164,secrets
      });
      if (!proof) throw new Error("Test OTP proof generation failed.");
      const client = await appPool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
        await client.query("SELECT set_config('app.user_id',$1,true)", [userId]);
        const result = await client.query<{ result: { verified: boolean; verifiedAt?: string } }>(
          `SELECT public.rinovyx_verify_phone_otp_challenge($1,$2::uuid,$3::uuid,$4,$5) AS result`,
          [tenantId,userId,eventId,proof.phoneFingerprint,proof.candidateDigest]
        );
        await client.query("COMMIT");
        return result.rows[0]?.result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }

    const first = await insertChallenge("+4915112345678");
    const wrongCode = first.code === "000000" ? "000001" : "000000";
    expect((await verify(first.challenge.eventId,first.challenge.phoneE164,wrongCode))?.verified).toBe(false);
    const accepted = await verify(first.challenge.eventId,first.challenge.phoneE164,first.code);
    expect(accepted?.verified).toBe(true);
    expect(typeof accepted?.verifiedAt).toBe("string");
    expect((await verify(first.challenge.eventId,first.challenge.phoneE164,first.code))?.verified).toBe(false);

    const second = await insertChallenge("+4915112345679");
    const concurrentAttempts = await Promise.all([
      verify(second.challenge.eventId,second.challenge.phoneE164,second.code),
      verify(second.challenge.eventId,second.challenge.phoneE164,second.code)
    ]);
    expect(concurrentAttempts.filter(result => result?.verified).length).toBe(1);

    // If the provider accepted a send but its delivery-status write was uncertain,
    // a valid code still proves phone possession. An explicit provider rejection does not.
    const uncertainDelivery = await insertChallenge("+4915112345680", "pending");
    expect((await verify(
      uncertainDelivery.challenge.eventId,
      uncertainDelivery.challenge.phoneE164,
      uncertainDelivery.code
    ))?.verified).toBe(true);

    const rejectedDelivery = await insertChallenge("+4915112345681", "rejected");
    expect((await verify(
      rejectedDelivery.challenge.eventId,
      rejectedDelivery.challenge.phoneE164,
      rejectedDelivery.code
    ))?.verified).toBe(false);

    const evidence = await admin.query<{
      verification_attempts: number;
      verified_at: Date | string | null;
      consumed_at: Date | string | null;
      event_types: string[];
    }>(
      `SELECT challenge.verification_attempts,challenge.verified_at,challenge.consumed_at,
              ARRAY(SELECT event.event_type FROM public.rinovyx_phone_otp_events event
                     WHERE event.challenge_event_id=challenge.event_id ORDER BY event.occurred_at) AS event_types
         FROM public.rinovyx_phone_otp_challenges challenge
        WHERE challenge.event_id=$1::uuid`,
      [first.challenge.eventId]
    );
    expect(evidence.rows[0]?.verification_attempts).toBe(1);
    expect(evidence.rows[0]?.verified_at).not.toBeNull();
    expect(new Date(evidence.rows[0]!.verified_at!).toISOString()).toBe(
      new Date(evidence.rows[0]!.consumed_at!).toISOString()
    );
    expect(evidence.rows[0]?.event_types).toEqual(["challenge_created","delivery_accepted","verification_failed","verified"]);
  });

  async function createEligibleFinancialOrder(
    noticeAgeHours: number,
    withActiveHold = false,
    withoutVerifiedDeposit = false,
    proofState: "valid" | "missing" | "expired" = "valid",
    deliveryStarted = true,
    currencyCode: "USD" | "IRR" = "USD"
  ): Promise<{ tenantId: string; orderId: string; tokenHash: Buffer; storeSlug: string; productId: string; attributionProofDigest: string; sellerUserId: string; linkId: string; visitorDigest: string }> {
    const now = Date.now();
    const tenantId = `rinovyx-timeout-${randomUUID()}`;
    const storeSlug = `timeout-${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    const sellerUserId = randomUUID();
    const identityVerifierUserId = randomUUID();
    const identityVerificationRef = randomUUID();
    const identityEvidenceDigest = randomBytes(32).toString("hex");
    const identityVerifiedAt = new Date(now - 2 * 60 * 1000);
    const productId = randomUUID();
    const linkId = randomUUID();
    const linkCode = randomBytes(8).toString("hex").toUpperCase();
    const attributionProofDigest = randomBytes(32).toString("hex");
    const visitorDigest = randomBytes(32).toString("hex");
    const termsAcceptanceId = randomUUID();
    const contractVersion = `test-deposit-${randomUUID().replaceAll("-", "")}`;
    const contractSnapshot = "RINOVYX integration fixture seller deposit contract. ".repeat(30);
    const contractDigest = createHash("sha256").update(contractSnapshot).digest("hex");
    const tokenHash = randomBytes(32);
    const declarationId = randomUUID();
    const transferReference = `test-transfer-${randomUUID().replaceAll("-", "").slice(0, 16)}`;
    const destinationAccountRef = "rinovyx-test-account";
    const paymentReportedAt = new Date(now - 6 * 60 * 60 * 1000 - 60_000);
    const bankSettledAt = new Date(now - 6 * 60 * 60 * 1000);
    const confirmedAt = new Date(now - 5 * 60 * 60 * 1000);
    const sellerAcceptedAt = new Date(now - 4 * 60 * 60 * 1000);
    const noticeAt = new Date(now - noticeAgeHours * 60 * 60 * 1000);
    const deadlineAt = new Date(noticeAt.getTime() + 2 * 60 * 60 * 1000);

    const seed = await admin.connect();
    try {
      await seed.query("BEGIN");
      await seed.query(
        `INSERT INTO public.tenants
           (id, name, currency_code, currency_minor_unit_exponent,
            storefront_slug, storefront_status, storefront_published_at)
         VALUES ($1, 'Timeout financial fixture', $3, $4, $2, 'published', clock_timestamp())`,
        [tenantId, storeSlug, currencyCode, currencyCode === "IRR" ? 0 : 2]
      );
      await seed.query("INSERT INTO public.users (id) VALUES ($1::uuid),($2::uuid)", [sellerUserId, identityVerifierUserId]);
      await seed.query(
        `INSERT INTO public.tenant_memberships
           (tenant_id, user_id, internal_user_id, role, status)
         VALUES ($1, $2, $3::uuid, 'owner', 'active')`,
        [tenantId, sellerUserId, sellerUserId]
      );
      await seed.query(
        "INSERT INTO public.rinovyx_growth_links (link_id, tenant_id, link_code, link_kind, channel, created_by_user_id) VALUES ($1::uuid, $2, $3, 'store', 'seller_social', $4::uuid)",
        [linkId, tenantId, linkCode, sellerUserId]
      );
      if (proofState !== "missing") {
        const proof = await seed.query<{ issued: boolean }>(
          proofState === "valid"
            ? "SELECT public.rinovyx_issue_storefront_attribution_proof_with_continuity($1, $2, $3, $4) AS issued"
            : "SELECT public.rinovyx_issue_storefront_attribution_proof($1, $2, $3) AS issued",
          proofState === "valid"
            ? [storeSlug, linkCode, attributionProofDigest, visitorDigest]
            : [storeSlug, linkCode, attributionProofDigest]
        );
        if (proof.rows[0]?.issued !== true) {
          throw new Error("Could not issue the trusted seller-social attribution proof for the timeout fixture.");
        }
        if (proofState === "expired") {
          await seed.query(
            `UPDATE public.rinovyx_storefront_attribution_proofs
                SET issued_at = clock_timestamp() - interval '2 hours',
                    expires_at = clock_timestamp() - interval '119 minutes'
              WHERE proof_digest_hex = $1`,
            [attributionProofDigest]
          );
        }
      }
      await seed.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      await seed.query("SELECT set_config('app.user_id', $1, true)", [sellerUserId]);

      await seed.query(
        `INSERT INTO public.rinovyx_store_commission_policy_acceptances
           (acceptance_id, tenant_id, policy_version, accepted_by_user_id, presented_terms_digest)
         VALUES ($1::uuid, $2, $3, $4::uuid, $5)`,
        [randomUUID(), tenantId, policyVersion, sellerUserId, policyDigest]
      );
      await seed.query(
        `INSERT INTO public.rinovyx_deposit_contract_versions
           (contract_version, contract_snapshot, contract_sha256, active_from)
         VALUES ($1, $2, $3, clock_timestamp() - interval '1 day')`,
        [contractVersion, contractSnapshot, contractDigest]
      );
      await seed.query(
        `INSERT INTO public.rinovyx_seller_identity_verifications
           (verification_ref,tenant_id,seller_user_id,verified_by_user_id,
            verification_method,evidence_reference_digest,verified_at)
         VALUES ($1,$2,$3::uuid,$4::uuid,'manual_document_review',$5,$6)`,
        [identityVerificationRef, tenantId, sellerUserId, identityVerifierUserId,
          identityEvidenceDigest, identityVerifiedAt]
      );
      const otpEventId = randomUUID();
      const verifiedPhoneFingerprint = randomBytes(32).toString("hex");
      const otpCreatedAt = new Date(now - 2 * 60 * 1000);
      const otpExpiresAt = new Date(now + 3 * 60 * 1000);
      const otpVerifiedAt = new Date(now - 60 * 1000);
      await seed.query(
        `INSERT INTO public.rinovyx_phone_otp_challenges
           (event_id,tenant_id,user_id,phone_fingerprint,purpose,code_digest,
            created_at,expires_at)
         VALUES ($1::uuid,$2,$3::uuid,$4,'seller_deposit_terms',$5,$6,$7)`,
        [otpEventId, tenantId, sellerUserId, verifiedPhoneFingerprint, randomBytes(32), otpCreatedAt, otpExpiresAt]
      );
      await seed.query(
        `UPDATE public.rinovyx_phone_otp_challenges
            SET delivery_status='accepted',verified_at=$2,consumed_at=$2
          WHERE event_id=$1::uuid`,
        [otpEventId, otpVerifiedAt]
      );
      await seed.query(
        `INSERT INTO public.rinovyx_store_deposit_terms_acceptances
           (acceptance_id, tenant_id, accepted_by_user_id, contract_version,
            contract_snapshot, contract_sha256, accepted_rate_policy_version,
            accepted_rate_terms_digest, verified_phone_sha256, otp_event_id,
            identity_verification_ref, identity_verified_at, phone_verified_at)
         VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          termsAcceptanceId, tenantId, sellerUserId, contractVersion,
          contractSnapshot, contractDigest, policyVersion, policyDigest,
          verifiedPhoneFingerprint, otpEventId,
          identityVerificationRef, identityVerifiedAt, otpVerifiedAt
        ]
      );
      await seed.query(
        `INSERT INTO public.products
           (product_id, tenant_id, name, sku, price_minor_units,
            category_code, availability_status, stock_quantity)
         VALUES ($1::uuid, $2, 'Timeout fixture product', $3, $4,
                 'apparel_bags_shoes', 'active', 5)`,
        [productId, tenantId, `sku-${randomUUID().slice(0, 8)}`, productTotalMinorUnits]
      );
      await seed.query("COMMIT");
    } catch (error) {
      await seed.query("ROLLBACK");
      throw error;
    } finally {
      seed.release();
    }

    const encryptedValue = () =>
      `v1.${"A".repeat(16)}.${"B".repeat(22)}.${randomBytes(16).toString("base64url")}`;
    const intent = await appPool.query<{
      result: {
        orderId?: string;
        depositMinorUnits?: number;
        sellerRemainingMinorUnits?: number;
      };
    }>(
      `SELECT public.rinovyx_submit_storefront_order_intent_with_attribution(
         $1::text, $2::text, $3::text, $4::text, $5::text, $6::text, $7::text,
         $8::jsonb, $9::text, $10::text, $11::text, $12::boolean, $13::text, $14::text
       ) AS result`,
      [
        storeSlug, encryptedValue(), encryptedValue(), encryptedValue(), null,
        encryptedValue(), encryptedValue(),
        JSON.stringify([{ productId, quantity: 1 }]),
        `timeout-order-intent:${randomUUID()}`,
        randomBytes(32).toString("hex"), "storefront-deposit-v1", true,
        proofState === "missing" ? "" : attributionProofDigest,
        proofState === "valid" ? visitorDigest : ""
      ]
    );
    const orderId = intent.rows[0]?.result?.orderId;
    if (!orderId
        || Number(intent.rows[0]?.result?.depositMinorUnits) !== depositMinorUnits
        || Number(intent.rows[0]?.result?.sellerRemainingMinorUnits) !== productTotalMinorUnits - depositMinorUnits) {
      throw new Error("Encrypted deposit order intent did not return the expected immutable V1 financial snapshot.");
    }

    const financialSnapshotId = randomUUID();
    const financialSnapshot = await admin.connect();
    try {
      await financialSnapshot.query("BEGIN");
      await financialSnapshot.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      await financialSnapshot.query(
        `INSERT INTO public.rinovyx_order_financial_snapshots
           (snapshot_id, tenant_id, order_id, currency_code,
            currency_minor_unit_exponent, merchandise_subtotal_minor_units,
            discount_minor_units, tax_minor_units, shipping_minor_units,
            other_charge_minor_units, payable_total_minor_units, calculation_version)
         VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, 0, 0, 0, 0, $6,
                 'legacy-subtotal-only-v1')`,
        [financialSnapshotId, tenantId, orderId, currencyCode, currencyCode === "IRR" ? 0 : 2, productTotalMinorUnits]
      );
      await financialSnapshot.query("COMMIT");
    } catch (error) {
      await financialSnapshot.query("ROLLBACK");
      throw error;
    } finally {
      financialSnapshot.release();
    }

    const evidence = await admin.connect();
    try {
      await evidence.query("BEGIN");
      await evidence.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      if (!withoutVerifiedDeposit) {
      await evidence.query(
        `INSERT INTO public.rinovyx_deposit_payment_declarations
           (declaration_id, tenant_id, order_id, idempotency_key, amount_minor_units,
            destination_account_ref, transfer_reference)
         VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7)`,
        [
          declarationId, tenantId, orderId, `transfer-declaration:${orderId}`,
          depositMinorUnits, destinationAccountRef, transferReference
        ]
      );
      await evidence.query(
        `INSERT INTO public.rinovyx_deposit_ledger_events
           (event_id, tenant_id, order_id, declaration_id, event_type, idempotency_key,
            amount_minor_units, destination_account_ref, transfer_reference,
            actor_type, occurred_at)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'payment_reported', $5,
                 $6, $7, $8, 'buyer', $9)`,
        [
          randomUUID(), tenantId, orderId, declarationId, `payment-reported:${orderId}`,
          depositMinorUnits, destinationAccountRef, transferReference, paymentReportedAt
        ]
      );
      await evidence.query(
        `INSERT INTO public.rinovyx_deposit_ledger_events
           (event_id, tenant_id, order_id, declaration_id, event_type, idempotency_key,
            amount_minor_units, bank_transaction_id, bank_settled_at,
            destination_account_ref, transfer_reference, actor_type, occurred_at)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'deposit_verified', $5,
                 $6, $7, $8, $9, $10, 'bank', $8)`,
        [
          randomUUID(), tenantId, orderId, declarationId, `deposit-verified:${orderId}`,
          depositMinorUnits, `bank-txn-${orderId}`, bankSettledAt,
          destinationAccountRef, transferReference
        ]
      );
      await evidence.query(
        `UPDATE public.orders
            SET status = 'confirmed', confirmed_at = $3, updated_at = clock_timestamp()
          WHERE tenant_id = $1 AND order_id = $2::uuid`,
        [tenantId, orderId, confirmedAt]
      );
      if (deliveryStarted) {
        await evidence.query(
          `INSERT INTO public.rinovyx_deposit_ledger_events
             (event_id, tenant_id, order_id, event_type, idempotency_key,
              actor_type, actor_user_id, occurred_at)
           VALUES ($1::uuid, $2, $3::uuid, 'seller_accepted', $4,
                   'seller', $5::uuid, $6)`,
          [randomUUID(), tenantId, orderId, `seller-accepted:${orderId}`, sellerUserId, sellerAcceptedAt]
        );
        await evidence.query(
          `UPDATE public.orders
              SET fulfillment_status = 'dispatched', updated_at = clock_timestamp()
            WHERE tenant_id = $1 AND order_id = $2::uuid`,
          [tenantId, orderId]
        );
      }
      await evidence.query(
        `INSERT INTO public.rinovyx_public_order_receipt_confirmations
           (confirmation_id, tenant_id, order_id, token_hash, expires_at)
         VALUES ($1::uuid, $2, $3::uuid, $4, clock_timestamp() + interval '180 days')`,
        [randomUUID(), tenantId, orderId, tokenHash]
      );
      if (deliveryStarted) {
        await evidence.query(
          `INSERT INTO public.rinovyx_deposit_ledger_events
             (event_id, tenant_id, order_id, event_type, idempotency_key,
              actor_type, actor_user_id, occurred_at)
           VALUES ($1::uuid, $2, $3::uuid, 'delivered', $4,
                   'seller', $5::uuid, $6)`,
          [randomUUID(), tenantId, orderId, `delivery-notice:${orderId}`, sellerUserId, noticeAt]
        );
        await evidence.query(
          `INSERT INTO public.rinovyx_delivery_confirmation_workflows
             (tenant_id, order_id, state, notice_at, deadline_at)
           VALUES ($1, $2::uuid, 'awaiting_buyer', $3, $4)`,
          [tenantId, orderId, noticeAt, deadlineAt]
        );
        await evidence.query(
          `INSERT INTO public.rinovyx_delivery_confirmation_events
             (event_id, tenant_id, order_id, event_type, actor_type,
              actor_user_id, idempotency_key, details, occurred_at)
           VALUES ($1::uuid, $2, $3::uuid, 'seller_notice', 'seller',
                   $4::uuid, $5, jsonb_build_object('deadlineAt', $6::timestamptz), $7)`,
          [randomUUID(), tenantId, orderId, sellerUserId, `seller-notice:${orderId}`, deadlineAt.toISOString(), noticeAt]
        );
      }
      if (withActiveHold) {
        await evidence.query(
          `INSERT INTO public.rinovyx_financial_settlement_holds
             (tenant_id, order_id, hold_code, source_ref)
           VALUES ($1, $2::uuid, 'manual_review', $3)`,
          [tenantId, orderId, `fixture-hold:${orderId}`]
        );
      }
      } else {
        await evidence.query(
          `INSERT INTO public.rinovyx_public_order_receipt_confirmations
             (confirmation_id, tenant_id, order_id, token_hash, expires_at)
           VALUES ($1::uuid, $2, $3::uuid, $4, clock_timestamp() + interval '180 days')`,
          [randomUUID(), tenantId, orderId, tokenHash]
        );
      }
      await evidence.query("COMMIT");
    } catch (error) {
      await evidence.query("ROLLBACK");
      throw error;
    } finally {
      evidence.release();
    }

    return { tenantId, orderId, tokenHash, storeSlug, productId, attributionProofDigest, sellerUserId, linkId, visitorDigest };
  }

  it("captures a full-wallet fee without cash declarations, cash journals or external payment events", async () => {
    const eligible = await createEligibleFinancialOrder(0, false, true, "valid", false, "IRR");
    const buyerId = randomUUID();
    await admin.query("INSERT INTO public.users(id) VALUES ($1::uuid)", [buyerId]);

    async function withBuyerContext<T>(work: (client: import("pg").PoolClient) => Promise<T>): Promise<T> {
      const client = await admin.connect();
      let open = false;
      try {
        await client.query("BEGIN"); open = true;
        await client.query("SELECT set_config('app.user_id',$1,true)", [buyerId]);
        const result = await work(client);
        await client.query("COMMIT"); open = false;
        return result;
      } catch (error) {
        if (open) await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }

    async function withExecutor<T>(work: (client: import("pg").PoolClient) => Promise<T>): Promise<T> {
      const client = await admin.connect();
      let open = false;
      try {
        await client.query("BEGIN"); open = true;
        await client.query("SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor");
        await client.query("SELECT set_config('app.user_id',$1,true)", [buyerId]);
        const result = await work(client);
        await client.query("COMMIT"); open = false;
        return result;
      } catch (error) {
        if (open) await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }

    const claim = await withBuyerContext(async client => {
      const result = await client.query<{ result: { kind: string } }>(
        "SELECT public.rinovyx_claim_public_order_for_buyer($1::uuid,$2::bytea) AS result",
        [eligible.orderId,eligible.tokenHash]
      );
      return result.rows[0]!.result;
    });
    expect(claim.kind).toBe("claimed");

    await withBuyerContext(async client => {
      await client.query("SELECT public.rinovyx_get_buyer_wallet_summary()");
      return true;
    });

    const entryId = randomUUID();
    const sourceReference = `fee-checkout-full-wallet-grant:${randomUUID()}`;
    const grantIdempotencyKey = `fee-checkout-full-wallet-grant:${randomUUID()}`;
    const grantClient = await admin.connect();
    try {
      await grantClient.query("BEGIN");
      const journal = await grantClient.query<{ batch_id: string }>(
        `SELECT public.rinovyx_post_platform_wallet_journal(
           $1::uuid,'credit_grant',$2,$3,7000,'buyer-fee-credit-v1'
         )::text AS batch_id`,
        [entryId,sourceReference,grantIdempotencyKey]
      );
      await grantClient.query(
        `INSERT INTO public.rinovyx_buyer_wallet_ledger_entries(
           entry_id,buyer_user_id,entry_type,amount_minor_units,currency_code,
           currency_minor_unit_exponent,source_type,source_reference,idempotency_key,
           policy_version,journal_batch_id
         ) VALUES ($1::uuid,$2::uuid,'credit_granted',7000,'IRR',0,
           'platform_fee_refund',$3,$4,'buyer-fee-credit-v1',$5::uuid)`,
        [entryId,buyerId,sourceReference,grantIdempotencyKey,journal.rows[0]!.batch_id]
      );
      await grantClient.query(
        "UPDATE public.rinovyx_buyer_wallets SET version=version+1,updated_at=clock_timestamp() WHERE buyer_user_id=$1::uuid",
        [buyerId]
      );
      await grantClient.query("COMMIT");
    } catch (error) {
      await grantClient.query("ROLLBACK");
      throw error;
    } finally {
      grantClient.release();
    }

    const quote = await withBuyerContext(async client => {
      const result = await client.query<{ quote: Record<string, unknown> }>(
        "SELECT public.rinovyx_get_buyer_fee_checkout_quote($1::uuid) AS quote",
        [eligible.orderId]
      );
      return result.rows[0]!.quote;
    });
    expect(quote).toMatchObject({
      kind: "quote",
      grossFeeMinorUnits: "7000",
      availableCreditMinorUnits: "7000",
      maxCreditApplicableMinorUnits: "7000",
      remainingFeeIfAppliedMinorUnits: "0"
    });
    const quoteDigest = createHash("sha256").update([
      "rinovyx-buyer-fee-checkout-v1",buyerId,eligible.orderId,
      String(quote.currencyCode),String(quote.currencyMinorUnitExponent),
      String(quote.grossFeeMinorUnits),String(quote.availableCreditMinorUnits),
      String(quote.maxCreditApplicableMinorUnits),String(quote.remainingFeeIfAppliedMinorUnits)
    ].join("\n"),"utf8").digest();

    const checkout = await withExecutor(async client => {
      const result = await client.query<{ checkout: Record<string, unknown> }>(
        `SELECT public.rinovyx_create_buyer_fee_checkout(
           $1::uuid,$2::bigint,$3::bytea,$4::text
         ) AS checkout`,
        [eligible.orderId,"7000",quoteDigest,`fee-checkout-full-wallet-${randomUUID()}`]
      );
      return result.rows[0]!.checkout;
    });
    expect(checkout).toMatchObject({
      kind: "created",
      grossFeeMinorUnits: "7000",
      walletCreditMinorUnits: "7000",
      cashRemainderMinorUnits: "0",
      state: "wallet_reserved"
    });
    const checkoutId = String(checkout.checkoutId);

    const appCapturePrivilege = await admin.query<{ allowed: boolean }>(
      "SELECT has_function_privilege('infinyx_app','public.rinovyx_capture_buyer_fee_checkout(uuid)','EXECUTE') AS allowed"
    );
    expect(appCapturePrivilege.rows[0]?.allowed).toBe(false);

    const capture = await withExecutor(async client => {
      const result = await client.query<{ capture: Record<string, unknown> }>(
        "SELECT public.rinovyx_capture_buyer_fee_checkout($1::uuid) AS capture",
        [checkoutId]
      );
      return result.rows[0]!.capture;
    });
    expect(capture).toMatchObject({
      kind: "completed",
      grossFeeMinorUnits: "7000",
      walletCreditMinorUnits: "7000",
      cashRemainderMinorUnits: "0"
    });

    const duplicateCheckout = await withExecutor(async client => {
      const result = await client.query<{ checkout: Record<string, unknown> }>(
        `SELECT public.rinovyx_create_buyer_fee_checkout(
           $1::uuid,0::bigint,$2::bytea,$3::text
         ) AS checkout`,
        [eligible.orderId,quoteDigest,`fee-checkout-full-wallet-second-attempt-${randomUUID()}`]
      );
      return result.rows[0]!.checkout;
    });
    expect(duplicateCheckout).toMatchObject({ kind: "active_checkout_exists", state: "completed" });

    const sellerClient = await admin.connect();
    let sellerTransactionOpen = false;
    let sellerAcceptance: Record<string, unknown> | null = null;
    let deliveryNotice: Record<string, unknown> | null = null;
    try {
      await sellerClient.query("BEGIN"); sellerTransactionOpen = true;
      await sellerClient.query("SELECT set_config('app.tenant_id',$1,true)", [eligible.tenantId]);
      await sellerClient.query("SELECT set_config('app.user_id',$1,true)", [eligible.sellerUserId]);
      await sellerClient.query(
        `INSERT INTO public.rinovyx_order_seller_receiving_snapshots(
           tenant_id,order_id,receiving_method,source_settings_version,
           snapshotted_by_user_id,snapshotted_at
         ) VALUES ($1,$2::uuid,'cash_on_handoff',1,$3::uuid,clock_timestamp())`,
        [eligible.tenantId,eligible.orderId,eligible.sellerUserId]
      );
      const acceptanceResult = await sellerClient.query<{ result: Record<string, unknown> }>(
        "SELECT public.rinovyx_record_seller_fee_checkout_acceptance($1::uuid) AS result",
        [eligible.orderId]
      );
      sellerAcceptance = acceptanceResult.rows[0]!.result;
      await sellerClient.query(
        `UPDATE public.orders
            SET status='confirmed',confirmed_at=clock_timestamp(),updated_at=clock_timestamp()
          WHERE tenant_id=$1 AND order_id=$2::uuid`,
        [eligible.tenantId,eligible.orderId]
      );
      await sellerClient.query(
        `UPDATE public.orders SET fulfillment_status='dispatched',updated_at=clock_timestamp()
          WHERE tenant_id=$1 AND order_id=$2::uuid`,
        [eligible.tenantId,eligible.orderId]
      );
      const noticeResult = await sellerClient.query<{ result: Record<string, unknown> }>(
        "SELECT public.rinovyx_record_delivery_notice($1::uuid,$2::text) AS result",
        [eligible.orderId,`seller-delivery-notice:${eligible.orderId}`]
      );
      deliveryNotice = noticeResult.rows[0]!.result;
      await sellerClient.query("COMMIT"); sellerTransactionOpen = false;
    } catch (error) {
      if (sellerTransactionOpen) await sellerClient.query("ROLLBACK");
      throw error;
    } finally {
      sellerClient.release();
    }
    expect(sellerAcceptance).toMatchObject({ kind: "accepted" });
    expect(deliveryNotice).toMatchObject({ status: "awaiting_buyer" });
    const checkoutAcceptanceEvent = await admin.query<{ count: string; actor_type: string }>(
      `SELECT count(*)::text AS count,min(actor_type) AS actor_type
         FROM public.rinovyx_buyer_fee_checkout_events
        WHERE checkout_id=$1::uuid AND event_type='seller_accepted'`,
      [checkoutId]
    );
    expect(checkoutAcceptanceEvent.rows[0]).toEqual({ count: "1", actor_type: "seller" });

    const buyerResponseClient = await admin.connect();
    try {
      await buyerResponseClient.query("BEGIN");
      const response = await buyerResponseClient.query<{ result: Record<string, unknown> }>(
        "SELECT public.rinovyx_submit_buyer_delivery_response($1::bytea,'confirm_receipt',$2::text) AS result",
        [eligible.tokenHash,`buyer-delivery-confirmation:${eligible.orderId}`]
      );
      expect(response.rows[0]?.result).toMatchObject({ status: "buyer_confirmed" });
      await buyerResponseClient.query("COMMIT");
    } catch (error) {
      await buyerResponseClient.query("ROLLBACK");
      throw error;
    } finally {
      buyerResponseClient.release();
    }

    const operationalEvents = await admin.query<{ seller_accepted: string; delivered: string; buyer_confirmed: string; deposit_verified: string; platform_share_recognized: string }>(
      `SELECT
         count(*) FILTER (WHERE event_type='seller_accepted')::text AS seller_accepted,
         count(*) FILTER (WHERE event_type='delivered')::text AS delivered,
         count(*) FILTER (WHERE event_type='buyer_receipt_confirmed')::text AS buyer_confirmed,
         count(*) FILTER (WHERE event_type='deposit_verified')::text AS deposit_verified,
         count(*) FILTER (WHERE event_type='platform_share_recognized')::text AS platform_share_recognized
       FROM public.rinovyx_deposit_ledger_events
      WHERE tenant_id=$1 AND order_id=$2::uuid`,
      [eligible.tenantId,eligible.orderId]
    );
    expect(operationalEvents.rows[0]).toEqual({
      seller_accepted: "1", delivered: "1", buyer_confirmed: "1",
      deposit_verified: "0", platform_share_recognized: "0"
    });

    const walletRedemption = await admin.query<{ count: string; amount: string }>(
      `SELECT count(*)::text AS count,COALESCE(sum(amount_minor_units),0)::text AS amount
         FROM public.rinovyx_buyer_wallet_ledger_entries
        WHERE buyer_user_id=$1::uuid AND entry_type='credit_redeemed'
          AND source_reference=$2 AND source_type='wallet_redemption'`,
      [buyerId,`fee-checkout:${checkoutId}`]
    );
    expect(walletRedemption.rows[0]).toEqual({ count: "1", amount: "7000" });

    const cashRecords = await withExecutor(async client => client.query<{
      declarations: string; journals: string; legacy_events: string;
    }>(
      `SELECT
         (SELECT count(*)::text FROM public.rinovyx_buyer_fee_cash_declarations WHERE checkout_id=$1::uuid) AS declarations,
         (SELECT count(*)::text FROM public.rinovyx_platform_fee_cash_journal_batches WHERE checkout_id=$1::uuid) AS journals,
         (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id=$2 AND order_id=$3::uuid AND event_type='deposit_verified') AS legacy_events`,
      [checkoutId,eligible.tenantId,eligible.orderId]
    ));
    expect(cashRecords.rows[0]).toEqual({ declarations: "0", journals: "0", legacy_events: "0" });

    const journal = await admin.query<{ account_code: string; side: string; amount_minor_units: string }>(
      `SELECT line.account_code,line.side,line.amount_minor_units::text
         FROM public.rinovyx_platform_wallet_journal_lines line
         JOIN public.rinovyx_platform_wallet_journal_batches batch USING (batch_id)
        WHERE batch.source_reference=$1
        ORDER BY line.account_code`,
      [`fee-checkout:${checkoutId}`]
    );
    expect(journal.rows).toEqual([
      { account_code: "BUYER_WALLET_CREDIT_LIABILITY", side: "debit", amount_minor_units: "7000" },
      { account_code: "PLATFORM_FEE_REVENUE", side: "credit", amount_minor_units: "7000" }
    ]);

    const replay = await withExecutor(async client => {
      const result = await client.query<{ capture: Record<string, unknown> }>(
        "SELECT public.rinovyx_capture_buyer_fee_checkout($1::uuid) AS capture",
        [checkoutId]
      );
      return result.rows[0]!.capture;
    });
    expect(replay.kind).toBe("already_completed");
  });

  it("atomically reserves only buyer fee credit for a claimed IRR order and serializes concurrent idempotent retries", async () => {
    const eligible = await createEligibleFinancialOrder(0, false, true, "valid", false, "IRR");
    const buyerId = randomUUID();
    await admin.query("INSERT INTO public.users(id) VALUES ($1::uuid)", [buyerId]);

    async function withBuyerContext<T>(work: (client: import("pg").PoolClient) => Promise<T>): Promise<T> {
      const client = await admin.connect();
      let open = false;
      try {
        await client.query("BEGIN"); open = true;
        await client.query("SELECT set_config('app.user_id',$1,true)", [buyerId]);
        const result = await work(client);
        await client.query("COMMIT"); open = false;
        return result;
      } catch (error) {
        if (open) await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }

    const claimKind = await withBuyerContext(async client => {
      const result = await client.query<{ result: { kind: string } }>(
        "SELECT public.rinovyx_claim_public_order_for_buyer($1::uuid,$2::bytea) AS result",
        [eligible.orderId, eligible.tokenHash]
      );
      return result.rows[0]!.result.kind;
    });
    expect(claimKind).toBe("claimed");

    await withBuyerContext(async client => {
      await client.query("SELECT public.rinovyx_get_buyer_wallet_summary()");
      return true;
    });

    const entryId = randomUUID();
    const sourceReference = `fee-checkout-fixture-grant:${randomUUID()}`;
    const grantIdempotencyKey = `fee-checkout-fixture-grant:${randomUUID()}`;
    const policy = "buyer-fee-credit-v1";
    const grantClient = await admin.connect();
    try {
      await grantClient.query("BEGIN");
      const journal = await grantClient.query<{ batch_id: string }>(
        `SELECT public.rinovyx_post_platform_wallet_journal(
           $1::uuid,'credit_grant',$2,$3,3000,$4
         )::text AS batch_id`,
        [entryId, sourceReference, grantIdempotencyKey, policy]
      );
      await grantClient.query(
        `INSERT INTO public.rinovyx_buyer_wallet_ledger_entries(
           entry_id,buyer_user_id,entry_type,amount_minor_units,currency_code,
           currency_minor_unit_exponent,source_type,source_reference,idempotency_key,
           policy_version,journal_batch_id
         ) VALUES ($1::uuid,$2::uuid,'credit_granted',3000,'IRR',0,
           'platform_fee_refund',$3,$4,$5,$6::uuid)`,
        [entryId,buyerId,sourceReference,grantIdempotencyKey,policy,journal.rows[0]!.batch_id]
      );
      await grantClient.query(
        "UPDATE public.rinovyx_buyer_wallets SET version=version+1,updated_at=clock_timestamp() WHERE buyer_user_id=$1::uuid",
        [buyerId]
      );
      await grantClient.query("COMMIT");
    } catch (error) {
      await grantClient.query("ROLLBACK");
      throw error;
    } finally {
      grantClient.release();
    }

    const quote = await withBuyerContext(async client => {
      const result = await client.query<{
        quote: {
          kind: string; orderId: string; currencyCode: string;
          currencyMinorUnitExponent: number; grossFeeMinorUnits: string;
          availableCreditMinorUnits: string; maxCreditApplicableMinorUnits: string;
          remainingFeeIfAppliedMinorUnits: string;
        };
      }>(
        "SELECT public.rinovyx_get_buyer_fee_checkout_quote($1::uuid) AS quote",
        [eligible.orderId]
      );
      return result.rows[0]!.quote;
    });
    expect(quote).toMatchObject({
      kind: "quote",
      orderId: eligible.orderId,
      currencyCode: "IRR",
      currencyMinorUnitExponent: 0,
      grossFeeMinorUnits: "7000",
      availableCreditMinorUnits: "3000",
      maxCreditApplicableMinorUnits: "3000",
      remainingFeeIfAppliedMinorUnits: "4000"
    });

    const quoteDigest = createHash("sha256").update([
      "rinovyx-buyer-fee-checkout-v1",
      buyerId,
      eligible.orderId,
      quote.currencyCode,
      String(quote.currencyMinorUnitExponent),
      quote.grossFeeMinorUnits,
      quote.availableCreditMinorUnits,
      quote.maxCreditApplicableMinorUnits,
      quote.remainingFeeIfAppliedMinorUnits
    ].join("\n"), "utf8").digest();

    const idempotencyKey = `fee-checkout-concurrent:${randomUUID()}`;
    async function createReservationAttempt(): Promise<Record<string, unknown>> {
      const client = await admin.connect();
      let open = false;
      try {
        await client.query("BEGIN"); open = true;
        await client.query("SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor");
        await client.query("SELECT set_config('app.user_id',$1,true)", [buyerId]);
        const result = await client.query<{ checkout: Record<string, unknown> }>(
          `SELECT public.rinovyx_create_buyer_fee_checkout(
             $1::uuid,$2::bigint,$3::bytea,$4::text
           ) AS checkout`,
          [eligible.orderId,"2500",quoteDigest,idempotencyKey]
        );
        await client.query("COMMIT"); open = false;
        return result.rows[0]!.checkout;
      } catch (error) {
        if (open) await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }

    const attempts = await Promise.all([
      createReservationAttempt(),
      createReservationAttempt()
    ]);
    expect(attempts.map(result => result.kind).sort()).toEqual(["created","existing"]);
    expect(attempts[0]?.checkoutId).toBe(attempts[1]?.checkoutId);
    const checkoutId = String(attempts[0]?.checkoutId);

    const checkout = await admin.query<{
      state: string; gross_fee_minor_units: string;
      wallet_credit_minor_units: string; cash_remainder_minor_units: string;
    }>(
      `SELECT state,gross_fee_minor_units::text,wallet_credit_minor_units::text,
              cash_remainder_minor_units::text
         FROM public.rinovyx_buyer_fee_checkouts
        WHERE checkout_id=$1::uuid`,
      [checkoutId]
    );
    expect(checkout.rows).toEqual([{
      state: "wallet_reserved",
      gross_fee_minor_units: "7000",
      wallet_credit_minor_units: "2500",
      cash_remainder_minor_units: "4500"
    }]);

    const reservation = await admin.query<{
      status: string; amount_minor_units: string; fee_quote_minor_units: string; expiry_seconds: number;
    }>(
      `SELECT status,amount_minor_units::text,fee_quote_minor_units::text,
              extract(epoch FROM (expires_at-created_at))::integer AS expiry_seconds
         FROM public.rinovyx_buyer_wallet_reservations
        WHERE reservation_id=$1::uuid`,
      [attempts[0]?.reservationId]
    );
    expect(reservation.rows).toHaveLength(1);
    expect(reservation.rows[0]).toMatchObject({
      status: "reserved", amount_minor_units: "2500", fee_quote_minor_units: "7000"
    });
    expect(reservation.rows[0]!.expiry_seconds).toBeGreaterThan(0);
    expect(reservation.rows[0]!.expiry_seconds).toBeLessThanOrEqual(3600);
    expect(reservation.rows[0]!.expiry_seconds).toBeGreaterThanOrEqual(899);
    expect(reservation.rows[0]!.expiry_seconds).toBeLessThanOrEqual(901);

    const events = await admin.query<{ event_type: string; next_state: string }>(
      `SELECT event_type,next_state
         FROM public.rinovyx_buyer_fee_checkout_events
        WHERE checkout_id=$1::uuid ORDER BY event_type`,
      [checkoutId]
    );
    expect(events.rows).toEqual([
      { event_type: "created", next_state: "created" },
      { event_type: "wallet_reserved", next_state: "wallet_reserved" }
    ]);

    const summary = await withBuyerContext(async client => {
      const result = await client.query<{
        wallet: { totalGrantedMinorUnits: string; totalRedeemedMinorUnits: string;
          reservedMinorUnits: string; availableMinorUnits: string; walletVersion: number };
      }>("SELECT public.rinovyx_get_buyer_wallet_summary() AS wallet");
      return result.rows[0]!.wallet;
    });
    expect(summary).toMatchObject({
      totalGrantedMinorUnits: "3000",
      totalRedeemedMinorUnits: "0",
      reservedMinorUnits: "2500",
      availableMinorUnits: "500",
      walletVersion: 2
    });

    const noRedemption = await admin.query<{ count: number }>(
      `SELECT count(*)::integer AS count
         FROM public.rinovyx_buyer_wallet_ledger_entries
        WHERE buyer_user_id=$1::uuid AND entry_type='credit_redeemed'`,
      [buyerId]
    );
    expect(noRedemption.rows[0]?.count).toBe(0);
    const noDepositVerification = await admin.query<{ count: number }>(
      `SELECT count(*)::integer AS count
         FROM public.rinovyx_deposit_ledger_events
        WHERE tenant_id=$1 AND order_id=$2::uuid AND event_type='deposit_verified'`,
      [eligible.tenantId,eligible.orderId]
    );
    expect(noDepositVerification.rows[0]?.count).toBe(0);

    const declarationIdempotencyKey = `fee-cash-declaration:${randomUUID()}`;
    const declaration = await withBuyerContext(async client => {
      const result = await client.query<{ declaration: Record<string, unknown> }>(
        `SELECT public.rinovyx_declare_buyer_fee_cash_remainder(
           $1::uuid,$2::text,$3::text
         ) AS declaration`,
        [checkoutId,"buyer-transfer-reference-001",declarationIdempotencyKey]
      );
      return result.rows[0]!.declaration;
    });
    expect(declaration).toMatchObject({
      kind: "declared",
      amountMinorUnits: "4500",
      currencyCode: "IRR",
      attemptNumber: 1,
      status: "pending"
    });
    async function withFeeCheckoutExecutorContext<T>(
      actorUserId: string,
      work: (client: import("pg").PoolClient) => Promise<T>
    ): Promise<T> {
      const client = await admin.connect();
      let open = false;
      try {
        await client.query("BEGIN"); open = true;
        await client.query("SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor");
        await client.query("SELECT set_config('app.user_id',$1,true)", [actorUserId]);
        const result = await work(client);
        await client.query("COMMIT"); open = false;
        return result;
      } catch (error) {
        if (open) await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }
    const declarationReplay = await withFeeCheckoutExecutorContext(buyerId, async client => {
      const result = await client.query<{ declaration: Record<string, unknown> }>(
        `SELECT public.rinovyx_declare_buyer_fee_cash_remainder(
           $1::uuid,$2::text,$3::text
         ) AS declaration`,
        [checkoutId,"buyer-transfer-reference-001",declarationIdempotencyKey]
      );
      return result.rows[0]!.declaration;
    });
    expect(declarationReplay.kind).toBe("existing");
    expect(declarationReplay.declarationId).toBe(declaration.declarationId);

    await admin.query(
      "UPDATE public.rinovyx_buyer_wallet_reservations SET expires_at=created_at+interval '1 microsecond' WHERE reservation_id=$1::uuid",
      [attempts[0]?.reservationId]
    );
    await admin.query("SELECT public.rinovyx_release_expired_buyer_wallet_reservations(100)");
    const heldReservation = await admin.query<{ status: string }>(
      "SELECT status FROM public.rinovyx_buyer_wallet_reservations WHERE reservation_id=$1::uuid",
      [attempts[0]?.reservationId]
    );
    expect(heldReservation.rows[0]?.status).toBe("reserved");

    // The declaration timestamp is immutable in production. In this isolated
    // PostgreSQL fixture only, temporarily disable that guard to simulate a
    // declaration that has remained unresolved for more than 24 hours.
    await admin.query("ALTER TABLE public.rinovyx_buyer_fee_cash_declarations DISABLE TRIGGER rinovyx_fee_cash_declaration_identity_immutable");
    try {
      await admin.query(
        "UPDATE public.rinovyx_buyer_fee_cash_declarations SET declared_at=clock_timestamp()-interval '25 hours' WHERE declaration_id=$1::uuid",
        [declaration.declarationId]
      );
    } finally {
      await admin.query("ALTER TABLE public.rinovyx_buyer_fee_cash_declarations ENABLE TRIGGER rinovyx_fee_cash_declaration_identity_immutable");
    }
    const timeoutWorker = await admin.connect();
    try {
      await timeoutWorker.query("BEGIN");
      await timeoutWorker.query("SET LOCAL ROLE rinovyx_financial_worker");
      const flagged = await timeoutWorker.query<{ count: number }>(
        "SELECT public.rinovyx_flag_stale_buyer_fee_cash_checkouts(100) AS count"
      );
      expect(flagged.rows[0]?.count).toBe(1);
      await timeoutWorker.query("COMMIT");
    } catch (error) {
      await timeoutWorker.query("ROLLBACK");
      throw error;
    } finally {
      timeoutWorker.release();
    }
    const staleCheckout = await admin.query<{ state: string }>(
      "SELECT state FROM public.rinovyx_buyer_fee_checkouts WHERE checkout_id=$1::uuid",
      [checkoutId]
    );
    expect(staleCheckout.rows[0]?.state).toBe("exception");
    const reservationAfterTimeout = await admin.query<{ status: string }>(
      "SELECT status FROM public.rinovyx_buyer_wallet_reservations WHERE reservation_id=$1::uuid",
      [attempts[0]?.reservationId]
    );
    expect(reservationAfterTimeout.rows[0]?.status).toBe("reserved");

    await expect(withFeeCheckoutExecutorContext(buyerId, async client => {
      await client.query(
        "SELECT public.platform_review_buyer_fee_cash_declaration($1::uuid,'verify',$2::text)",
        [declaration.declarationId,"Unauthorized buyer attempt"]
      );
      return true;
    })).rejects.toMatchObject({ code: "42501" });

    const financeUserId = randomUUID();
    const financeReviewerUserId = randomUUID();
    const financeCreatorId = randomUUID();
    await admin.query(
      "INSERT INTO public.users(id) VALUES ($1::uuid),($2::uuid),($3::uuid)",
      [financeUserId,financeReviewerUserId,financeCreatorId]
    );
    await admin.query(
      "INSERT INTO public.platform_staff_accounts(user_id,created_by_user_id) VALUES ($1::uuid,$3::uuid),($2::uuid,$3::uuid)",
      [financeUserId,financeReviewerUserId,financeCreatorId]
    );
    await admin.query(
      "INSERT INTO public.platform_staff_role_assignments(user_id,role_key,assigned_by_user_id) VALUES ($1::uuid,'platform_finance_verifier',$3::uuid),($2::uuid,'platform_finance_reviewer',$3::uuid)",
      [financeUserId,financeReviewerUserId,financeCreatorId]
    );
    async function withFinanceContext<T>(work: (client: import("pg").PoolClient) => Promise<T>): Promise<T> {
      return withFeeCheckoutExecutorContext(financeUserId, work);
    }
    const reviewed = await withFinanceContext(async client => {
      const result = await client.query<{ result: Record<string, unknown> }>(
        "SELECT public.platform_review_buyer_fee_cash_declaration($1::uuid,'verify',$2::text) AS result",
        [declaration.declarationId,"Manual receipt and receiving-account evidence checked"]
      );
      return result.rows[0]!.result;
    });
    expect(reviewed).toMatchObject({ kind: "verified", checkoutState: "cash_fee_verified" });
    const reviewReplay = await withFinanceContext(async client => {
      const result = await client.query<{ result: Record<string, unknown> }>(
        "SELECT public.platform_review_buyer_fee_cash_declaration($1::uuid,'verify',$2::text) AS result",
        [declaration.declarationId,"Manual receipt and receiving-account evidence checked"]
      );
      return result.rows[0]!.result;
    });
    expect(reviewReplay.kind).toBe("already_verified");

    const declarationState = await admin.query<{
      amount_minor_units: string; status: string; reviewer_user_id: string;
      review_reason: string; event_types: string[];
    }>(
      `SELECT declaration.amount_minor_units::text,declaration.status,
              declaration.reviewer_user_id::text,declaration.review_reason,
              ARRAY(SELECT event.event_type
                      FROM public.rinovyx_buyer_fee_cash_declaration_events event
                     WHERE event.declaration_id=declaration.declaration_id
                     ORDER BY event.occurred_at,event.event_id) AS event_types
         FROM public.rinovyx_buyer_fee_cash_declarations declaration
        WHERE declaration.declaration_id=$1::uuid`,
      [declaration.declarationId]
    );
    expect(declarationState.rows).toEqual([{
      amount_minor_units: "4500",
      status: "verified",
      reviewer_user_id: financeUserId,
      review_reason: "Manual receipt and receiving-account evidence checked",
      event_types: ["declared","verified"]
    }]);
    const verifiedCheckout = await admin.query<{ state: string }>(
      "SELECT state FROM public.rinovyx_buyer_fee_checkouts WHERE checkout_id=$1::uuid",
      [checkoutId]
    );
    expect(verifiedCheckout.rows[0]?.state).toBe("cash_fee_verified");

    const partialCapture = await withBuyerContext(async client => {
      const result = await client.query<{ capture: Record<string, unknown> }>(
        "SELECT public.rinovyx_capture_buyer_fee_checkout($1::uuid) AS capture",
        [checkoutId]
      );
      return result.rows[0]!.capture;
    });
    expect(partialCapture).toMatchObject({
      kind: "completed",
      grossFeeMinorUnits: "7000",
      walletCreditMinorUnits: "2500",
      cashRemainderMinorUnits: "4500"
    });
    const completedCheckout = await admin.query<{ state: string; completed_at: Date | null }>(
      "SELECT state,completed_at FROM public.rinovyx_buyer_fee_checkouts WHERE checkout_id=$1::uuid",
      [checkoutId]
    );
    expect(completedCheckout.rows[0]?.state).toBe("completed");
    expect(completedCheckout.rows[0]?.completed_at).toBeInstanceOf(Date);

    const capturedWallet = await admin.query<{
      granted: string; redeemed: string; reserved: string; version: number;
    }>(
      `SELECT
         COALESCE(sum(amount_minor_units) FILTER (WHERE entry_type IN ('credit_granted','administrative_credit')),0)::text AS granted,
         COALESCE(sum(amount_minor_units) FILTER (WHERE entry_type IN ('credit_redeemed','administrative_debit')),0)::text AS redeemed,
         (SELECT COALESCE(sum(amount_minor_units),0)::text
            FROM public.rinovyx_buyer_wallet_reservations
           WHERE buyer_user_id=$1::uuid AND status='reserved') AS reserved,
         (SELECT version::int FROM public.rinovyx_buyer_wallets WHERE buyer_user_id=$1::uuid) AS version
       FROM public.rinovyx_buyer_wallet_ledger_entries
      WHERE buyer_user_id=$1::uuid`,
      [buyerId]
    );
    expect(capturedWallet.rows[0]).toEqual({
      granted: "3000", redeemed: "2500", reserved: "0", version: 3
    });

    const capturedWalletJournal = await admin.query<{
      account_code: string; side: string; amount_minor_units: string;
    }>(
      `SELECT line.account_code,line.side,line.amount_minor_units::text
         FROM public.rinovyx_platform_wallet_journal_lines line
         JOIN public.rinovyx_platform_wallet_journal_batches batch USING (batch_id)
        WHERE batch.source_reference=$1
        ORDER BY line.account_code`,
      [`fee-checkout:${checkoutId}`]
    );
    expect(capturedWalletJournal.rows).toEqual([
      { account_code: "BUYER_WALLET_CREDIT_LIABILITY", side: "debit", amount_minor_units: "2500" },
      { account_code: "PLATFORM_FEE_REVENUE", side: "credit", amount_minor_units: "2500" }
    ]);
    const capturedCashJournal = await withFeeCheckoutExecutorContext(buyerId, client =>
      client.query<{
        account_code: string; side: string; amount_minor_units: string;
      }>(
        `SELECT line.account_code,line.side,line.amount_minor_units::text
           FROM public.rinovyx_platform_fee_cash_journal_lines line
           JOIN public.rinovyx_platform_fee_cash_journal_batches batch USING (batch_id)
          WHERE batch.checkout_id=$1::uuid
          ORDER BY line.account_code`,
        [checkoutId]
      )
    );
    expect(capturedCashJournal.rows).toEqual([
      { account_code: "PLATFORM_FEE_CASH_CLEARING", side: "debit", amount_minor_units: "4500" },
      { account_code: "PLATFORM_FEE_REVENUE", side: "credit", amount_minor_units: "4500" }
    ]);
    const walletFeeRevenue = await admin.query<{ amount: string }>(
      `SELECT COALESCE(sum(line.amount_minor_units),0)::text AS amount
         FROM public.rinovyx_platform_wallet_journal_lines line
         JOIN public.rinovyx_platform_wallet_journal_batches batch USING (batch_id)
        WHERE batch.source_reference=$1 AND line.account_code='PLATFORM_FEE_REVENUE'
          AND line.side='credit'`,
      [`fee-checkout:${checkoutId}`]
    );
    const cashFeeRevenue = await withFeeCheckoutExecutorContext(buyerId, client =>
      client.query<{ amount: string }>(
        `SELECT COALESCE(sum(line.amount_minor_units),0)::text AS amount
           FROM public.rinovyx_platform_fee_cash_journal_lines line
           JOIN public.rinovyx_platform_fee_cash_journal_batches batch USING (batch_id)
          WHERE batch.checkout_id=$1::uuid AND line.account_code='PLATFORM_FEE_REVENUE'
            AND line.side='credit'`,
        [checkoutId]
      )
    );
    expect((BigInt(walletFeeRevenue.rows[0]?.amount ?? "0") + BigInt(cashFeeRevenue.rows[0]?.amount ?? "0")).toString()).toBe("7000");
    const legacyDepositAfterCapture = await admin.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM public.rinovyx_deposit_ledger_events
        WHERE tenant_id=$1 AND order_id=$2::uuid AND event_type='deposit_verified'`,
      [eligible.tenantId,eligible.orderId]
    );
    expect(legacyDepositAfterCapture.rows[0]?.count).toBe("0");
    const captureReplay = await withBuyerContext(async client => {
      const result = await client.query<{ capture: Record<string, unknown> }>(
        "SELECT public.rinovyx_capture_buyer_fee_checkout($1::uuid) AS capture",
        [checkoutId]
      );
      return result.rows[0]!.capture;
    });
    expect(captureReplay.kind).toBe("already_completed");

    const retryEligible = await createEligibleFinancialOrder(0, false, true, "valid", false, "IRR");
    await withBuyerContext(async client => {
      const claim = await client.query<{ result: { kind: string } }>(
        "SELECT public.rinovyx_claim_public_order_for_buyer($1::uuid,$2::bytea) AS result",
        [retryEligible.orderId,retryEligible.tokenHash]
      );
      expect(claim.rows[0]?.result.kind).toBe("claimed");
      return true;
    });
    const retryQuote = await withBuyerContext(async client => {
      const result = await client.query<{ quote: Record<string, unknown> }>(
        "SELECT public.rinovyx_get_buyer_fee_checkout_quote($1::uuid) AS quote",
        [retryEligible.orderId]
      );
      return result.rows[0]!.quote;
    });
    const retryQuoteDigest = createHash("sha256").update([
      "rinovyx-buyer-fee-checkout-v1",buyerId,retryEligible.orderId,
      String(retryQuote.currencyCode),String(retryQuote.currencyMinorUnitExponent),
      String(retryQuote.grossFeeMinorUnits),String(retryQuote.availableCreditMinorUnits),
      String(retryQuote.maxCreditApplicableMinorUnits),String(retryQuote.remainingFeeIfAppliedMinorUnits)
    ].join("\n"),"utf8").digest();
    const retryCheckout = await (async () => {
      const client = await admin.connect();
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor");
        await client.query("SELECT set_config('app.user_id',$1,true)", [buyerId]);
        const result = await client.query<{ checkout: Record<string, unknown> }>(
          `SELECT public.rinovyx_create_buyer_fee_checkout(
             $1::uuid,$2::bigint,$3::bytea,$4::text
           ) AS checkout`,
          [retryEligible.orderId,"0",retryQuoteDigest,`fee-cash-retry-checkout:${randomUUID()}`]
        );
        await client.query("COMMIT");
        return result.rows[0]!.checkout;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    })();
    const retryCheckoutId = String(retryCheckout.checkoutId);
    const firstAttempt = await withBuyerContext(async client => {
      const result = await client.query<{ declaration: Record<string, unknown> }>(
        `SELECT public.rinovyx_declare_buyer_fee_cash_remainder(
           $1::uuid,$2::text,$3::text
         ) AS declaration`,
        [retryCheckoutId,"retry-transfer-reference-001",`fee-cash-reject-attempt:${randomUUID()}`]
      );
      return result.rows[0]!.declaration;
    });
    async function withFinanceReviewerContext<T>(work: (client: import("pg").PoolClient) => Promise<T>): Promise<T> {
      return withFeeCheckoutExecutorContext(financeReviewerUserId, work);
    }
    const rejected = await withFinanceReviewerContext(async client => {
      const result = await client.query<{ result: Record<string, unknown> }>(
        "SELECT public.platform_review_buyer_fee_cash_declaration($1::uuid,'reject',$2::text) AS result",
        [firstAttempt.declarationId,"Transfer reference could not be reconciled"]
      );
      return result.rows[0]!.result;
    });
    expect(rejected).toMatchObject({ kind: "rejected", checkoutState: "created" });
    const secondAttempt = await withFeeCheckoutExecutorContext(buyerId, async client => {
      const result = await client.query<{ declaration: Record<string, unknown> }>(
        `SELECT public.rinovyx_declare_buyer_fee_cash_remainder(
           $1::uuid,$2::text,$3::text
         ) AS declaration`,
        [retryCheckoutId,"corrected-transfer-reference-002",`fee-cash-retry-attempt:${randomUUID()}`]
      );
      return result.rows[0]!.declaration;
    });
    expect(secondAttempt).toMatchObject({ kind: "declared", amountMinorUnits: "7000", attemptNumber: 2 });
    const retryVerified = await withFinanceContext(async client => {
      const result = await client.query<{ result: Record<string, unknown> }>(
        "SELECT public.platform_review_buyer_fee_cash_declaration($1::uuid,'verify',$2::text) AS result",
        [secondAttempt.declarationId,"Corrected transfer evidence manually reconciled"]
      );
      return result.rows[0]!.result;
    });
    expect(retryVerified).toMatchObject({ kind: "verified", checkoutState: "cash_fee_verified" });
    const cashOnlyCapture = await withBuyerContext(async client => {
      const result = await client.query<{ capture: Record<string, unknown> }>(
        "SELECT public.rinovyx_capture_buyer_fee_checkout($1::uuid) AS capture",
        [retryCheckoutId]
      );
      return result.rows[0]!.capture;
    });
    expect(cashOnlyCapture).toMatchObject({
      kind: "completed",
      grossFeeMinorUnits: "7000",
      walletCreditMinorUnits: "0",
      cashRemainderMinorUnits: "7000"
    });
    const cashOnlyWalletRedemptions = await admin.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM public.rinovyx_buyer_wallet_ledger_entries
        WHERE source_reference=$1 AND source_type='wallet_redemption'`,
      [`fee-checkout:${retryCheckoutId}`]
    );
    expect(cashOnlyWalletRedemptions.rows[0]?.count).toBe("0");
    const cashOnlyJournal = await withFeeCheckoutExecutorContext(buyerId, client =>
      client.query<{ amount_minor_units: string }>(
        "SELECT amount_minor_units::text FROM public.rinovyx_platform_fee_cash_journal_batches WHERE checkout_id=$1::uuid",
        [retryCheckoutId]
      )
    );
    expect(cashOnlyJournal.rows[0]?.amount_minor_units).toBe("7000");

    const attemptHistory = await admin.query<{ attempt_number: number; status: string }>(
      `SELECT attempt_number,status
         FROM public.rinovyx_buyer_fee_cash_declarations
        WHERE checkout_id=$1::uuid ORDER BY attempt_number`,
      [retryCheckoutId]
    );
    expect(attemptHistory.rows).toEqual([
      { attempt_number: 1, status: "rejected" },
      { attempt_number: 2, status: "verified" }
    ]);

    const applicationPrivileges = await admin.query<{
      app_can_create: boolean; app_can_read_checkout: boolean;
      app_can_declare_cash: boolean; app_can_review_cash: boolean;
      app_can_read_cash_table: boolean; executor_can_create: boolean; worker_can_expire: boolean;
    }>(
      `SELECT
         has_function_privilege('infinyx_app','public.rinovyx_create_buyer_fee_checkout(uuid,bigint,bytea,text)','EXECUTE') AS app_can_create,
         has_table_privilege('infinyx_app','public.rinovyx_buyer_fee_checkouts','SELECT') AS app_can_read_checkout,
         has_function_privilege('infinyx_app','public.rinovyx_declare_buyer_fee_cash_remainder(uuid,text,text)','EXECUTE') AS app_can_declare_cash,
         has_function_privilege('infinyx_app','public.platform_review_buyer_fee_cash_declaration(uuid,text,text)','EXECUTE') AS app_can_review_cash,
         has_table_privilege('infinyx_app','public.rinovyx_buyer_fee_cash_declarations','SELECT') AS app_can_read_cash_table,
         has_function_privilege('infinyx_app','public.rinovyx_capture_buyer_fee_checkout(uuid)','EXECUTE') AS app_can_capture_checkout,
         has_function_privilege('infinyx_rinovyx_fee_checkout_executor','public.rinovyx_create_buyer_fee_checkout(uuid,bigint,bytea,text)','EXECUTE') AS executor_can_create,
         has_function_privilege('rinovyx_financial_worker','public.rinovyx_expire_buyer_fee_checkouts(integer)','EXECUTE') AS worker_can_expire`
    );
    expect(applicationPrivileges.rows).toEqual([{
      app_can_create: false,
      app_can_read_checkout: false,
      app_can_declare_cash: false,
      app_can_review_cash: false,
      app_can_read_cash_table: false,
      app_can_capture_checkout: false,
      executor_can_create: true,
      worker_can_expire: true
    }]);

    // Do not leak test-only finance staff into later global notification fixtures.
    await admin.query(
      `UPDATE public.platform_staff_role_assignments
          SET revoked_at=clock_timestamp(),revoked_by_user_id=$2::uuid
        WHERE user_id = ANY($1::uuid[]) AND revoked_at IS NULL`,
      [[financeUserId,financeReviewerUserId],financeCreatorId]
    );
    await admin.query(
      `UPDATE public.platform_staff_accounts
          SET status='disabled',status_changed_by_user_id=$2::uuid,
              status_changed_at=clock_timestamp(),updated_at=clock_timestamp()
        WHERE user_id = ANY($1::uuid[])`,
      [[financeUserId,financeReviewerUserId],financeCreatorId]
    );
  });

  it("requires explicit buyer confirmation for order reviews and exercises public and seller review reads", async () => {
    const executorPrivileges = await admin.query<{ can_create_in_public: boolean; can_login: boolean; can_bypass_rls: boolean }>(
      `SELECT has_schema_privilege('infinyx_rinovyx_review_executor','public','CREATE') AS can_create_in_public,
              (SELECT rolcanlogin FROM pg_roles WHERE rolname='infinyx_rinovyx_review_executor') AS can_login,
              (SELECT rolbypassrls FROM pg_roles WHERE rolname='infinyx_rinovyx_review_executor') AS can_bypass_rls`
    );
    expect(executorPrivileges.rows[0]).toEqual({
      can_create_in_public: false, can_login: false, can_bypass_rls: true
    });
    const eligible = await createEligibleFinancialOrder(0.25);
    const confirmation = await admin.query<{ result: { status: string; replayed: boolean } }>(
      "SELECT public.rinovyx_submit_buyer_delivery_response($1::bytea,'confirm_receipt',$2::text) AS result",
      [eligible.tokenHash, `review-confirm:${randomUUID()}`]
    );
    expect(confirmation.rows[0]?.result.status).toBe("buyer_confirmed");
    expect(confirmation.rows[0]?.result.replayed).toBe(false);

    const idempotencyKey = `review-submit:${randomUUID()}`;
    const submit = (key: string) => appPool.query<{ result: { status: string; reviewId?: string; replayed?: boolean } }>(
      `SELECT public.rinovyx_submit_order_review(
         $1::bytea,5,4,5,4,'Integration review',$2::text
       ) AS result`,
      [eligible.tokenHash, key]
    );
    const first = await submit(idempotencyKey);
    expect(first.rows[0]?.result.status).toBe("submitted");
    expect(first.rows[0]?.result.replayed).toBe(false);
    const replay = await submit(idempotencyKey);
    expect(replay.rows[0]?.result).toEqual({
      status: "submitted", reviewId: first.rows[0]?.result.reviewId, replayed: true
    });

    const publicReviews = await appPool.query<{ result: { aggregate: { status: string }; reviews: unknown[] } }>(
      "SELECT public.rinovyx_list_public_store_reviews($1,20) AS result",
      [eligible.storeSlug]
    );
    expect(publicReviews.rows[0]?.result.aggregate.status).toBe("minimum_count_not_met");
    expect(publicReviews.rows[0]?.result.reviews).toHaveLength(1);

    const seller = await appPool.connect();
    try {
      await seller.query("BEGIN");
      await seller.query("SELECT set_config('app.tenant_id',$1,true)", [eligible.tenantId]);
      await seller.query("SELECT set_config('app.user_id',$1,true)", [eligible.sellerUserId]);
      const inbox = await seller.query<{ result: { reviews: Array<{ reviewId: string }> } }>(
        "SELECT public.rinovyx_list_seller_order_reviews($1,100) AS result",
        [eligible.tenantId]
      );
      expect(inbox.rows[0]?.result.reviews).toHaveLength(1);
      expect(inbox.rows[0]?.result.reviews[0]?.reviewId).toBe(first.rows[0]?.result.reviewId);
      const response = await seller.query<{ result: { status: string } }>(
        "SELECT public.rinovyx_respond_to_order_review($1,$2::uuid,$3,$4) AS result",
        [eligible.tenantId, first.rows[0]?.result.reviewId, "از ثبت تجربه‌تان ممنونیم.", `seller-response:${randomUUID()}`]
      );
      expect(response.rows[0]?.result.status).toBe("responded");
      await seller.query("COMMIT");
    } catch (error) {
      await seller.query("ROLLBACK");
      throw error;
    } finally {
      seller.release();
    }

    const moderatorId = randomUUID();
    const provisionerId = randomUUID();
    await admin.query("INSERT INTO public.users (id) VALUES ($1::uuid),($2::uuid)", [moderatorId, provisionerId]);
    await admin.query(
      "INSERT INTO public.platform_staff_accounts (user_id,created_by_user_id) VALUES ($1::uuid,$2::uuid)",
      [moderatorId, provisionerId]
    );
    await admin.query(
      "INSERT INTO public.platform_staff_role_assignments (user_id,role_key,assigned_by_user_id) VALUES ($1::uuid,'platform_review_moderator',$2::uuid)",
      [moderatorId, provisionerId]
    );
    const moderationCorrelation = randomUUID();
    const moderationClient = await appPool.connect();
    try {
      await moderationClient.query("BEGIN");
      await moderationClient.query("SELECT set_config('app.user_id',$1,true)", [moderatorId]);
      await moderationClient.query("SET LOCAL ROLE infinyx_app");
      const queue = await moderationClient.query<{ result: { reviews: Array<{ reviewId: string }> } }>(
        "SELECT public.platform_list_order_reviews($1::uuid,20,$2::uuid) AS result",
        [moderatorId, randomUUID()]
      );
      expect(queue.rows[0]?.result.reviews.some(item => item.reviewId === first.rows[0]?.result.reviewId)).toBe(true);
      const hidden = await moderationClient.query<{ result: { status: string; replayed: boolean } }>(
        "SELECT public.platform_moderate_order_review($1::uuid,$2::uuid,'hide',$3,$4::uuid) AS result",
        [moderatorId, first.rows[0]?.result.reviewId, "مغایرت با سیاست محتوای آزمایشی", moderationCorrelation]
      );
      expect(hidden.rows[0]?.result).toEqual({ status: "hidden", replayed: false });
      await moderationClient.query("COMMIT");
    } catch (error) {
      await moderationClient.query("ROLLBACK");
      throw error;
    } finally {
      moderationClient.release();
    }
    const hiddenPublic = await appPool.query<{ result: { reviews: unknown[] } }>(
      "SELECT public.rinovyx_list_public_store_reviews($1,20) AS result",
      [eligible.storeSlug]
    );
    expect(hiddenPublic.rows[0]?.result.reviews).toHaveLength(0);

    const restoreCorrelation = randomUUID();
    const restoreClient = await appPool.connect();
    try {
      await restoreClient.query("BEGIN");
      await restoreClient.query("SELECT set_config('app.user_id',$1,true)", [moderatorId]);
      await restoreClient.query("SET LOCAL ROLE infinyx_app");
      const restored = await restoreClient.query<{ result: { status: string; replayed: boolean } }>(
        "SELECT public.platform_moderate_order_review($1::uuid,$2::uuid,'restore',$3,$4::uuid) AS result",
        [moderatorId, first.rows[0]?.result.reviewId, "بررسی انجام شد و نظر مجاز است", restoreCorrelation]
      );
      expect(restored.rows[0]?.result).toEqual({ status: "restored", replayed: false });
      await restoreClient.query("COMMIT");
    } catch (error) {
      await restoreClient.query("ROLLBACK");
      throw error;
    } finally {
      restoreClient.release();
    }
    const restoredPublic = await appPool.query<{ result: { reviews: unknown[] } }>(
      "SELECT public.rinovyx_list_public_store_reviews($1,20) AS result",
      [eligible.storeSlug]
    );
    expect(restoredPublic.rows[0]?.result.reviews).toHaveLength(1);
    const moderationAudit = await admin.query<{ correlation_id: string; resource_type: string }>(
      "SELECT correlation_id::text,resource_type FROM public.security_audit_events WHERE correlation_id = ANY($1::uuid[]) ORDER BY correlation_id",
      [[moderationCorrelation, restoreCorrelation]]
    );
    expect(moderationAudit.rows.map(row => row.resource_type)).toEqual([
      "rinovyx.order_review", "rinovyx.order_review"
    ]);

    await expect(appPool.query("SELECT review_id FROM public.rinovyx_order_reviews LIMIT 1"))
      .rejects.toMatchObject({ code: "42501" });
  }, 30_000);

  it("never grants review eligibility to an operational auto-confirmation", async () => {
    const automatic = await createEligibleFinancialOrder(3);
    const processed = await admin.query<{ processed: number }>(
      "SELECT public.rinovyx_auto_confirm_expired_delivery_windows(100) AS processed"
    );
    expect(processed.rows[0]?.processed).toBeGreaterThanOrEqual(1);
    const state = await admin.query<{ state: string }>(
      "SELECT state FROM public.rinovyx_delivery_confirmation_workflows WHERE tenant_id=$1 AND order_id=$2::uuid",
      [automatic.tenantId, automatic.orderId]
    );
    expect(state.rows[0]?.state).toBe("auto_confirmed");
    const result = await appPool.query<{ result: { status: string } }>(
      `SELECT public.rinovyx_submit_order_review(
         $1::bytea,5,5,5,5,'Must not qualify',$2::text
       ) AS result`,
      [automatic.tokenHash, `auto-review:${randomUUID()}`]
    );
    expect(result.rows[0]?.result.status).toBe("review_not_eligible");
  }, 30_000);

  it("blocks review submission while a buyer case remains unresolved", async () => {
    const fixture = await createEligibleFinancialOrder(0.25);
    const confirmed = await admin.query<{ result: { status: string } }>(
      "SELECT public.rinovyx_submit_buyer_delivery_response($1::bytea,'confirm_receipt',$2::text) AS result",
      [fixture.tokenHash, `case-review-confirm:${randomUUID()}`]
    );
    expect(confirmed.rows[0]?.result.status).toBe("buyer_confirmed");
    const opened = await admin.query<{ result: { status?: string; caseId?: string } }>(
      "SELECT public.rinovyx_submit_buyer_order_case($1::bytea,'complaint','product_quality') AS result",
      [fixture.tokenHash]
    );
    expect(opened.rows[0]?.result.caseId).toBeTruthy();
    const review = await appPool.query<{ result: { status: string } }>(
      `SELECT public.rinovyx_submit_order_review(
         $1::bytea,5,5,5,5,'Blocked by unresolved case',$2::text
       ) AS result`,
      [fixture.tokenHash, `case-review:${randomUUID()}`]
    );
    expect(review.rows[0]?.result.status).toBe("review_not_eligible");
  }, 30_000);

  it("serializes concurrent review submissions so one order can create only one review", async () => {
    const fixture = await createEligibleFinancialOrder(0.25);
    const confirmed = await admin.query<{ result: { status: string } }>(
      "SELECT public.rinovyx_submit_buyer_delivery_response($1::bytea,'confirm_receipt',$2::text) AS result",
      [fixture.tokenHash, `concurrent-review-confirm:${randomUUID()}`]
    );
    expect(confirmed.rows[0]?.result.status).toBe("buyer_confirmed");
    const submit = (key: string) => appPool.query<{ result: { status: string } }>(
      `SELECT public.rinovyx_submit_order_review(
         $1::bytea,5,5,5,5,'Concurrent review',$2::text
       ) AS result`,
      [fixture.tokenHash, key]
    );
    const results = await Promise.all([
      submit(`concurrent-review-a:${randomUUID()}`),
      submit(`concurrent-review-b:${randomUUID()}`)
    ]);
    expect(results.map(item => item.rows[0]?.result.status).sort()).toEqual(["already_reviewed","submitted"]);
    const count = await admin.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM public.rinovyx_order_reviews WHERE tenant_id=$1 AND order_id=$2::uuid",
      [fixture.tenantId, fixture.orderId]
    );
    expect(count.rows[0]?.count).toBe("1");
  }, 30_000);

  it("grants the non-login finance executor only the immutable order key needed for row locking", async () => {
    const privileges = await admin.query<{
      finance_can_lock: boolean;
      finance_has_table_update: boolean;
      deposit_verifier_can_lock: boolean;
      deposit_verifier_has_table_update: boolean;
      deposit_verifier_can_login: boolean;
      refund_executor_can_lock: boolean;
      app_can_lock: boolean;
      app_has_table_update: boolean;
    }>(
      `SELECT
         has_column_privilege('infinyx_platform_finance_executor','public.orders','order_id','UPDATE') AS finance_can_lock,
         has_table_privilege('infinyx_platform_finance_executor','public.orders','UPDATE') AS finance_has_table_update,
         has_column_privilege('infinyx_platform_deposit_verifier_executor','public.orders','order_id','UPDATE') AS deposit_verifier_can_lock,
         has_table_privilege('infinyx_platform_deposit_verifier_executor','public.orders','UPDATE') AS deposit_verifier_has_table_update,
         (SELECT rolcanlogin FROM pg_catalog.pg_roles WHERE rolname='infinyx_platform_deposit_verifier_executor') AS deposit_verifier_can_login,
         has_column_privilege('infinyx_platform_refund_order_executor','public.orders','order_id','UPDATE') AS refund_executor_can_lock,
         has_column_privilege('infinyx_app','public.orders','order_id','UPDATE') AS app_can_lock,
         has_table_privilege('infinyx_app','public.orders','UPDATE') AS app_has_table_update`
    );
    expect(privileges.rows[0]).toEqual({
      finance_can_lock:false,
      finance_has_table_update:false,
      deposit_verifier_can_lock:true,
      deposit_verifier_has_table_update:false,
      deposit_verifier_can_login:false,
      refund_executor_can_lock:false,
      app_can_lock:false,
      app_has_table_update:false
    });
  });

  it("creates one platform purchase notification only after a committed authorized deposit verification", async () => {
    const recipient = randomUUID();
    const reviewer = randomUUID();
    const provisioner = randomUUID();
    await admin.query("INSERT INTO public.users (id) VALUES ($1::uuid),($2::uuid),($3::uuid)",
      [recipient,reviewer,provisioner]);
    await admin.query(
      "INSERT INTO public.platform_staff_accounts (user_id,created_by_user_id) VALUES ($1::uuid,$3::uuid),($2::uuid,$3::uuid)",
      [recipient,reviewer,provisioner]
    );
    await admin.query(
      "INSERT INTO public.platform_staff_role_assignments (user_id,role_key,assigned_by_user_id) VALUES ($1::uuid,'platform_finance_viewer',$2::uuid)",
      [recipient,provisioner]
    );
    await admin.query(
      "INSERT INTO public.platform_staff_role_assignments (user_id,role_key,assigned_by_user_id) VALUES ($1::uuid,'platform_finance_verifier',$2::uuid)",
      [reviewer,provisioner]
    );

    const fixture = await createEligibleFinancialOrder(0,false,true,"missing",false);
    const declarationId = randomUUID();
    const transferReference = `notification-test-${randomUUID().replaceAll("-", "").slice(0, 18)}`;
    const destinationAccountRef = "rinovyx-test-account";
    const snapshot = await admin.query<{ deposit_minor_units: string }>(
      "SELECT deposit_minor_units::text FROM public.rinovyx_deposit_order_snapshots WHERE tenant_id=$1 AND order_id=$2::uuid",
      [fixture.tenantId,fixture.orderId]
    );
    const amount = snapshot.rows[0]?.deposit_minor_units;
    if (!amount) throw new Error("The notification fixture is missing its immutable deposit snapshot.");

    const claim = await admin.connect();
    try {
      await claim.query("BEGIN");
      await claim.query("SELECT set_config('app.tenant_id',$1,true)",[fixture.tenantId]);
      await claim.query(
        `INSERT INTO public.rinovyx_deposit_payment_declarations
           (declaration_id,tenant_id,order_id,idempotency_key,amount_minor_units,
            destination_account_ref,transfer_reference)
         VALUES ($1::uuid,$2,$3::uuid,$4,$5::bigint,$6,$7)`,
        [declarationId,fixture.tenantId,fixture.orderId,
          `notification-declaration:${fixture.orderId}`,amount,destinationAccountRef,transferReference]
      );
      await claim.query(
        `INSERT INTO public.rinovyx_deposit_ledger_events
           (event_id,tenant_id,order_id,declaration_id,event_type,idempotency_key,
            amount_minor_units,destination_account_ref,transfer_reference,actor_type,occurred_at)
         VALUES ($1::uuid,$2,$3::uuid,$4::uuid,'payment_reported',$5,$6::bigint,$7,$8,'buyer',clock_timestamp())`,
        [randomUUID(),fixture.tenantId,fixture.orderId,declarationId,
          `notification-payment-reported:${fixture.orderId}`,amount,destinationAccountRef,transferReference]
      );
      await claim.query("COMMIT");
    } catch (error) {
      await claim.query("ROLLBACK");
      throw error;
    } finally {
      claim.release();
    }

    const beforeVerification = await admin.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM public.rinovyx_platform_purchase_notifications WHERE tenant_id=$1 AND order_id=$2::uuid",
      [fixture.tenantId,fixture.orderId]
    );
    expect(beforeVerification.rows[0]?.count).toBe("0");

    const verify = await admin.connect();
    let verificationResult: { kind?: string } | undefined;
    try {
      await verify.query("BEGIN");
      await verify.query("SELECT set_config('app.user_id',$1,true)",[reviewer]);
      const result = await verify.query<{ result: { kind?: string } }>(
        "SELECT public.platform_verify_deposit_payment_declaration($1::uuid,$2::uuid) AS result",
        [reviewer,declarationId]
      );
      verificationResult = result.rows[0]?.result;
      await verify.query("COMMIT");
    } catch (error) {
      await verify.query("ROLLBACK");
      throw error;
    } finally {
      verify.release();
    }
    expect(verificationResult?.kind).toBe("verified");

    const replay = await admin.connect();
    try {
      await replay.query("BEGIN");
      await replay.query("SELECT set_config('app.user_id',$1,true)",[reviewer]);
      const result = await replay.query<{ result: { kind?: string } }>(
        "SELECT public.platform_verify_deposit_payment_declaration($1::uuid,$2::uuid) AS result",
        [reviewer,declarationId]
      );
      expect(result.rows[0]?.result.kind).toBe("already_verified");
      await replay.query("COMMIT");
    } catch (error) {
      await replay.query("ROLLBACK");
      throw error;
    } finally {
      replay.release();
    }

    const notifications = await admin.query<{
      notification_id: string;
      recipient_user_id: string;
      deposit_amount_minor_units: string;
      currency_code: string;
      source_event_id: string;
      read_at: Date | null;
    }>(
      `SELECT notification.notification_id::text,notification.recipient_user_id::text,
              notification.deposit_amount_minor_units::text,notification.currency_code,
              notification.source_event_id::text,notification.read_at
         FROM public.rinovyx_platform_purchase_notifications notification
        WHERE notification.tenant_id=$1 AND notification.order_id=$2::uuid
          AND notification.recipient_user_id IN ($3::uuid,$4::uuid)`,
      [fixture.tenantId,fixture.orderId,recipient,reviewer]
    );
    expect(notifications.rows).toHaveLength(2);
    expect(notifications.rows.map(row => row.recipient_user_id).sort()).toEqual([recipient,reviewer].sort());
    for (const notification of notifications.rows) {
      expect(notification).toMatchObject({ deposit_amount_minor_units:amount, currency_code:"USD", read_at:null });
    }
    expect(new Set(notifications.rows.map(row => row.source_event_id)).size).toBe(1);

    const feedCorrelation = randomUUID();
    const feedClient = await admin.connect();
    let recipientFeed: { notifications: Array<Record<string, unknown>>; unreadCount: number } | undefined;
    try {
      await feedClient.query("BEGIN");
      await feedClient.query("SELECT set_config('app.user_id',$1,true)",[recipient]);
      await feedClient.query("SET LOCAL ROLE infinyx_app");
      const feed = await feedClient.query<{ result: { notifications: Array<Record<string, unknown>>; unreadCount: number } }>(
        "SELECT public.platform_list_purchase_notifications($1::uuid,20,$2::uuid) AS result",
        [recipient,feedCorrelation]
      );
      recipientFeed = feed.rows[0]?.result;
      await feedClient.query("COMMIT");
    } catch (error) {
      await feedClient.query("ROLLBACK");
      throw error;
    } finally {
      feedClient.release();
    }
    expect(recipientFeed?.unreadCount).toBe(1);
    expect(recipientFeed?.notifications).toHaveLength(1);
    const recipientNotificationId = notifications.rows.find(row => row.recipient_user_id === recipient)!.notification_id;
    expect(recipientFeed?.notifications[0]).toMatchObject({
      notificationId:recipientNotificationId,
      tenantId:fixture.tenantId,
      orderId:fixture.orderId,
      depositAmountMinorUnits:Number(amount),
      currencyCode:"USD",
      readAt:null
    });

    const readCorrelation = randomUUID();
    const readClient = await admin.connect();
    let readResult: { status?: string; readAt?: string } | undefined;
    try {
      await readClient.query("BEGIN");
      await readClient.query("SELECT set_config('app.user_id',$1,true)",[recipient]);
      await readClient.query("SET LOCAL ROLE infinyx_app");
      const marked = await readClient.query<{ result: { status?: string; readAt?: string } }>(
        "SELECT public.platform_mark_purchase_notification_read($1::uuid,$2::uuid,$3::uuid) AS result",
        [recipient,recipientNotificationId,readCorrelation]
      );
      readResult = marked.rows[0]?.result;
      await readClient.query("COMMIT");
    } catch (error) {
      await readClient.query("ROLLBACK");
      throw error;
    } finally {
      readClient.release();
    }
    expect(readResult?.status).toBe("read");
    expect(readResult?.readAt).toBeTruthy();
    const auditRows = await admin.query<{ correlation_id: string; resource_type: string; resource_id: string }>(
      `SELECT correlation_id::text,resource_type,resource_id
         FROM public.security_audit_events
        WHERE correlation_id = ANY($1::uuid[])
        ORDER BY resource_type`,
      [[feedCorrelation,readCorrelation]]
    );
    expect(auditRows.rows).toHaveLength(2);
    expect(auditRows.rows).toEqual(expect.arrayContaining([
      { correlation_id:feedCorrelation, resource_type:"platform.purchase_notifications.queue", resource_id:"queue" },
      { correlation_id:readCorrelation, resource_type:"platform.purchase_notification.read", resource_id:recipientNotificationId }
    ]));
    const readBack = await admin.query<{ read_at: Date | null }>(
      "SELECT read_at FROM public.rinovyx_platform_purchase_notifications WHERE notification_id=$1::uuid AND recipient_user_id=$2::uuid",
      [recipientNotificationId,recipient]
    );
    expect(readBack.rows[0]?.read_at).toBeTruthy();
    const verifiedEvents = await admin.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM public.rinovyx_deposit_ledger_events WHERE tenant_id=$1 AND order_id=$2::uuid AND event_type='deposit_verified'",
      [fixture.tenantId,fixture.orderId]
    );
    expect(verifiedEvents.rows[0]?.count).toBe("1");
  },60_000);

  it("accepts an order-bound buyer card-transfer declaration once without treating it as bank verification", async () => {
    const { tenantId, orderId, tokenHash } = await createEligibleFinancialOrder(3, false, true);
    const idempotencyKey = `buyer-deposit-declaration:${randomUUID()}`;
    const destinationAccountRef = "rinovyx-test-account";
    const transferReference = `bank-ref-${randomUUID().replaceAll("-", "").slice(0, 16)}`;

    const submitted = await appPool.query<{ result: {
      status: string; declarationId: string; amountMinorUnits: number;
    } }>(
      `SELECT public.rinovyx_submit_buyer_deposit_payment_declaration(
         $1::bytea, $2::text, $3::text, $4::text
       ) AS result`,
      [tokenHash, idempotencyKey, destinationAccountRef, transferReference]
    );
    expect(submitted.rows[0]?.result.status).toBe("submitted");
    expect(submitted.rows[0]?.result.amountMinorUnits).toBe(depositMinorUnits);
    const declarationId = submitted.rows[0]!.result.declarationId;

    const replay = await appPool.query<{ result: {
      status: string; declarationId: string; amountMinorUnits: number;
    } }>(
      `SELECT public.rinovyx_submit_buyer_deposit_payment_declaration(
         $1::bytea, $2::text, $3::text, $4::text
       ) AS result`,
      [tokenHash, idempotencyKey, destinationAccountRef, transferReference]
    );
    expect(replay.rows[0]?.result).toEqual({
      status: "replayed",
      declarationId,
      amountMinorUnits: depositMinorUnits
    });

    const invalidCredential = await appPool.query<{ result: { status: string } }>(
      `SELECT public.rinovyx_submit_buyer_deposit_payment_declaration(
         $1::bytea, $2::text, $3::text, $4::text
       ) AS result`,
      [randomBytes(32), `buyer-deposit-invalid:${randomUUID()}`, destinationAccountRef, transferReference]
    );
    expect(invalidCredential.rows[0]?.result).toEqual({ status: "credential_unavailable" });

    const persisted = await admin.query<{
      declarations: string; reported: string; verified: string; amount: string;
    }>(
      `SELECT
         (SELECT count(*)::text FROM public.rinovyx_deposit_payment_declarations
           WHERE tenant_id = $1 AND order_id = $2::uuid) AS declarations,
         (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = $1 AND order_id = $2::uuid AND event_type = 'payment_reported') AS reported,
         (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = $1 AND order_id = $2::uuid AND event_type = 'deposit_verified') AS verified,
         (SELECT amount_minor_units::text FROM public.rinovyx_deposit_payment_declarations
           WHERE tenant_id = $1 AND order_id = $2::uuid AND declaration_id = $3::uuid) AS amount`,
      [tenantId, orderId, declarationId]
    );
    expect(persisted.rows[0]).toEqual({
      declarations: "1",
      reported: "1",
      verified: "0",
      amount: String(depositMinorUnits)
    });
  }, 30_000);

  it("keeps the already-recognized 7% revenue unchanged after the two-hour delivery response window", async () => {
    const { tenantId, orderId } = await createEligibleFinancialOrder(3);
    const processed = await admin.query<{ processed: number }>(
      "SELECT public.rinovyx_auto_confirm_expired_delivery_windows(100) AS processed"
    );
    expect(processed.rows[0]?.processed).toBeGreaterThanOrEqual(1);

    const result = await admin.query<{
      state: string;
      buyer_receipts: string;
      recognized_events: string;
      recognized_amount: string;
      settlement_batches: string;
      outbox_events: string;
      debit_total: string;
      credit_total: string;
    }>(
      `SELECT workflow.state,
              (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events event
                WHERE event.tenant_id = workflow.tenant_id AND event.order_id = workflow.order_id
                  AND event.event_type = 'buyer_receipt_confirmed') AS buyer_receipts,
              (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events event
                WHERE event.tenant_id = workflow.tenant_id AND event.order_id = workflow.order_id
                  AND event.event_type = 'platform_share_recognized') AS recognized_events,
              (SELECT COALESCE(sum(event.amount_minor_units), 0)::text
                 FROM public.rinovyx_deposit_ledger_events event
                WHERE event.tenant_id = workflow.tenant_id AND event.order_id = workflow.order_id
                  AND event.event_type = 'platform_share_recognized') AS recognized_amount,
              (SELECT count(*)::text FROM public.rinovyx_financial_journal_batches batch
                WHERE batch.tenant_id = workflow.tenant_id AND batch.order_id = workflow.order_id
                  AND batch.source_operation = 'commission_settlement') AS settlement_batches,
              (SELECT count(*)::text FROM public.rinovyx_financial_outbox outbox
                WHERE outbox.tenant_id = workflow.tenant_id AND outbox.order_id = workflow.order_id
                  AND outbox.event_type = 'commission_settled') AS outbox_events,
              (SELECT COALESCE(sum(line.amount_minor_units) FILTER (WHERE line.side = 'debit'), 0)::text
                 FROM public.rinovyx_financial_journal_lines line
                 JOIN public.rinovyx_financial_journal_batches batch
                   ON batch.tenant_id = line.tenant_id AND batch.batch_id = line.batch_id
                WHERE batch.tenant_id = workflow.tenant_id AND batch.order_id = workflow.order_id
                  AND batch.source_operation = 'commission_settlement') AS debit_total,
              (SELECT COALESCE(sum(line.amount_minor_units) FILTER (WHERE line.side = 'credit'), 0)::text
                 FROM public.rinovyx_financial_journal_lines line
                 JOIN public.rinovyx_financial_journal_batches batch
                   ON batch.tenant_id = line.tenant_id AND batch.batch_id = line.batch_id
                WHERE batch.tenant_id = workflow.tenant_id AND batch.order_id = workflow.order_id
                  AND batch.source_operation = 'commission_settlement') AS credit_total
         FROM public.rinovyx_delivery_confirmation_workflows workflow
        WHERE workflow.tenant_id = $1 AND workflow.order_id = $2::uuid`,
      [tenantId, orderId]
    );
    expect(result.rows[0]).toEqual({
      state: "auto_confirmed",
      buyer_receipts: "0",
      recognized_events: "1",
      recognized_amount: String(depositMinorUnits),
      settlement_batches: "1",
      outbox_events: "1",
      debit_total: String(depositMinorUnits),
      credit_total: String(depositMinorUnits)
    });

    const retry = await admin.query<{ settled: boolean }>(
      "SELECT public.rinovyx_try_settle_commission($1, $2::uuid) AS settled",
      [tenantId, orderId]
    );
    expect(retry.rows[0]?.settled).toBe(true);
    const repeated = await admin.query<{ events: string; batches: string; outbox: string }>(
      `SELECT
         (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = $1 AND order_id = $2::uuid AND event_type = 'platform_share_recognized') AS events,
         (SELECT count(*)::text FROM public.rinovyx_financial_journal_batches
           WHERE tenant_id = $1 AND order_id = $2::uuid AND source_operation = 'commission_settlement') AS batches,
         (SELECT count(*)::text FROM public.rinovyx_financial_outbox
           WHERE tenant_id = $1 AND order_id = $2::uuid AND event_type = 'commission_settled') AS outbox`,
      [tenantId, orderId]
    );
    expect(repeated.rows[0]).toEqual({ events: "1", batches: "1", outbox: "1" });
  }, 30_000);

  it("recognizes the platform 7% before seller acceptance or delivery begins", async () => {
    const { tenantId, orderId } = await createEligibleFinancialOrder(1, false, false, "valid", false);
    const result = await admin.query<{
      recognized_events: string;
      settlement_batches: string;
      seller_acceptances: string;
      delivery_events: string;
      delivery_workflows: string;
      recognized_amount: string;
    }>(
      `SELECT
         (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = $1 AND order_id = $2::uuid
             AND event_type = 'platform_share_recognized') AS recognized_events,
         (SELECT count(*)::text FROM public.rinovyx_financial_journal_batches
           WHERE tenant_id = $1 AND order_id = $2::uuid
             AND source_operation = 'commission_settlement') AS settlement_batches,
         (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = $1 AND order_id = $2::uuid
             AND event_type = 'seller_accepted') AS seller_acceptances,
         (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = $1 AND order_id = $2::uuid
             AND event_type = 'delivered') AS delivery_events,
         (SELECT count(*)::text FROM public.rinovyx_delivery_confirmation_workflows
           WHERE tenant_id = $1 AND order_id = $2::uuid) AS delivery_workflows,
         (SELECT amount_minor_units::text FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = $1 AND order_id = $2::uuid
             AND event_type = 'platform_share_recognized') AS recognized_amount`,
      [tenantId, orderId]
    );
    expect(result.rows[0]).toEqual({
      recognized_events: "1",
      settlement_batches: "1",
      seller_acceptances: "0",
      delivery_events: "0",
      delivery_workflows: "0",
      recognized_amount: String(depositMinorUnits)
    });
  }, 30_000);

  it("recognizes the 7% at verified receipt and keeps buyer objections operationally independent", async () => {
    const beforeDeadline = await createEligibleFinancialOrder(1);
    const before = await admin.query<{ settlements: string; recognized: string }>(
      `SELECT
         (SELECT count(*)::text FROM public.rinovyx_financial_journal_batches
           WHERE tenant_id = $1 AND order_id = $2::uuid
             AND source_operation = 'commission_settlement') AS settlements,
         (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = $1 AND order_id = $2::uuid
             AND event_type = 'platform_share_recognized') AS recognized`,
      [beforeDeadline.tenantId, beforeDeadline.orderId]
    );
    expect(before.rows[0]).toEqual({ settlements: "1", recognized: "1" });

    const buyerResponse = await admin.query<{ result: { status: string; replayed: boolean } }>(
      "SELECT public.rinovyx_submit_buyer_delivery_response($1::bytea, 'object_delivery', $2::text) AS result",
      [beforeDeadline.tokenHash, `buyer-objection:${randomUUID()}`]
    );
    expect(buyerResponse.rows[0]?.result).toEqual({ status: "objection_open", replayed: false });

    const worker = await admin.query<{ processed: number }>(
      "SELECT public.rinovyx_auto_confirm_expired_delivery_windows(100) AS processed"
    );
    expect(worker.rows[0]?.processed).toBeGreaterThanOrEqual(0);
    const blocked = await admin.query<{ state: string; cases: string; settlements: string; recognized: string }>(
      `SELECT workflow.state,
              (SELECT count(*)::text FROM public.rinovyx_public_order_cases buyer_case
                WHERE buyer_case.tenant_id = workflow.tenant_id AND buyer_case.order_id = workflow.order_id
                  AND buyer_case.state IN ('open','responded')) AS cases,
              (SELECT count(*)::text FROM public.rinovyx_financial_journal_batches batch
                WHERE batch.tenant_id = workflow.tenant_id AND batch.order_id = workflow.order_id
                  AND batch.source_operation = 'commission_settlement') AS settlements,
              (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events event
                WHERE event.tenant_id = workflow.tenant_id AND event.order_id = workflow.order_id
                  AND event.event_type = 'platform_share_recognized') AS recognized
         FROM public.rinovyx_delivery_confirmation_workflows workflow
        WHERE workflow.tenant_id = $1 AND workflow.order_id = $2::uuid`,
      [beforeDeadline.tenantId, beforeDeadline.orderId]
    );
    expect(blocked.rows[0]).toEqual({
      state: "objection_open", cases: "1", settlements: "1", recognized: "1"
    });
  }, 30_000);

  it("keeps timeout auto-confirmation operational while a financial hold does not defer platform revenue", async () => {
    const { tenantId, orderId } = await createEligibleFinancialOrder(3, true);
    await admin.query("SELECT public.rinovyx_auto_confirm_expired_delivery_windows(100)");
    const result = await admin.query<{ state: string; settlements: string; recognized: string }>(
      `SELECT workflow.state,
              (SELECT count(*)::text FROM public.rinovyx_financial_journal_batches batch
                WHERE batch.tenant_id = workflow.tenant_id AND batch.order_id = workflow.order_id
                  AND batch.source_operation = 'commission_settlement') AS settlements,
              (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events event
                WHERE event.tenant_id = workflow.tenant_id AND event.order_id = workflow.order_id
                  AND event.event_type = 'platform_share_recognized') AS recognized
         FROM public.rinovyx_delivery_confirmation_workflows workflow
        WHERE workflow.tenant_id = $1 AND workflow.order_id = $2::uuid`,
      [tenantId, orderId]
    );
    expect(result.rows[0]).toEqual({ state: "auto_confirmed", settlements: "1", recognized: "1" });
  }, 30_000);

  it("keeps the financial settlement exactly-once when a buyer response races a worker-first timeout commit", async () => {
    const { tenantId, orderId, tokenHash } = await createEligibleFinancialOrder(3);
    const worker = await admin.connect();
    const observer = await admin.connect();
    let workerTransactionOpen = false;
    let buyerResponse: Promise<{ rows: Array<{ status: string; replayed: boolean }> }> | undefined;
    try {
      await worker.query("BEGIN");
      workerTransactionOpen = true;
      const processed = await worker.query<{ processed: number }>(
        "SELECT public.rinovyx_auto_confirm_expired_delivery_windows(100) AS processed"
      );
      expect(processed.rows[0]?.processed).toBeGreaterThanOrEqual(1);

      const buyerPid = (await observer.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]!.pid;
      buyerResponse = observer.query<{ status: string; replayed: boolean }>(
        `SELECT result->>'status' AS status, (result->>'replayed')::boolean AS replayed
           FROM (SELECT public.rinovyx_submit_buyer_delivery_response(
             $1::bytea, 'object_delivery', $2
           ) AS result) response`,
        [tokenHash, `financial-worker-first:${randomUUID()}`]
      );

      let observedLockWait = false;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const activity = await admin.query<{ wait_event_type: string | null }>(
          "SELECT wait_event_type FROM pg_catalog.pg_stat_activity WHERE pid = $1",
          [buyerPid]
        );
        if (activity.rows[0]?.wait_event_type === "Lock") {
          observedLockWait = true;
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      expect(observedLockWait).toBe(true);
      await worker.query("COMMIT");
      workerTransactionOpen = false;

      const response = await buyerResponse;
      expect(response.rows[0]).toEqual({ status: "late_objection", replayed: false });

      const final = await admin.query<{
        workflow_state: string;
        recognized_events: string;
        settlement_batches: string;
        outbox_events: string;
        debit_total: string;
        credit_total: string;
        complaint_cases: string;
      }>(
        `SELECT workflow.state AS workflow_state,
                (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events event
                  WHERE event.tenant_id = workflow.tenant_id AND event.order_id = workflow.order_id
                    AND event.event_type = 'platform_share_recognized') AS recognized_events,
                (SELECT count(*)::text FROM public.rinovyx_financial_journal_batches batch
                  WHERE batch.tenant_id = workflow.tenant_id AND batch.order_id = workflow.order_id
                    AND batch.source_operation = 'commission_settlement') AS settlement_batches,
                (SELECT count(*)::text FROM public.rinovyx_financial_outbox outbox
                  WHERE outbox.tenant_id = workflow.tenant_id AND outbox.order_id = workflow.order_id
                    AND outbox.event_type = 'commission_settled') AS outbox_events,
                (SELECT COALESCE(sum(line.amount_minor_units) FILTER (WHERE line.side = 'debit'), 0)::text
                   FROM public.rinovyx_financial_journal_lines line
                   JOIN public.rinovyx_financial_journal_batches batch
                     ON batch.tenant_id = line.tenant_id AND batch.batch_id = line.batch_id
                  WHERE batch.tenant_id = workflow.tenant_id AND batch.order_id = workflow.order_id
                    AND batch.source_operation = 'commission_settlement') AS debit_total,
                (SELECT COALESCE(sum(line.amount_minor_units) FILTER (WHERE line.side = 'credit'), 0)::text
                   FROM public.rinovyx_financial_journal_lines line
                   JOIN public.rinovyx_financial_journal_batches batch
                     ON batch.tenant_id = line.tenant_id AND batch.batch_id = line.batch_id
                  WHERE batch.tenant_id = workflow.tenant_id AND batch.order_id = workflow.order_id
                    AND batch.source_operation = 'commission_settlement') AS credit_total,
                (SELECT count(*)::text FROM public.rinovyx_public_order_cases buyer_case
                  WHERE buyer_case.tenant_id = workflow.tenant_id AND buyer_case.order_id = workflow.order_id
                    AND buyer_case.case_type = 'complaint' AND buyer_case.reason_code = 'delivery_issue') AS complaint_cases
           FROM public.rinovyx_delivery_confirmation_workflows workflow
          WHERE workflow.tenant_id = $1 AND workflow.order_id = $2::uuid`,
        [tenantId, orderId]
      );
      expect(final.rows[0]).toEqual({
        workflow_state: "late_objection",
        recognized_events: "1",
        settlement_batches: "1",
        outbox_events: "1",
        debit_total: String(depositMinorUnits),
        credit_total: String(depositMinorUnits),
        complaint_cases: "1"
      });
    } finally {
      if (workerTransactionOpen) await worker.query("ROLLBACK");
      if (buyerResponse) await Promise.allSettled([buyerResponse]);
      worker.release();
      observer.release();
    }
  }, 30_000);

  it("lets a buyer-first objection win operationally without reversing already-recognized platform revenue", async () => {
    const { tenantId, orderId, tokenHash } = await createEligibleFinancialOrder(3);
    const buyer = await admin.connect();
    const worker = await admin.connect();
    let buyerTransactionOpen = false;
    try {
      await buyer.query("BEGIN");
      buyerTransactionOpen = true;
      const response = await buyer.query<{ status: string; replayed: boolean }>(
        `SELECT result->>'status' AS status, (result->>'replayed')::boolean AS replayed
           FROM (SELECT public.rinovyx_submit_buyer_delivery_response(
             $1::bytea, 'object_delivery', $2
           ) AS result) response`,
        [tokenHash, `financial-buyer-first:${randomUUID()}`]
      );
      expect(response.rows[0]).toEqual({ status: "late_objection", replayed: false });
      await buyer.query("COMMIT");
      buyerTransactionOpen = false;

      await worker.query("BEGIN");
      const processed = await worker.query<{ processed: number }>(
        "SELECT public.rinovyx_auto_confirm_expired_delivery_windows(100) AS processed"
      );
      expect(processed.rows[0]?.processed).toBeGreaterThanOrEqual(0);
      await worker.query("COMMIT");

      const final = await admin.query<{
        workflow_state: string;
        recognized_events: string;
        settlement_batches: string;
        outbox_events: string;
        complaint_cases: string;
      }>(
        `SELECT workflow.state AS workflow_state,
                (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events event
                  WHERE event.tenant_id = workflow.tenant_id AND event.order_id = workflow.order_id
                    AND event.event_type = 'platform_share_recognized') AS recognized_events,
                (SELECT count(*)::text FROM public.rinovyx_financial_journal_batches batch
                  WHERE batch.tenant_id = workflow.tenant_id AND batch.order_id = workflow.order_id
                    AND batch.source_operation = 'commission_settlement') AS settlement_batches,
                (SELECT count(*)::text FROM public.rinovyx_financial_outbox outbox
                  WHERE outbox.tenant_id = workflow.tenant_id AND outbox.order_id = workflow.order_id
                    AND outbox.event_type = 'commission_settled') AS outbox_events,
                (SELECT count(*)::text FROM public.rinovyx_public_order_cases buyer_case
                  WHERE buyer_case.tenant_id = workflow.tenant_id AND buyer_case.order_id = workflow.order_id
                    AND buyer_case.case_type = 'complaint' AND buyer_case.reason_code = 'delivery_issue') AS complaint_cases
           FROM public.rinovyx_delivery_confirmation_workflows workflow
          WHERE workflow.tenant_id = $1 AND workflow.order_id = $2::uuid`,
        [tenantId, orderId]
      );
      expect(final.rows[0]).toEqual({
        workflow_state: "late_objection",
        recognized_events: "1",
        settlement_batches: "1",
        outbox_events: "1",
        complaint_cases: "1"
      });
    } finally {
      if (buyerTransactionOpen) await buyer.query("ROLLBACK");
      await worker.query("ROLLBACK").catch(() => undefined);
      buyer.release();
      worker.release();
    }
  }, 30_000);

  it("posts a linked commission reversal and balanced refund journals after a full post-settlement refund", async () => {
    const { tenantId, orderId } = await createEligibleFinancialOrder(3);
    await admin.query("SELECT public.rinovyx_auto_confirm_expired_delivery_windows(100)");

    const settlement = await admin.query<{ batch_id: string }>(
      `SELECT batch_id::text
         FROM public.rinovyx_financial_journal_batches
        WHERE tenant_id = $1 AND order_id = $2::uuid
          AND source_operation = 'commission_settlement'`,
      [tenantId, orderId]
    );
    expect(settlement.rows).toHaveLength(1);

    const refundReference = `simulated-full-refund:${randomUUID()}`;
    const initiate = await admin.connect();
    try {
      await initiate.query("BEGIN");
      await initiate.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      await initiate.query(
        `INSERT INTO public.rinovyx_deposit_ledger_events
           (event_id, tenant_id, order_id, event_type, idempotency_key,
            amount_minor_units, refund_reference, actor_type, occurred_at)
         VALUES ($1::uuid, $2, $3::uuid, 'refund_initiated', $4,
                 $5, $6, 'admin', clock_timestamp())`,
        [randomUUID(), tenantId, orderId, `refund-init:${orderId}`, depositMinorUnits, refundReference]
      );
      await initiate.query("COMMIT");
    } catch (error) {
      await initiate.query("ROLLBACK");
      throw error;
    } finally {
      initiate.release();
    }

    const reversal = await admin.query<{
      batch_id: string;
      reversal_of_batch_id: string;
      debit_total: string;
      credit_total: string;
    }>(
      `SELECT batch.batch_id::text,
              batch.reversal_of_batch_id::text,
              COALESCE(sum(line.amount_minor_units) FILTER (WHERE line.side = 'debit'), 0)::text AS debit_total,
              COALESCE(sum(line.amount_minor_units) FILTER (WHERE line.side = 'credit'), 0)::text AS credit_total
         FROM public.rinovyx_financial_journal_batches batch
         JOIN public.rinovyx_financial_journal_lines line
           ON line.tenant_id = batch.tenant_id AND line.batch_id = batch.batch_id
        WHERE batch.tenant_id = $1 AND batch.order_id = $2::uuid
          AND batch.source_operation = 'commission_reversal'
        GROUP BY batch.batch_id, batch.reversal_of_batch_id`,
      [tenantId, orderId]
    );
    expect(reversal.rows).toEqual([{
      batch_id: expect.stringMatching(/^[0-9a-f-]{36}$/i),
      reversal_of_batch_id: settlement.rows[0]!.batch_id,
      debit_total: String(depositMinorUnits),
      credit_total: String(depositMinorUnits)
    }]);

    const complete = await admin.connect();
    try {
      await complete.query("BEGIN");
      await complete.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      // Test-only synthetic evidence satisfies the new refund-completion guard;
      // this fixture does not represent a real bank transfer or operator workflow.
      const reviewer = await complete.query<{ user_id: string }>(
        "SELECT user_id::text FROM public.tenant_memberships WHERE tenant_id=$1 AND role='owner' ORDER BY user_id LIMIT 1",
        [tenantId]
      );
      expect(reviewer.rows).toHaveLength(1);
      const evidenceReviewId = randomUUID();
      const evidenceDigest = "a".repeat(64);
      await complete.query(
        `INSERT INTO public.rinovyx_refund_bank_evidence_reviews
           (evidence_review_id,tenant_id,order_id,refund_reference,object_key,content_type,
            size_bytes,sha256,bank_transaction_id,bank_settled_at,beneficiary_account_ref,
            transfer_reference,amount_minor_units,currency_code,reviewer_user_id,review_reason,idempotency_key)
         VALUES ($1::uuid,$2,$3::uuid,$4,$5,'application/pdf',64,$6,$7,clock_timestamp(),
                 'masked:xxxx1234',$8,$9,'USD',$10::uuid,
                 'Synthetic test fixture for bank evidence gate',$11)`,
        [evidenceReviewId,tenantId,orderId,refundReference,
         `refund-evidence/${evidenceReviewId}/${evidenceDigest}`,evidenceDigest,
         `test-bank-txn-${randomUUID()}`,`test-transfer-${randomUUID()}`,
         depositMinorUnits,reviewer.rows[0]!.user_id,`refund-evidence-test-${randomUUID()}`]
      );
      await complete.query(
        `INSERT INTO public.rinovyx_deposit_ledger_events
           (event_id, tenant_id, order_id, event_type, idempotency_key,
            amount_minor_units, refund_reference, actor_type, occurred_at)
         VALUES ($1::uuid, $2, $3::uuid, 'refund_completed', $4,
                 $5, $6, 'admin', clock_timestamp())`,
        [randomUUID(), tenantId, orderId, `refund-complete:${orderId}`, depositMinorUnits, refundReference]
      );
      await complete.query("COMMIT");
    } catch (error) {
      await complete.query("ROLLBACK");
      throw error;
    } finally {
      complete.release();
    }

    const batches = await admin.query<{ source_operation: string; debit_total: string; credit_total: string }>(
      `SELECT batch.source_operation,
              COALESCE(sum(line.amount_minor_units) FILTER (WHERE line.side = 'debit'), 0)::text AS debit_total,
              COALESCE(sum(line.amount_minor_units) FILTER (WHERE line.side = 'credit'), 0)::text AS credit_total
         FROM public.rinovyx_financial_journal_batches batch
         JOIN public.rinovyx_financial_journal_lines line
           ON line.tenant_id = batch.tenant_id AND line.batch_id = batch.batch_id
        WHERE batch.tenant_id = $1 AND batch.order_id = $2::uuid
        GROUP BY batch.source_operation
        ORDER BY batch.source_operation`,
      [tenantId, orderId]
    );
    expect(batches.rows).toEqual([
      { source_operation: "commission_reversal", debit_total: String(depositMinorUnits), credit_total: String(depositMinorUnits) },
      { source_operation: "commission_settlement", debit_total: String(depositMinorUnits), credit_total: String(depositMinorUnits) },
      { source_operation: "deposit_received", debit_total: String(depositMinorUnits), credit_total: String(depositMinorUnits) },
      { source_operation: "refund_completed", debit_total: String(depositMinorUnits), credit_total: String(depositMinorUnits) }
    ]);
  }, 30_000);

  it("rejects a partial refund after commission settlement without creating a reversal journal", async () => {
    const { tenantId, orderId } = await createEligibleFinancialOrder(3);
    await admin.query("SELECT public.rinovyx_auto_confirm_expired_delivery_windows(100)");

    const refund = await admin.connect();
    try {
      await refund.query("BEGIN");
      await refund.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      await expect(refund.query(
        `INSERT INTO public.rinovyx_deposit_ledger_events
           (event_id, tenant_id, order_id, event_type, idempotency_key,
            amount_minor_units, refund_reference, actor_type, occurred_at)
         VALUES ($1::uuid, $2, $3::uuid, 'refund_initiated', $4,
                 $5, $6, 'admin', clock_timestamp())`,
        [randomUUID(), tenantId, orderId, `refund-partial:${orderId}`, depositMinorUnits - 1,
         `simulated-partial-refund:${randomUUID()}`]
      )).rejects.toThrow(/full deposit|full-deposit/i);
      await refund.query("ROLLBACK");
    } finally {
      refund.release();
    }

    const state = await admin.query<{ reversals: string; refunds: string }>(
      `SELECT
         (SELECT count(*)::text FROM public.rinovyx_financial_journal_batches
           WHERE tenant_id = $1 AND order_id = $2::uuid
             AND source_operation = 'commission_reversal') AS reversals,
         (SELECT count(*)::text FROM public.rinovyx_deposit_ledger_events
           WHERE tenant_id = $1 AND order_id = $2::uuid
             AND event_type = 'refund_initiated') AS refunds`,
      [tenantId, orderId]
    );
    expect(state.rows[0]).toEqual({ reversals: "0", refunds: "0" });
  }, 30_000);

  it("creates storefront orders with unknown provenance when attribution proof is missing or expired, without disclosing buyer contact", async () => {
    for (const proofState of ["missing", "expired"] as const) {
      const { tenantId, orderId } = await createEligibleFinancialOrder(3, false, true, proofState);
      const persisted = await admin.query<{
        customer_class: string;
        customer_evidence_id: string | null;
        order_class: string;
        order_evidence_id: string | null;
        buyer_contact_shared_at: Date | null;
      }>(
        `SELECT customer.acquisition_class AS customer_class,
                customer.acquisition_evidence_id::text AS customer_evidence_id,
                orders.acquisition_class_snapshot AS order_class,
                orders.acquisition_evidence_id_snapshot::text AS order_evidence_id,
                orders.buyer_contact_shared_at
           FROM public.orders
           JOIN public.customers customer
             ON customer.tenant_id = orders.tenant_id
            AND customer.customer_id = orders.customer_id
          WHERE orders.tenant_id = $1 AND orders.order_id = $2::uuid`,
        [tenantId, orderId]
      );
      expect(persisted.rows[0]).toEqual({
        customer_class: "unknown",
        customer_evidence_id: null,
        order_class: "unknown",
        order_evidence_id: null,
        buyer_contact_shared_at: null
      });
    }
  }, 30_000);

  it("records a replayed seller-social proof as unknown provenance on a subsequent order", async () => {
    const first = await createEligibleFinancialOrder(3, false, true);
    const encryptedValue = () =>
      `v1.${"A".repeat(16)}.${"B".repeat(22)}.${randomBytes(16).toString("base64url")}`;
    const replayed = await appPool.query<{ result: { orderId: string } }>(
      `SELECT public.rinovyx_submit_encrypted_deposit_order_intent(
         $1::text, $2::text, $3::text, $4::text, $5::text, $6::text, $7::text,
         $8::jsonb, $9::text, $10::text, $11::text, $12::boolean, $13::text
       ) AS result`,
      [
        first.storeSlug, encryptedValue(), encryptedValue(), encryptedValue(), null,
        encryptedValue(), encryptedValue(),
        JSON.stringify([{ productId: first.productId, quantity: 1 }]),
        `replayed-order-intent:${randomUUID()}`,
        randomBytes(32).toString("hex"), "storefront-deposit-v1", true,
        first.attributionProofDigest
      ]
    );
    const replayedOrderId = replayed.rows[0]?.result?.orderId;
    expect(replayedOrderId).toBeTruthy();

    const persisted = await admin.query<{
      customer_class: string;
      customer_evidence_id: string | null;
      order_class: string;
      order_evidence_id: string | null;
      buyer_contact_shared_at: Date | null;
    }>(
      `SELECT customer.acquisition_class AS customer_class,
              customer.acquisition_evidence_id::text AS customer_evidence_id,
              orders.acquisition_class_snapshot AS order_class,
              orders.acquisition_evidence_id_snapshot::text AS order_evidence_id,
              orders.buyer_contact_shared_at
         FROM public.orders
         JOIN public.customers customer
           ON customer.tenant_id = orders.tenant_id
          AND customer.customer_id = orders.customer_id
        WHERE orders.tenant_id = $1 AND orders.order_id = $2::uuid`,
      [first.tenantId, replayedOrderId]
    );
    expect(persisted.rows[0]).toEqual({
      customer_class: "unknown",
      customer_evidence_id: null,
      order_class: "unknown",
      order_evidence_id: null,
      buyer_contact_shared_at: null
    });
  }, 30_000);



  it("honors 29-day seller-social continuity and rejects touches at or beyond the 30-day expiry", async () => {
    const fixture = await createEligibleFinancialOrder(3, false, true, "missing", false);
    const digests = {
      inside: randomBytes(32).toString("hex"),
      boundary: randomBytes(32).toString("hex"),
      outside: randomBytes(32).toString("hex")
    };

    await admin.query(
      `WITH touch_times AS (
         SELECT clock_timestamp() - interval '29 days' AS inside_at,
                clock_timestamp() - interval '30 days' AS boundary_at,
                clock_timestamp() - interval '31 days' AS outside_at
       )
       INSERT INTO public.rinovyx_storefront_attribution_touches
         (tenant_id, link_id, visitor_digest_hex, channel, issued_at, expires_at)
       SELECT $1, $2::uuid, $3, 'seller_social', inside_at, inside_at + interval '30 days' FROM touch_times
       UNION ALL
       SELECT $1, $2::uuid, $4, 'seller_social', boundary_at, boundary_at + interval '30 days' FROM touch_times
       UNION ALL
       SELECT $1, $2::uuid, $5, 'seller_social', outside_at, outside_at + interval '30 days' FROM touch_times`,
      [fixture.tenantId, fixture.linkId, digests.inside, digests.boundary, digests.outside]
    );

    const encryptedValue = () =>
      `v1.${"A".repeat(16)}.${"B".repeat(22)}.${randomBytes(16).toString("base64url")}`;
    async function submitWithVisitorDigest(visitorDigest: string) {
      const result = await appPool.query<{ result: { orderId: string } }>(
        `SELECT public.rinovyx_submit_storefront_order_intent_with_attribution(
           $1::text, $2::text, $3::text, $4::text, $5::text, $6::text, $7::text,
           $8::jsonb, $9::text, $10::text, $11::text, $12::boolean, $13::text, $14::text
         ) AS result`,
        [
          fixture.storeSlug, encryptedValue(), encryptedValue(), encryptedValue(), null,
          encryptedValue(), encryptedValue(),
          JSON.stringify([{ productId: fixture.productId, quantity: 1 }]),
          `attribution-window-order:${randomUUID()}`,
          randomBytes(32).toString("hex"), "storefront-deposit-v1", true, "", visitorDigest
        ]
      );
      return result.rows[0]?.result?.orderId;
    }

    const orderIds = {
      inside: await submitWithVisitorDigest(digests.inside),
      boundary: await submitWithVisitorDigest(digests.boundary),
      outside: await submitWithVisitorDigest(digests.outside)
    };
    expect(orderIds.inside).toBeTruthy();
    expect(orderIds.boundary).toBeTruthy();
    expect(orderIds.outside).toBeTruthy();

    const persisted = await admin.query<{
      order_id: string;
      acquisition_class: string;
      evidence_id: string | null;
    }>(
      `SELECT orders.order_id::text AS order_id,
              orders.acquisition_class_snapshot AS acquisition_class,
              orders.acquisition_evidence_id_snapshot::text AS evidence_id
         FROM public.orders
        WHERE orders.tenant_id = $1
          AND orders.order_id = ANY($2::uuid[])
        ORDER BY orders.order_id`,
      [fixture.tenantId, [orderIds.inside, orderIds.boundary, orderIds.outside]]
    );
    const byId = new Map(persisted.rows.map(row => [row.order_id, row]));
    expect(byId.get(orderIds.inside!)?.acquisition_class).toBe("seller_owned_channel");
    expect(byId.get(orderIds.inside!)?.evidence_id).toBe(fixture.linkId);
    expect(byId.get(orderIds.boundary!)?.acquisition_class).toBe("unknown");
    expect(byId.get(orderIds.boundary!)?.evidence_id).toBeNull();
    expect(byId.get(orderIds.outside!)?.acquisition_class).toBe("unknown");
    expect(byId.get(orderIds.outside!)?.evidence_id).toBeNull();
  }, 30_000);

  it("revokes application execution of retired platform delivery-deadline extensions and breach scans", async () => {
    const privileges = await appPool.query<{
      request_extension: boolean;
      accept_extension: boolean;
      overdue_scan: boolean;
    }>(
      `SELECT
         has_function_privilege(
           current_user,
           'public.rinovyx_request_seller_delivery_deadline_extension(uuid, integer, text, text)',
           'EXECUTE'
         ) AS request_extension,
         has_function_privilege(
           current_user,
           'public.rinovyx_accept_seller_delivery_deadline_extension(bytea, uuid, text)',
           'EXECUTE'
         ) AS accept_extension,
         has_function_privilege(
           current_user,
           'public.rinovyx_record_overdue_seller_deliveries(integer)',
           'EXECUTE'
         ) AS overdue_scan`
    );

    expect(privileges.rows[0]).toEqual({
      request_extension: false,
      accept_extension: false,
      overdue_scan: false
    });

    await expect(
      appPool.query(
        "SELECT public.rinovyx_request_seller_delivery_deadline_extension($1::uuid, 12, $2::text, $3::text)",
        [randomUUID(), "A documented delivery delay requires additional preparation.", `retired-extension-test:${randomUUID()}`]
      )
    ).rejects.toMatchObject({ code: "42501" });
  });



  it("keeps the deferred two-hour automatic delivery worker unavailable to the application runtime", async () => {
    const privileges = await appPool.query<{ can_execute: boolean }>(
      `SELECT has_function_privilege(
         current_user,
         'public.rinovyx_auto_confirm_expired_delivery_windows(integer)',
         'EXECUTE'
       ) AS can_execute`
    );

    expect(privileges.rows[0]?.can_execute).toBe(false);

    await expect(
      appPool.query("SELECT public.rinovyx_auto_confirm_expired_delivery_windows(100)")
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("releases storefront buyer contact after verified deposit while seller acceptance is pending and legacy contact timestamp is null", async () => {
    const unpaid = await createEligibleFinancialOrder(0, false, true, "valid", false, "IRR");
    const verified = await createEligibleFinancialOrder(0, false, false, "valid", false, "IRR");

    async function readDisclosure(tenantId: string, orderId: string) {
      const client = await admin.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
        const metadata = await client.query<{
          status: string;
          buyer_terms_version: string;
          terms_accepted: boolean;
          legacy_contact_timestamp_is_null: boolean;
          shipping_consent_recorded: boolean;
          seller_acceptances: string;
        }>(
          `SELECT orders.status,
                  orders.buyer_terms_version,
                  orders.buyer_terms_accepted_at IS NOT NULL AS terms_accepted,
                  orders.buyer_contact_shared_at IS NULL AS legacy_contact_timestamp_is_null,
                  orders.buyer_shipping_details_shared_at IS NOT NULL AS shipping_consent_recorded,
                  (SELECT count(*)::text
                     FROM public.rinovyx_deposit_ledger_events event
                    WHERE event.tenant_id = orders.tenant_id
                      AND event.order_id = orders.order_id
                      AND event.event_type = 'seller_accepted') AS seller_acceptances
             FROM public.orders orders
            WHERE orders.tenant_id = $1 AND orders.order_id = $2::uuid`,
          [tenantId, orderId]
        );
        const disclosure = await client.query<{ contact: Record<string, string> | null; shipping: Record<string, string> | null }>(
          `SELECT public.rinovyx_get_storefront_buyer_contact_ciphertext($1, $2::uuid) AS contact,
                  public.rinovyx_get_storefront_buyer_shipping_details_ciphertext($1, $2::uuid) AS shipping`,
          [tenantId, orderId]
        );
        await client.query("COMMIT");
        return { metadata: metadata.rows[0], disclosure: disclosure.rows[0] };
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }

    const before = await readDisclosure(unpaid.tenantId, unpaid.orderId);
    expect(before.disclosure?.contact).toBeNull();
    expect(before.disclosure?.shipping).toBeNull();

    const after = await readDisclosure(verified.tenantId, verified.orderId);
    expect(after.metadata).toMatchObject({
      buyer_terms_version: "storefront-deposit-v1",
      terms_accepted: true,
      legacy_contact_timestamp_is_null: true,
      shipping_consent_recorded: true,
      seller_acceptances: "0"
    });
    expect(["draft", "confirmed", "fulfilled"]).toContain(after.metadata?.status);
    expect(after.disclosure?.contact?.name).toEqual(expect.any(String));
    expect(after.disclosure?.contact?.phone).toEqual(expect.any(String));
    expect(after.disclosure?.contact?.name.length).toBeGreaterThan(0);
    expect(after.disclosure?.contact?.phone.length).toBeGreaterThan(0);
    expect(after.disclosure?.shipping?.address).toEqual(expect.any(String));
  }, 30_000);


});
