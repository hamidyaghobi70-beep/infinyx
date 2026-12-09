/**
 * PostgreSQL adapter for the subscription repository port.
 *
 * This adapter uses the existing authenticated tenant transaction boundary.
 * It is intentionally not wired to an API route and requires the proposed
 * subscription tables to exist before it can execute successfully.
 */

import type { AuthenticatedPrincipal } from "../core/authenticated-principal.js";
import {
  getTenantTransactionContext,
  withTenantTransaction,
  type TenantSqlPool,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";
import {
  type SubscriptionRecord,
  type SubscriptionStatus
} from "./subscription-lifecycle.js";
import {
  SubscriptionRepositoryBoundaryError,
  type SubscriptionAggregateKey,
  type SubscriptionAuditEvent,
  type SubscriptionCreateInput,
  type SubscriptionCompareAndSwapInput,
  type SubscriptionTransaction,
  type SubscriptionUnitOfWork,
  type SubscriptionWriteResult
} from "./subscription-repository.js";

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
  "pending_payment",
  "active",
  "past_due",
  "cancel_scheduled",
  "cancelled",
  "expired",
  "suspended"
]);

function iso(value: Date | string | null): string | null {
  if (value === null) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new SubscriptionRepositoryBoundaryError("Invalid persisted subscription timestamp");
  }
  return date.toISOString();
}

function mapRecord(row: SubscriptionRow): SubscriptionRecord {
  if (!STATUSES.has(row.status as SubscriptionStatus) ||
      !Number.isSafeInteger(row.version) || row.version < 0 ||
      typeof row.cancel_at_period_end !== "boolean") {
    throw new SubscriptionRepositoryBoundaryError("Invalid persisted subscription record");
  }
  const updatedAt = iso(row.updated_at);
  if (updatedAt === null) {
    throw new SubscriptionRepositoryBoundaryError("Invalid persisted subscription timestamp");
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

function assertAuditMatches(
  tenantId: string,
  subscriptionId: string,
  event: SubscriptionAuditEvent,
  previousVersion: number,
  resultingVersion: number
): void {
  if (event.tenantId !== tenantId ||
      event.subscriptionId !== subscriptionId ||
      event.previousVersion !== previousVersion ||
      event.resultingVersion !== resultingVersion ||
      !event.eventId.trim() ||
      !event.actor.actorId.trim() ||
      !event.correlationId.trim()) {
    throw new SubscriptionRepositoryBoundaryError("Subscription audit event mismatch");
  }
}

async function appendAudit(
  transaction: TenantTransaction,
  event: SubscriptionAuditEvent
): Promise<void> {
  await transaction.query(
    `INSERT INTO rinovyx_subscription_audit_events
       (event_id, tenant_id, subscription_id, actor_id, actor_type, action,
        previous_version, resulting_version, occurred_at, correlation_id)
     VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz, $10)`,
    [
      event.eventId,
      event.tenantId,
      event.subscriptionId,
      event.actor.actorId,
      event.actor.actorType,
      event.action,
      event.previousVersion,
      event.resultingVersion,
      event.occurredAt,
      event.correlationId
    ]
  );
}

function createTransactionAdapter(
  transaction: TenantTransaction,
  tenantId: string
): SubscriptionTransaction {
  return Object.freeze({
    async getById(key: SubscriptionAggregateKey): Promise<SubscriptionRecord | null> {
      if (key.tenantId !== tenantId) {
        throw new SubscriptionRepositoryBoundaryError("Subscription query tenant mismatch");
      }
      const rows = await transaction.query<SubscriptionRow>(
        `SELECT subscription_id, store_id, plan_version_id, price_version_id,
                status, current_period_start, current_period_end,
                cancel_at_period_end, version, updated_at
           FROM rinovyx_subscriptions
          WHERE tenant_id = $1 AND subscription_id = $2
          LIMIT 1`,
        [key.tenantId, key.subscriptionId]
      );
      return rows[0] ? mapRecord(rows[0]) : null;
    },

    async createPending(input: SubscriptionCreateInput): Promise<SubscriptionWriteResult> {
      const record = input.record;
      if (record.status !== "pending_payment" || record.version !== 0 ||
          record.storeId !== tenantId ||
          record.currentPeriodStart !== null || record.currentPeriodEnd !== null ||
          record.cancelAtPeriodEnd || record.updatedAt !== input.occurredAt) {
        throw new SubscriptionRepositoryBoundaryError("Only a new pending subscription can be created");
      }
      assertAuditMatches(
        tenantId,
        record.subscriptionId,
        input.auditEvent,
        0,
        0
      );
      if (input.auditEvent.action !== "create_pending" ||
          input.actor.actorId !== input.auditEvent.actor.actorId ||
          input.actor.actorType !== input.auditEvent.actor.actorType ||
          input.correlationId !== input.auditEvent.correlationId ||
          input.occurredAt !== input.auditEvent.occurredAt) {
        throw new SubscriptionRepositoryBoundaryError("Invalid subscription creation audit action");
      }
      const rows = await transaction.query<SubscriptionRow>(
        `INSERT INTO rinovyx_subscriptions
           (tenant_id, subscription_id, store_id, plan_version_id, price_version_id,
            status, current_period_start, current_period_end, cancel_at_period_end,
            version, updated_at)
         VALUES ($1, $2, $3, $4, $5, 'pending_payment', NULL, NULL, false, 0, $6::timestamptz)
         RETURNING subscription_id, store_id, plan_version_id, price_version_id,
                   status, current_period_start, current_period_end,
                   cancel_at_period_end, version, updated_at`,
        [
          tenantId,
          record.subscriptionId,
          record.storeId,
          record.planVersionId,
          record.priceVersionId,
          input.occurredAt
        ]
      );
      const created = rows[0];
      if (!created) {
        throw new SubscriptionRepositoryBoundaryError("Subscription creation returned no record");
      }
      await appendAudit(transaction, input.auditEvent);
      return { status: "written", record: mapRecord(created) };
    },

    async compareAndSwapWithAudit(input: SubscriptionCompareAndSwapInput): Promise<SubscriptionWriteResult> {
      if (input.key.tenantId !== tenantId) {
        throw new SubscriptionRepositoryBoundaryError("Subscription write tenant mismatch");
      }
      if (input.nextRecord.version !== input.expectedVersion + 1) {
        throw new SubscriptionRepositoryBoundaryError("Invalid subscription version increment");
      }
      assertAuditMatches(
        tenantId,
        input.key.subscriptionId,
        input.auditEvent,
        input.expectedVersion,
        input.nextRecord.version
      );
      const rows = await transaction.query<SubscriptionRow>(
        `UPDATE rinovyx_subscriptions
            SET status = $4,
                current_period_start = $5::timestamptz,
                current_period_end = $6::timestamptz,
                cancel_at_period_end = $7,
                version = version + 1,
                updated_at = $8::timestamptz
          WHERE tenant_id = $1
            AND subscription_id = $2
            AND version = $3
        RETURNING subscription_id, store_id, plan_version_id, price_version_id,
                  status, current_period_start, current_period_end,
                  cancel_at_period_end, version, updated_at`,
        [
          input.key.tenantId,
          input.key.subscriptionId,
          input.expectedVersion,
          input.nextRecord.status,
          input.nextRecord.currentPeriodStart,
          input.nextRecord.currentPeriodEnd,
          input.nextRecord.cancelAtPeriodEnd,
          input.nextRecord.updatedAt
        ]
      );
      const updated = rows[0];
      if (!updated) {
        const existing = await transaction.query<{ readonly exists: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM rinovyx_subscriptions
              WHERE tenant_id = $1 AND subscription_id = $2
           ) AS exists`,
          [input.key.tenantId, input.key.subscriptionId]
        );
        return existing[0]?.exists
          ? { status: "version_conflict" }
          : { status: "not_found" };
      }
      await appendAudit(transaction, input.auditEvent);
      return { status: "written", record: mapRecord(updated) };
    }
  });
}

/**
 * Binds this unit of work to a server-resolved tenant and verified principal.
 * A different tenant supplied by a caller is rejected before opening a
 * transaction; membership and app.tenant_id are then revalidated by the
 * existing withTenantTransaction implementation.
 */
export function createPostgresSubscriptionUnitOfWork(input: {
  readonly pool: TenantSqlPool;
  readonly principal: AuthenticatedPrincipal;
  readonly tenantId: string;
}): SubscriptionUnitOfWork {
  if (!input.tenantId.trim() || input.tenantId.length > 256) {
    throw new SubscriptionRepositoryBoundaryError("Invalid bound subscription tenant");
  }
  return Object.freeze({
    async transaction<T>(
      tenantId: string,
      work: (tx: SubscriptionTransaction) => Promise<T>
    ): Promise<T> {
      if (tenantId !== input.tenantId) {
        throw new SubscriptionRepositoryBoundaryError("Subscription unit of work tenant mismatch");
      }
      return withTenantTransaction(
        input.pool,
        input.principal,
        input.tenantId,
        transaction => {
          const context = getTenantTransactionContext(transaction, input.principal);
          if (context.tenantId !== input.tenantId) {
            throw new SubscriptionRepositoryBoundaryError("Authenticated tenant context mismatch");
          }
          return work(createTransactionAdapter(transaction, context.tenantId));
        }
      );
    }
  });
}
