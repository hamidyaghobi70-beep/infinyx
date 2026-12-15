import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { AuthenticatedPrincipal } from "../core/authenticated-principal.js";
import {
  markDurableAiProviderUsageDispatched, markDurableAiProviderUsageUnknown,
  releaseDurableAiProviderUsageBeforeDispatch, reserveDurableAiProviderUsage,
  settleDurableAiProviderUsage
} from "./postgres-ai-provider-usage-ledger.js";
import { createTenantSqlPool } from "../persistence/postgres-pool-adapter.js";
import { getTenantTransactionContext, withTenantTransaction, type TenantSqlPool } from "../persistence/tenant-transaction.js";
import type { RinovyxCompanionUsageLedger, RinovyxCompanionUsageReservation } from "../core/rinovyx-companion/conversation.js";

const OPERATION_CLASS = "companion.hana.chat";
function evidenceHash(value: unknown): string { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }

/** Durable provider-cost accounting using the existing tenant-scoped SECURITY DEFINER ledger. */
export class PostgresRinovyxCompanionUsageLedger implements RinovyxCompanionUsageLedger {
  private readonly tenantPool: TenantSqlPool;
  constructor(pool: Pool) {
    if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") throw new TypeError("A PostgreSQL pool is required.");
    this.tenantPool = createTenantSqlPool(pool);
  }
  async reserve(input: { readonly principal: AuthenticatedPrincipal; readonly tenantId: string; readonly requestId: string; readonly requestFingerprint: string }): Promise<RinovyxCompanionUsageReservation | null> {
    return withTenantTransaction(this.tenantPool, input.principal, input.tenantId, async transaction => {
      const context = getTenantTransactionContext(transaction, input.principal);
      const reservation = await reserveDurableAiProviderUsage(transaction, {
        tenantId: context.tenantId, operationClass: OPERATION_CLASS, idempotencyKey: input.requestId,
        requestFingerprint: input.requestFingerprint, reservationId: randomUUID()
      });
      return reservation ? Object.freeze({
        reservationId: reservation.reservationId, state: reservation.state, providerId: reservation.providerId,
        modelId: reservation.modelId, maximumInputTokens: reservation.maximumInputTokens,
        maximumOutputTokens: reservation.maximumOutputTokens
      }) : null;
    });
  }
  async markDispatched(principal: AuthenticatedPrincipal, tenantId: string, reservationId: string): Promise<boolean> {
    return withTenantTransaction(this.tenantPool, principal, tenantId, async transaction => {
      const context = getTenantTransactionContext(transaction, principal);
      return markDurableAiProviderUsageDispatched(transaction, context.tenantId, reservationId);
    });
  }
  async markUnknown(principal: AuthenticatedPrincipal, tenantId: string, reservationId: string): Promise<void> {
    await withTenantTransaction(this.tenantPool, principal, tenantId, async transaction => {
      const context = getTenantTransactionContext(transaction, principal);
      await markDurableAiProviderUsageUnknown(transaction, context.tenantId, reservationId);
    });
  }
  async settle(input: { readonly principal: AuthenticatedPrincipal; readonly tenantId: string; readonly reservationId: string; readonly inputTokens: number; readonly outputTokens: number; readonly providerModel: string }): Promise<"SETTLED" | "RECONCILIATION_REQUIRED"> {
    return withTenantTransaction(this.tenantPool, input.principal, input.tenantId, async transaction => {
      const context = getTenantTransactionContext(transaction, input.principal);
      return settleDurableAiProviderUsage(transaction, {
        tenantId: context.tenantId, reservationId: input.reservationId,
        inputTokens: input.inputTokens, outputTokens: input.outputTokens, providerRequestId: null,
        evidenceHash: evidenceHash({ reservationId: input.reservationId, inputTokens: input.inputTokens, outputTokens: input.outputTokens, providerModel: input.providerModel })
      });
    });
  }
  async releaseBeforeDispatch(input: { readonly principal: AuthenticatedPrincipal; readonly tenantId: string; readonly reservationId: string; readonly evidence: string }): Promise<void> {
    await withTenantTransaction(this.tenantPool, input.principal, input.tenantId, async transaction => {
      const context = getTenantTransactionContext(transaction, input.principal);
      await releaseDurableAiProviderUsageBeforeDispatch(transaction, context.tenantId, input.reservationId, evidenceHash(input.evidence));
    });
  }
}
