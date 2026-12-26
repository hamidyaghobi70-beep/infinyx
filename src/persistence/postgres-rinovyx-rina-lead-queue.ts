import { createHash, randomUUID } from "node:crypto";
import type { AuthenticatedPrincipal } from "../core/authenticated-principal.js";
import { assessRinovyxRinaLead, type RinovyxRinaLeadSignal } from "../core/rinovyx-rina-lead-scoring.js";
import type { PostgresPoolLike } from "./postgres-pool-adapter.js";
import type { TenantTransaction } from "./tenant-transaction.js";
import { createTenantSqlPool } from "./postgres-pool-adapter.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import type { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";

export type RinovyxRinaLeadReviewDecision = "approved" | "rejected";
export interface RinovyxRinaLeadQueueItem {
  readonly leadId: string;
  readonly source: RinovyxRinaLeadSignal["source"];
  readonly publicUrl: string;
  readonly observedAt: string;
  readonly intent: RinovyxRinaLeadSignal["intent"];
  readonly categoryMatch: RinovyxRinaLeadSignal["categoryMatch"];
  readonly score: number;
  readonly priority: "high" | "medium" | "low";
  readonly reasons: readonly string[];
  readonly reviewState: "pending";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const SOURCES = new Set(["instagram", "facebook", "tiktok", "telegram", "linkedin", "web", "seller_referral"]);

function assertScope(tenantId: string, subjectId: string, principal: AuthenticatedPrincipal): void {
  if (subjectId !== principal.userId || typeof tenantId !== "string" || !tenantId.trim() || tenantId.length > 256) {
    throw new Error("Rina lead queue scope rejected.");
  }
}

function fingerprint(signal: RinovyxRinaLeadSignal): string {
  const url = new URL(signal.publicUrl);
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_|fbclid$|gclid$|igshid$)/iu.test(key)) url.searchParams.delete(key);
  }
  const canonical = url.toString().replace(/\/$/u, "");
  return createHash("sha256").update(signal.source + ":" + canonical, "utf8").digest("hex");
}

/** Durable seller review queue. Explicit approval atomically creates a CRM lead; neither review action sends a message or publishes content. */
export function createPostgresRinovyxRinaLeadQueue(input: {
  readonly pool: PostgresPoolLike;
  readonly principal: AuthenticatedPrincipal;
  readonly auditSink: PostgresSecurityAuditSink;
  readonly correlationId: string;
}) {
  if (!input?.pool || !input.principal || !input.auditSink ||
      typeof input.correlationId !== "string" || !input.correlationId) {
    throw new TypeError("Authenticated PostgreSQL Rina lead queue dependencies are required.");
  }
  const pool = createTenantSqlPool(input.pool);
  const authorize = <Result>(tenantId: string, permission: "marketing.read" | "marketing.manage" | "customer.create",
    execute: (transaction: TenantTransaction) => Promise<Result>) =>
    runAuthorizedTenantOperation({
      pool, principal: input.principal, tenantId, resourceTenantId: tenantId, permission,
      audit: { sink: input.auditSink, correlationId: input.correlationId }, execute
    });

  return Object.freeze({
    async ingest(scope: { readonly tenantId: string; readonly subjectId: string }, signals: readonly RinovyxRinaLeadSignal[]) {
      assertScope(scope.tenantId, scope.subjectId, input.principal);
      if (!Array.isArray(signals) || signals.length > 100) throw new TypeError("Rina lead batch exceeds the configured limit.");
      const now = new Date();
      const eligible = signals.flatMap(signal => {
        const assessment = assessRinovyxRinaLead(signal, now);
        if (!assessment.eligibleForSellerReview || !SOURCES.has(signal.source)) return [];
        return [{ signal, assessment, fingerprint: fingerprint(signal) }];
      });
      if (eligible.length === 0) return { inserted: 0, refreshed: 0 };
      return authorize(scope.tenantId, "marketing.manage", async transaction => {
        let inserted = 0;
        let refreshed = 0;
        for (const item of eligible) {
          const rows = await transaction.query<{ lead_id: string; inserted: boolean }>(
            `INSERT INTO public.rinovyx_rina_leads
               (lead_id, tenant_id, user_id, source, source_fingerprint, public_url, observed_at,
                intent, category_match, seller_can_fulfil, explicit_business_contact_invitation,
                score, priority, reasons, review_state, expires_at)
             VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7::timestamptz,
                     $8, $9, $10, $11, $12, $13, $14::jsonb, 'pending', clock_timestamp() + interval '30 days')
             ON CONFLICT (tenant_id, user_id, source, source_fingerprint)
             DO UPDATE SET
               public_url = EXCLUDED.public_url,
               observed_at = GREATEST(public.rinovyx_rina_leads.observed_at, EXCLUDED.observed_at),
               intent = EXCLUDED.intent,
               category_match = EXCLUDED.category_match,
               seller_can_fulfil = EXCLUDED.seller_can_fulfil,
               explicit_business_contact_invitation = EXCLUDED.explicit_business_contact_invitation,
               score = EXCLUDED.score,
               priority = EXCLUDED.priority,
               reasons = EXCLUDED.reasons,
               expires_at = EXCLUDED.expires_at,
               updated_at = clock_timestamp()
             WHERE public.rinovyx_rina_leads.review_state = 'pending'
             RETURNING lead_id::text, (xmax = 0) AS inserted`,
            [randomUUID(), scope.tenantId, input.principal.userId, item.signal.source, item.fingerprint,
              item.signal.publicUrl, item.signal.observedAt, item.signal.intent, item.signal.categoryMatch,
              item.signal.sellerCanFulfil, item.signal.explicitBusinessContactInvitation,
              item.assessment.score, item.assessment.priority, JSON.stringify(item.assessment.reasons)]
          );
          if (rows[0]?.inserted) inserted += 1;
          else if (rows.length) refreshed += 1;
          if (rows[0]?.inserted) {
            await transaction.query(
              `INSERT INTO public.rinovyx_rina_lead_events
                 (event_id, tenant_id, user_id, lead_id, actor_user_id, event_type, metadata)
               VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $3::uuid, 'discovered', '{}'::jsonb)`,
              [randomUUID(), scope.tenantId, input.principal.userId, rows[0].lead_id]
            );
          }
        }
        return { inserted, refreshed };
      });
    },

    async listPending(scope: { readonly tenantId: string; readonly subjectId: string }, limit = 30): Promise<readonly RinovyxRinaLeadQueueItem[]> {
      assertScope(scope.tenantId, scope.subjectId, input.principal);
      const boundedLimit = Number.isSafeInteger(limit) ? Math.max(1, Math.min(50, limit)) : 30;
      return authorize(scope.tenantId, "marketing.read", async transaction => {
        const rows = await transaction.query<{
          lead_id: string; source: RinovyxRinaLeadSignal["source"]; public_url: string; observed_at: string;
          intent: RinovyxRinaLeadSignal["intent"]; category_match: RinovyxRinaLeadSignal["categoryMatch"];
          score: number; priority: "high" | "medium" | "low"; reasons: string[]; review_state: "pending";
        }>(
          `SELECT lead_id::text, source, public_url, observed_at::text, intent, category_match,
                  score, priority, reasons
             FROM public.rinovyx_rina_leads
            WHERE tenant_id = $1 AND user_id = $2::uuid AND review_state = 'pending'
              AND expires_at > clock_timestamp() AND priority <> 'discard'
            ORDER BY score DESC, observed_at DESC, lead_id ASC
            LIMIT $3`,
          [scope.tenantId, input.principal.userId, boundedLimit]
        );
        return rows.map(row => ({
          leadId: row.lead_id, source: row.source, publicUrl: row.public_url,
          observedAt: row.observed_at, intent: row.intent, categoryMatch: row.category_match,
          score: row.score, priority: row.priority, reasons: row.reasons, reviewState: "pending" as const
        }));
      });
    },

    async review(scope: { readonly tenantId: string; readonly subjectId: string; readonly leadId: string }, decision: RinovyxRinaLeadReviewDecision): Promise<{ readonly crmCustomerId: string | null } | null> {
      assertScope(scope.tenantId, scope.subjectId, input.principal);
      if (!UUID.test(scope.leadId) || (decision !== "approved" && decision !== "rejected")) {
        throw new TypeError("Rina lead review decision is invalid.");
      }
      // Approval is the seller's explicit consent to create a CRM lead. It uses
      // the narrow customer.create permission and commits CRM + review evidence atomically.
      const permission = decision === "approved" ? "customer.create" : "marketing.manage";
      return authorize(scope.tenantId, permission, async transaction => {
        const rows = await transaction.query<{
          lead_id: string; source: RinovyxRinaLeadSignal["source"]; public_url: string;
          intent: RinovyxRinaLeadSignal["intent"]; category_match: RinovyxRinaLeadSignal["categoryMatch"];
          reasons: string[];
        }>(
          `UPDATE public.rinovyx_rina_leads
              SET review_state = $4, reviewed_at = clock_timestamp(), reviewed_by = $3::uuid,
                  updated_at = clock_timestamp()
            WHERE tenant_id = $1 AND user_id = $2::uuid AND lead_id = $5::uuid
              AND review_state = 'pending' AND expires_at > clock_timestamp()
            RETURNING lead_id::text, source, public_url, intent, category_match, reasons`,
          [scope.tenantId, input.principal.userId, input.principal.userId, decision, scope.leadId]
        );
        const lead = rows[0];
        if (!lead) return null;

        let crmCustomerId: string | null = null;
        if (decision === "approved") {
          crmCustomerId = randomUUID();
          const crmSource = lead.source === "instagram" ? "instagram"
            : lead.source === "seller_referral" ? "referral"
            : lead.source === "web" ? "website" : "other";
          const note = [
            "فرصت کشف‌شده توسط شکارچی هوشمند رینا.",
            "منبع عمومی: " + lead.public_url,
            "نشانه قصد: " + lead.intent,
            "تطابق دسته: " + lead.category_match,
            "شواهد: " + lead.reasons.join(" | ")
          ].join("\n").slice(0, 1000);
          await transaction.query(
            `INSERT INTO public.customers
               (customer_id, tenant_id, record_type, name, email, phone, source, notes)
             VALUES ($1::uuid, $2, 'lead', $3, NULL, NULL, $4, $5)`,
            [crmCustomerId, scope.tenantId, "سرنخ رینا · " + lead.lead_id.slice(0, 8), crmSource, note]
          );
        }

        await transaction.query(
          `INSERT INTO public.rinovyx_rina_lead_events
             (event_id, tenant_id, user_id, lead_id, actor_user_id, event_type,
              previous_state, next_state, metadata)
           VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $3::uuid, $5, 'pending', $6, $7::jsonb)`,
          [randomUUID(), scope.tenantId, input.principal.userId, scope.leadId,
            decision === "approved" ? "review_approved" : "review_rejected", decision,
            JSON.stringify(crmCustomerId ? { crmCustomerId } : {})]
        );
        return { crmCustomerId };
      });
    }
  });
}
