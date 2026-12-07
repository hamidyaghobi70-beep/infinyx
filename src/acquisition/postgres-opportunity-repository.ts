import { randomUUID } from "node:crypto";
import type { RankedProspect } from "./contracts.js";
import type { OpportunityRepository } from "../agent/autonomous-sales-agent.js";
import {
  getTenantTransactionContext,
  TenantAuthorizationError,
  type TenantTransaction
} from "../persistence/tenant-transaction.js";

/**
 * Persists AI-discovered opportunities only inside an active, verified
 * tenant transaction. The caller must additionally enforce marketing.manage
 * (or a narrower future AI-acquisition permission) before constructing it.
 */
export class PostgresOpportunityRepository implements OpportunityRepository {
  constructor(private readonly transaction: TenantTransaction) {}

  async upsertRankedProspects(
    tenantId: string,
    prospects: readonly RankedProspect[]
  ): Promise<number> {
    const context = getTenantTransactionContext(this.transaction);
    if (context.tenantId !== tenantId) throw new TenantAuthorizationError();
    if (prospects.length > 100) throw new RangeError("Opportunity batch exceeds the permitted limit.");

    let persisted = 0;
    for (const prospect of prospects) {
      if (prospect.source !== "instagram" ||
          !prospect.sourceId.trim() || prospect.sourceId.length > 256 ||
          !/^https:\/\/(www\.)?instagram\.com\/[^\s]+$/u.test(prospect.profileUrl) ||
          !Number.isSafeInteger(prospect.score) || prospect.score < 0 || prospect.score > 100 ||
          (prospect.disposition !== "qualified" && prospect.disposition !== "review") ||
          !Number.isFinite(Date.parse(prospect.observedAt)) ||
          prospect.reasonCodes.length > 8) {
        throw new TypeError("AI opportunity record is invalid.");
      }
      const rows = await this.transaction.query<{ opportunity_id: string }>(
        \`INSERT INTO rinovyx_ai_opportunities
           (opportunity_id, tenant_id, source, source_id, profile_url, display_name,
            score, disposition, reason_codes, observed_at)
         VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::timestamptz)
         ON CONFLICT (tenant_id, source, source_id)
         DO UPDATE SET
           profile_url = EXCLUDED.profile_url,
           display_name = EXCLUDED.display_name,
           score = EXCLUDED.score,
           disposition = EXCLUDED.disposition,
           reason_codes = EXCLUDED.reason_codes,
           observed_at = EXCLUDED.observed_at,
           updated_at = now()
         WHERE rinovyx_ai_opportunities.observed_at <= EXCLUDED.observed_at
         RETURNING opportunity_id::text AS opportunity_id\`,
        [
          randomUUID(), tenantId, prospect.source, prospect.sourceId.trim(),
          prospect.profileUrl, prospect.displayName?.slice(0, 160) ?? null,
          prospect.score, prospect.disposition, JSON.stringify(prospect.reasonCodes),
          new Date(prospect.observedAt).toISOString()
        ]
      );
      if (rows.length > 0) persisted += 1;
    }
    return persisted;
  }
}
