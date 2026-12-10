/**
 * Dormant PostgreSQL adapter for atomic subscription payment processing.
 *
 * Requires the proposed subscription schema, including the payment-event
 * payload fingerprint column. This adapter is not wired to an API or provider.
 * It uses the existing authenticated tenant transaction boundary.
 */
import { createHash } from "node:crypto";
import type { AuthenticatedPrincipal } from "../core/authenticated-principal.js";
import {
  getTenantTransactionContext,
  withTenantTransaction,
  type TenantSqlPool,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";
import type { SubscriptionRecord, SubscriptionStatus } from "./subscription-lifecycle.js";
import type { SubscriptionAuditEvent } from "./subscription-repository.js";
import type {
  IssuedSubscriptionInvoiceSnapshot,
  TrustedSubscriptionPaymentEvent
} from "./subscription-payment-reconciliation.js";
import type {
  PaymentEventClaim,
  PersistedPaymentEventState,
  SubscriptionPaymentTransaction,
  SubscriptionPaymentUnitOfWork
} from "./subscription-payment-processor.js";
import { SubscriptionRepositoryBoundaryError } from "./subscription-repository.js";

interface PaymentEventRow {
  readonly payment_event_id: string;
  readonly tenant_id: string;
  readonly payload_fingerprint: string;
  readonly verification_state: PersistedPaymentEventState;
}
interface InvoiceRow {
  readonly tenant_id: string;
  readonly invoice_id: string;
  readonly subscription_id: string;
  readonly status: IssuedSubscriptionInvoiceSnapshot["status"];
  readonly total_minor_units: string;
  readonly currency_code: string;
  readonly currency_minor_unit_exponent: number;
  readonly period_start: Date | string;
  readonly period_end: Date | string;
}
interface SubscriptionRow {
  readonly subscription_id: string;
  readonly store_id: string;
  readonly plan_version_id: string;
  readonly price_version_id: string;
  readonly status: string;
  readonly current_period_start: Date | string | null;
  readonly current_period_end: Date | string | null;
  readonly cancel_at_period_end: boolean;
  readonly version: number;
  readonly updated_at: Date | string;
}
const STATUSES = new Set<SubscriptionStatus>([
  "pending_payment", "active", "past_due", "cancel_scheduled",
  "cancelled", "expired", "suspended"
]);
function iso(value: Date | string | null): string | null {
  if (value === null) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(parsed.getTime())) {
    throw new SubscriptionRepositoryBoundaryError("Invalid persisted payment subscription timestamp");
  }
  return parsed.toISOString();
}
function mapSubscription(row: SubscriptionRow): SubscriptionRecord {
  const updatedAt = iso(row.updated_at);
  if (!STATUSES.has(row.status as SubscriptionStatus) ||
      !Number.isSafeInteger(row.version) || row.version < 0 ||
      typeof row.cancel_at_period_end !== "boolean" || updatedAt === null) {
    throw new SubscriptionRepositoryBoundaryError("Invalid persisted payment subscription");
  }
  return Object.freeze({
    subscriptionId: row.subscription_id,
    storeId: row.store_id,
    planVersionId: row.plan_version_id,
    priceVersionId: row.price_version_id,
    status: row.status as SubscriptionStatus,
    currentPeriodStart: iso(row.current_period_start),
    currentPeriodEnd: iso(row.current_period_end),
    cancelAtPeriodEnd: row.cancel_at_period_end,
    version: row.version,
    updatedAt
  });
}
function fingerprint(event: TrustedSubscriptionPaymentEvent): string {
  const canonical = JSON.stringify({
    tenantId: event.tenantId,
    providerNamespace: event.providerNamespace,
    providerAccountRef: event.providerAccountRef,
    providerEventId: event.providerEventId,
    invoiceId: event.invoiceId,
    eventType: event.eventType,
    authenticity: event.authenticity,
    amountMinorUnits: event.amountMinorUnits,
    currencyCode: event.currencyCode,
    currencyMinorUnitExponent: event.currencyMinorUnitExponent,
    providerOccurredAt: event.providerOccurredAt
    // verifiedAt is local verification metadata, not immutable provider payload.
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}
async function appendAudit(tx: TenantTransaction, event: SubscriptionAuditEvent): Promise<void> {
  await tx.query(
    `INSERT INTO rinovyx_subscription_audit_events
      (event_id, tenant_id, subscription_id, actor_id, actor_type, action,
       previous_version, resulting_version, occurred_at, correlation_id)
     VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz, $10)`,
    [event.eventId, event.tenantId, event.subscriptionId, event.actor.actorId,
      event.actor.actorType, event.action, event.previousVersion,
      event.resultingVersion, event.occurredAt, event.correlationId]
  );
}
function createTransaction(tx: TenantTransaction, tenantId: string): SubscriptionPaymentTransaction {
  return Object.freeze({
    async claimProviderEvent(input: Parameters<SubscriptionPaymentTransaction["claimProviderEvent"]>[0]): Promise<{ claimed: true } | { claimed: false; existing: PaymentEventClaim }> {
      if (input.tenantId !== tenantId || input.event.tenantId !== tenantId) {
        throw new SubscriptionRepositoryBoundaryError("Payment event tenant mismatch");
      }
      const digest = fingerprint(input.event);
      const inserted = await tx.query<PaymentEventRow>(
        `INSERT INTO rinovyx_subscription_payment_events
          (tenant_id, payment_event_id, invoice_id, provider_namespace,
           provider_account_ref, provider_event_id, idempotency_key, event_type,
           verification_state, payload_fingerprint, amount_minor_units,
           currency_code, currency_minor_unit_exponent, provider_occurred_at, verified_at)
         VALUES ($1, $2::uuid, $3, $4, $5, $6, $7, $8, 'received', $9,
                 $10::bigint, $11, $12, $13::timestamptz, NULL)
         ON CONFLICT (provider_namespace, provider_account_ref, provider_event_id)
         DO NOTHING
         RETURNING payment_event_id, tenant_id, payload_fingerprint, verification_state`,
        [tenantId, input.paymentEventId, input.event.invoiceId,
          input.event.providerNamespace, input.event.providerAccountRef,
          input.event.providerEventId,
          createHash("sha256").update(JSON.stringify([
            input.event.providerNamespace,
            input.event.providerAccountRef,
            input.event.providerEventId
          ]), "utf8").digest("hex"),
          input.event.eventType, digest, input.event.amountMinorUnits,
          input.event.currencyCode, input.event.currencyMinorUnitExponent,
          input.event.providerOccurredAt]
      );
      if (inserted[0]) return { claimed: true };
      const existing = await tx.query<PaymentEventRow>(
        `SELECT payment_event_id, tenant_id, payload_fingerprint, verification_state
           FROM rinovyx_subscription_payment_events
          WHERE provider_namespace = $1 AND provider_account_ref = $2
            AND provider_event_id = $3
          LIMIT 1`,
        [input.event.providerNamespace, input.event.providerAccountRef, input.event.providerEventId]
      );
      const row = existing[0];
      // A global unique conflict may belong to another tenant and be invisible
      // under RLS. Return a non-matching sentinel; never disclose that row.
      return {
        claimed: false,
        existing: {
          tenantId: row?.tenant_id ?? "",
          paymentEventId: row?.payment_event_id ?? "",
          payloadMatches: Boolean(row && row.tenant_id === tenantId && row.payload_fingerprint === digest),
          state: row?.verification_state ?? "unknown_outcome"
        }
      };
    },
    async getInvoice(requestTenantId: string, invoiceId: string): Promise<IssuedSubscriptionInvoiceSnapshot | null> {
      if (requestTenantId !== tenantId) throw new SubscriptionRepositoryBoundaryError("Payment invoice tenant mismatch");
      const rows = await tx.query<InvoiceRow>(
        `SELECT tenant_id, invoice_id, subscription_id, status, total_minor_units::text,
                currency_code, currency_minor_unit_exponent, period_start, period_end
           FROM rinovyx_subscription_invoices
          WHERE tenant_id = $1 AND invoice_id = $2 LIMIT 1`,
        [tenantId, invoiceId]
      );
      const row = rows[0];
      if (!row) return null;
      const periodStart = iso(row.period_start);
      const periodEnd = iso(row.period_end);
      if (!periodStart || !periodEnd) throw new SubscriptionRepositoryBoundaryError("Invalid persisted invoice period");
      return Object.freeze({
        tenantId: row.tenant_id, invoiceId: row.invoice_id,
        subscriptionId: row.subscription_id, status: row.status,
        totalMinorUnits: row.total_minor_units, currencyCode: row.currency_code,
        currencyMinorUnitExponent: row.currency_minor_unit_exponent,
        periodStart, periodEnd
      });
    },
    async getSubscription(requestTenantId: string, subscriptionId: string): Promise<SubscriptionRecord | null> {
      if (requestTenantId !== tenantId) throw new SubscriptionRepositoryBoundaryError("Payment subscription tenant mismatch");
      const rows = await tx.query<SubscriptionRow>(
        `SELECT subscription_id, store_id, plan_version_id, price_version_id,
                status, current_period_start, current_period_end,
                cancel_at_period_end, version, updated_at
           FROM rinovyx_subscriptions
          WHERE tenant_id = $1 AND subscription_id = $2 LIMIT 1`,
        [tenantId, subscriptionId]
      );
      return rows[0] ? mapSubscription(rows[0]) : null;
    },
    async markInvoicePaid(input: Parameters<SubscriptionPaymentTransaction["markInvoicePaid"]>[0]): Promise<boolean> {
      if (input.tenantId !== tenantId) throw new SubscriptionRepositoryBoundaryError("Payment invoice update tenant mismatch");
      const rows = await tx.query<{ invoice_id: string }>(
        `UPDATE rinovyx_subscription_invoices
            SET status = 'paid', paid_at = $5::timestamptz
          WHERE tenant_id = $1 AND invoice_id = $2 AND status = $3
            AND EXISTS (
              SELECT 1 FROM rinovyx_subscription_payment_events p
               WHERE p.tenant_id = $1 AND p.payment_event_id = $4::uuid
                 AND p.invoice_id = $2 AND p.verification_state = 'received'
            )
          RETURNING invoice_id`,
        [tenantId, input.invoiceId, input.expectedStatus, input.paymentEventId, input.paidAt]
      );
      return rows.length === 1;
    },
    async setPaymentEventState(input: Parameters<SubscriptionPaymentTransaction["setPaymentEventState"]>[0]): Promise<void> {
      if (input.tenantId !== tenantId) throw new SubscriptionRepositoryBoundaryError("Payment event state tenant mismatch");
      const rows = await tx.query<{ payment_event_id: string }>(
        `UPDATE rinovyx_subscription_payment_events
            SET verification_state = $3, verified_at = $4::timestamptz
          WHERE tenant_id = $1 AND payment_event_id = $2::uuid
            AND verification_state IN ('received', 'unknown_outcome')
          RETURNING payment_event_id`,
        [tenantId, input.paymentEventId, input.state, input.verifiedAt]
      );
      if (rows.length !== 1) throw new SubscriptionRepositoryBoundaryError("Payment event state transition conflict");
    },
    async compareAndSwapSubscriptionWithAudit(input: Parameters<SubscriptionPaymentTransaction["compareAndSwapSubscriptionWithAudit"]>[0]): Promise<boolean> {
      if (input.tenantId !== tenantId || input.auditEvent.tenantId !== tenantId ||
          input.auditEvent.subscriptionId !== input.nextRecord.subscriptionId ||
          input.nextRecord.version !== input.expectedVersion + 1 ||
          input.auditEvent.previousVersion !== input.expectedVersion ||
          input.auditEvent.resultingVersion !== input.nextRecord.version ||
          !input.auditEvent.actor.actorId.trim() ||
          !input.auditEvent.correlationId.trim() ||
          !input.auditEvent.action.trim() ||
          !Number.isFinite(Date.parse(input.auditEvent.occurredAt))) {
        throw new SubscriptionRepositoryBoundaryError("Payment subscription CAS boundary mismatch");
      }
      const rows = await tx.query<SubscriptionRow>(
        `UPDATE rinovyx_subscriptions
            SET status = $4, current_period_start = $5::timestamptz,
                current_period_end = $6::timestamptz, cancel_at_period_end = $7,
                version = version + 1, updated_at = $8::timestamptz
          WHERE tenant_id = $1 AND subscription_id = $2 AND version = $3
          RETURNING subscription_id, store_id, plan_version_id, price_version_id,
                    status, current_period_start, current_period_end,
                    cancel_at_period_end, version, updated_at`,
        [tenantId, input.nextRecord.subscriptionId, input.expectedVersion,
          input.nextRecord.status, input.nextRecord.currentPeriodStart,
          input.nextRecord.currentPeriodEnd, input.nextRecord.cancelAtPeriodEnd,
          input.nextRecord.updatedAt]
      );
      if (!rows[0]) return false;
      await appendAudit(tx, input.auditEvent);
      return true;
    }
  });
}
export function createPostgresSubscriptionPaymentUnitOfWork(input: {
  readonly pool: TenantSqlPool;
  readonly principal: AuthenticatedPrincipal;
  readonly tenantId: string;
}): SubscriptionPaymentUnitOfWork {
  if (!input.tenantId.trim() || input.tenantId.length > 256) {
    throw new SubscriptionRepositoryBoundaryError("Invalid bound payment tenant");
  }
  return Object.freeze({
    async transaction<T>(tenantId: string, work: (tx: SubscriptionPaymentTransaction) => Promise<T>): Promise<T> {
      if (tenantId !== input.tenantId) throw new SubscriptionRepositoryBoundaryError("Payment unit of work tenant mismatch");
      return withTenantTransaction(input.pool, input.principal, input.tenantId, async transaction => {
        const context = getTenantTransactionContext(transaction, input.principal);
        if (context.tenantId !== input.tenantId) throw new SubscriptionRepositoryBoundaryError("Authenticated payment tenant mismatch");
        return work(createTransaction(transaction, context.tenantId));
      });
    }
  });
}
