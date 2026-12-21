import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createTestPrincipal } from "../security/test-principal.js";
import {
  createPostgresSubscriptionPaymentUnitOfWork
} from "../../src/subscriptions/postgres-subscription-payment-unit-of-work.js";
import {
  processSubscriptionPayment
} from "../../src/subscriptions/subscription-payment-processor.js";
import type {
  SqlQueryResult, TenantSqlClient, TenantSqlPool
} from "../../src/persistence/tenant-transaction.js";

const principal = await createTestPrincipal({
  issuer: "https://identity.infinyx.test",
  audience: "infinyx-api",
  subject: "subscription-payment-user",
  userId: "10000000-0000-4000-8000-000000000001",
  tenantId: "tenant-a"
});
const event = {
  tenantId: "tenant-a",
  providerNamespace: "provider-x",
  providerAccountRef: "merchant-a",
  providerEventId: "event-001",
  invoiceId: "invoice-001",
  eventType: "payment_succeeded" as const,
  authenticity: "verified" as const,
  amountMinorUnits: "125000",
  currencyCode: "IRR",
  currencyMinorUnitExponent: 0,
  providerOccurredAt: "2026-12-10T09:00:00.000Z",
  verifiedAt: "2026-12-10T09:00:02.000Z"
};
const invoice = {
  tenant_id: "tenant-a",
  invoice_id: "invoice-001",
  subscription_id: "subscription-001",
  status: "issued" as const,
  total_minor_units: "125000",
  currency_code: "IRR",
  currency_minor_unit_exponent: 0,
  period_start: "2026-12-10T09:00:00.000Z",
  period_end: "2027-01-10T09:00:00.000Z"
};
const subscription = {
  subscription_id: "subscription-001",
  store_id: "tenant-a",
  plan_version_id: "plan-v1",
  price_version_id: "price-v1",
  status: "pending_payment",
  current_period_start: null,
  current_period_end: null,
  cancel_at_period_end: false,
  version: 0,
  updated_at: "2026-12-10T08:00:00.000Z"
};
const input = {
  authenticatedTenantId: "tenant-a",
  paymentEventId: "11111111-1111-4111-8111-111111111111",
  auditEventId: "22222222-2222-4222-8222-222222222222",
  correlationId: "payment-correlation-001",
  actor: { actorId: "system-billing", actorType: "system" as const },
  event
};
function stableEventFingerprint(value: typeof event): string {
  const canonical = JSON.stringify({
    tenantId: value.tenantId,
    providerNamespace: value.providerNamespace,
    providerAccountRef: value.providerAccountRef,
    providerEventId: value.providerEventId,
    invoiceId: value.invoiceId,
    eventType: value.eventType,
    authenticity: value.authenticity,
    amountMinorUnits: value.amountMinorUnits,
    currencyCode: value.currencyCode,
    currencyMinorUnitExponent: value.currencyMinorUnitExponent,
    providerOccurredAt: value.providerOccurredAt
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

function fakePool(options: {
  failAudit?: boolean;
  duplicate?: boolean;
  identicalDuplicate?: boolean;
  duplicateTenantId?: string;
  duplicateFingerprint?: string;
} = {}) {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  let released = 0;
  let claimedFingerprint = "";
  const client: TenantSqlClient = {
    async query<Row>(sql: string, values?: readonly unknown[]): Promise<SqlQueryResult<Row>> {
      calls.push({ sql, values });
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return { rows: [{
          membership_id: "00000000-0000-4000-8000-000000000010",
          role: "owner", generation: 1, version: "1"
        } as Row], rowCount: 1 };
      }
      if (sql.startsWith("INSERT INTO rinovyx_subscription_payment_events")) {
        claimedFingerprint = String(values?.[8] ?? "");
        if (options.duplicate) return { rows: [], rowCount: 0 };
        return { rows: [{
          payment_event_id: input.paymentEventId,
          tenant_id: "tenant-a",
          payload_fingerprint: "a".repeat(64),
          verification_state: "received"
        } as Row], rowCount: 1 };
      }
      if (sql.includes("SELECT payment_event_id, tenant_id, payload_fingerprint")) {
        return { rows: [{
          payment_event_id: input.paymentEventId,
          tenant_id: options.duplicateTenantId ?? "tenant-a",
          payload_fingerprint: options.duplicateFingerprint ??
            (options.identicalDuplicate ? claimedFingerprint : "a".repeat(64)),
          verification_state: "verified"
        } as Row], rowCount: 1 };
      }
      if (sql.includes("FROM rinovyx_subscription_invoices")) {
        return { rows: [invoice as Row], rowCount: 1 };
      }
      if (sql.startsWith("UPDATE rinovyx_subscription_invoices")) {
        return { rows: [{ invoice_id: "invoice-001" } as Row], rowCount: 1 };
      }
      if (sql.startsWith("UPDATE rinovyx_subscription_payment_events")) {
        return { rows: [{ payment_event_id: input.paymentEventId } as Row], rowCount: 1 };
      }
      if (sql.includes("FROM rinovyx_subscriptions")) {
        return { rows: [subscription as Row], rowCount: 1 };
      }
      if (sql.startsWith("UPDATE rinovyx_subscriptions")) {
        return { rows: [{
          ...subscription,
          status: "active",
          current_period_start: invoice.period_start,
          current_period_end: invoice.period_end,
          version: 1,
          updated_at: event.verifiedAt
        } as Row], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO rinovyx_subscription_audit_events") && options.failAudit) {
        throw new Error("simulated audit insert failure");
      }
      return { rows: [], rowCount: 1 };
    },
    release() { released += 1; }
  };
  const pool: TenantSqlPool = { async connect() { return client; } };
  return { pool, calls, get released() { return released; } };
}

describe("PostgreSQL subscription payment unit of work", () => {
  it("claims, reconciles, pays invoice, activates subscription and appends audit in one transaction", async () => {
    const db = fakePool();
    const unit = createPostgresSubscriptionPaymentUnitOfWork({
      pool: db.pool, principal, tenantId: "tenant-a"
    });
    const result = await processSubscriptionPayment(unit, input);

    expect(result.status).toBe("activated_or_renewed");
    expect(db.calls[0]?.sql).toBe("BEGIN");
    expect(db.calls.some(call => call.sql.replace(/\s+/gu, " ").includes("ON CONFLICT (provider_namespace, provider_account_ref, provider_event_id) DO NOTHING"))).toBe(true);
    const claim = db.calls.find(call => call.sql.startsWith("INSERT INTO rinovyx_subscription_payment_events"));
    expect(String(claim?.values?.[6])).toMatch(/^[0-9a-f]{64}$/u); // provider identity idempotency key
    expect(String(claim?.values?.[8])).toMatch(/^[0-9a-f]{64}$/u); // immutable payload fingerprint
    expect(db.calls.some(call => call.sql.startsWith("UPDATE rinovyx_subscription_invoices") && call.sql.includes("paid_at = $5"))).toBe(true);
    expect(db.calls.some(call => call.sql.startsWith("UPDATE rinovyx_subscriptions") && call.sql.includes("version = $3"))).toBe(true);
    expect(db.calls.some(call => call.sql.includes("INSERT INTO rinovyx_subscription_audit_events"))).toBe(true);
    expect(db.calls.at(-1)?.sql).toBe("COMMIT");
    expect(db.released).toBe(1);
  });

  it("rolls back invoice and subscription work if audit append fails", async () => {
    const db = fakePool({ failAudit: true });
    const unit = createPostgresSubscriptionPaymentUnitOfWork({
      pool: db.pool, principal, tenantId: "tenant-a"
    });
    await expect(processSubscriptionPayment(unit, input)).rejects.toThrow();
    expect(db.calls.some(call => call.sql === "COMMIT")).toBe(false);
    expect(db.calls.at(-1)?.sql).toBe("ROLLBACK");
    expect(db.released).toBe(1);
  });

  it("returns duplicate for the same provider identity and identical immutable payload", async () => {
    const db = fakePool({ duplicate: true, identicalDuplicate: true });
    const unit = createPostgresSubscriptionPaymentUnitOfWork({
      pool: db.pool, principal, tenantId: "tenant-a"
    });
    const result = await processSubscriptionPayment(unit, input);
    expect(result).toEqual({ status: "duplicate_event", existingState: "verified" });
    expect(db.calls.some(call => call.sql.includes("FROM rinovyx_subscription_invoices"))).toBe(false);
    expect(db.calls.at(-1)?.sql).toBe("COMMIT");
  });

  it("treats a redelivered provider event as identical when only local verifiedAt changes", async () => {
    const db = fakePool({
      duplicate: true,
      duplicateFingerprint: stableEventFingerprint(event)
    });
    const unit = createPostgresSubscriptionPaymentUnitOfWork({
      pool: db.pool, principal, tenantId: "tenant-a"
    });
    const result = await processSubscriptionPayment(unit, {
      ...input,
      event: { ...event, verifiedAt: "2026-12-10T09:00:03.000Z" }
    });
    expect(result).toEqual({ status: "duplicate_event", existingState: "verified" });
    expect(db.calls.some(call => call.sql.includes("FROM rinovyx_subscription_invoices"))).toBe(false);
  });

  it("does not disclose or process a provider identity owned by another tenant", async () => {
    const db = fakePool({ duplicate: true, duplicateTenantId: "tenant-b" });
    const unit = createPostgresSubscriptionPaymentUnitOfWork({
      pool: db.pool, principal, tenantId: "tenant-a"
    });
    const result = await processSubscriptionPayment(unit, input);
    expect(result.status).toBe("provider_event_identity_conflict");
    expect(db.calls.some(call => call.sql.includes("FROM rinovyx_subscription_invoices"))).toBe(false);
  });

  it("fails closed when a provider identity is reused with a different payload", async () => {
    const db = fakePool({ duplicate: true });
    const unit = createPostgresSubscriptionPaymentUnitOfWork({
      pool: db.pool, principal, tenantId: "tenant-a"
    });
    const result = await processSubscriptionPayment(unit, input);
    expect(result.status).toBe("provider_event_identity_conflict");
    expect(db.calls.some(call => call.sql.includes("FROM rinovyx_subscription_invoices"))).toBe(false);
    expect(db.calls.at(-1)?.sql).toBe("COMMIT");
  });

  it("rejects a different tenant before acquiring a database connection", async () => {
    const db = fakePool();
    const unit = createPostgresSubscriptionPaymentUnitOfWork({
      pool: db.pool, principal, tenantId: "tenant-a"
    });
    await expect(unit.transaction("tenant-b", async () => "unreachable"))
      .rejects.toThrow("Payment unit of work tenant mismatch");
    expect(db.calls).toHaveLength(0);
    expect(db.released).toBe(0);
  });
});
