import { createHash, randomUUID } from "node:crypto";
import { assessRinovyxRinaLead, type RinovyxRinaLeadSignal } from "../core/rinovyx-rina-lead-scoring.js";
import type { RinovyxRinaProspectMode } from "../core/rinovyx-rina-prospect-discovery.js";
import type { RinovyxRinaProspectQueuePort } from "../core/rinovyx-rina-prospect-pipeline.js";
import type { RinovyxRinaSellerDiscoveryTarget } from "../core/rinovyx-rina-prospect-worker.js";
import type { PostgresPoolLike } from "./postgres-pool-adapter.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function validTenant(value: string): boolean {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 256 &&
    !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
}

function fingerprint(signal: RinovyxRinaLeadSignal): string {
  const url = new URL(signal.publicUrl);
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_|fbclid$|gclid$|igshid$)/iu.test(key)) url.searchParams.delete(key);
  }
  return createHash("sha256").update(signal.source + ":" + url.toString().replace(/\/$/u, ""), "utf8").digest("hex");
}

/**
 * Worker-only adapter. It verifies the actual database login on every transaction;
 * SQL functions independently verify session_user and enforce seller opt-in.
 */
export function createPostgresRinovyxRinaWorkerPersistence(input: {
  readonly pool: PostgresPoolLike;
  readonly expectedDatabaseRole: string;
}) {
  if (!input?.pool || typeof input.expectedDatabaseRole !== "string" ||
      !/^[a-z][a-z0-9_]{2,62}$/u.test(input.expectedDatabaseRole)) {
    throw new TypeError("Dedicated Rina worker database identity is required.");
  }

  async function run<Result>(work: (client: Awaited<ReturnType<PostgresPoolLike["connect"]>>) => Promise<Result>): Promise<Result> {
    const client = await input.pool.connect();
    let transactionOpen = false;
    let discard = false;
    try {
      await client.query("BEGIN");
      transactionOpen = true;
      const identity = await client.query<{ role_name: string }>("SELECT current_user AS role_name");
      if (identity.rows[0]?.role_name !== input.expectedDatabaseRole) {
        discard = true;
        throw new Error("Rina worker database identity verification failed.");
      }
      await client.query("SELECT set_config('statement_timeout','5000',true)");
      await client.query("SELECT set_config('lock_timeout','1500',true)");
      const result = await work(client);
      await client.query("COMMIT");
      transactionOpen = false;
      return result;
    } catch (error) {
      if (transactionOpen) {
        try { await client.query("ROLLBACK"); } catch { discard = true; }
      } else discard = true;
      throw error;
    } finally {
      client.release(discard ? new Error("Discarding Rina worker connection.") : undefined);
    }
  }

  return Object.freeze({
    async listEligibleSellers(limit: number): Promise<readonly RinovyxRinaSellerDiscoveryTarget[]> {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new TypeError("Rina target limit is invalid.");
      return run(async client => {
        const result = await client.query<{
          tenant_id: string; user_id: string; discovery_query: string;
          category_code: string; discovery_modes: string[];
        }>("SELECT * FROM public.rinovyx_rina_worker_list_targets($1)", [limit]);
        return Object.freeze(result.rows.flatMap(row => {
          if (!validTenant(row.tenant_id) || !UUID.test(row.user_id) ||
              typeof row.discovery_query !== "string" || !row.discovery_query.trim() ||
              row.discovery_query.length > 160 || typeof row.category_code !== "string" ||
              !row.category_code.trim() || row.category_code.length > 80 ||
              !Array.isArray(row.discovery_modes) || row.discovery_modes.length < 1 ||
              row.discovery_modes.length > 2 ||
              row.discovery_modes.some(mode => mode !== "related_pages" && mode !== "buyer_intent") ||
              new Set(row.discovery_modes).size !== row.discovery_modes.length) return [];
          const discoveryModes = row.discovery_modes as RinovyxRinaProspectMode[];
          return [Object.freeze({
            tenantId: row.tenant_id, subjectId: row.user_id, query: row.discovery_query,
            category: row.category_code, discoveryModes: Object.freeze([...discoveryModes])
          })];
        }));
      });
    },

    queueForSeller(scope: { readonly tenantId: string; readonly subjectId: string }): RinovyxRinaProspectQueuePort {
      if (!scope || !validTenant(scope.tenantId) || !UUID.test(scope.subjectId)) {
        throw new TypeError("Rina worker seller scope is invalid.");
      }
      return Object.freeze({
        async ingest(
          actualScope: { readonly tenantId: string; readonly subjectId: string },
          signals: readonly RinovyxRinaLeadSignal[]
        ) {
          if (actualScope.tenantId !== scope.tenantId || actualScope.subjectId !== scope.subjectId ||
              !Array.isArray(signals) || signals.length > 100) {
            throw new TypeError("Rina worker queue scope or batch is invalid.");
          }
          const now = new Date();
          const payload = signals.flatMap(signal => {
            const assessment = assessRinovyxRinaLead(signal, now);
            if (!assessment.eligibleForSellerReview) return [];
            return [{
              source: signal.source,
              fingerprint: fingerprint(signal),
              publicUrl: signal.publicUrl,
              observedAt: signal.observedAt,
              intent: signal.intent,
              categoryMatch: signal.categoryMatch,
              sellerCanFulfil: signal.sellerCanFulfil,
              explicitBusinessContactInvitation: signal.explicitBusinessContactInvitation,
              score: assessment.score,
              priority: assessment.priority,
              reasons: assessment.reasons
            }];
          });
          if (payload.length === 0) return { inserted: 0, refreshed: 0 };
          return run(async client => {
            const result = await client.query<{ inserted: number; refreshed: number }>(
              "SELECT * FROM public.rinovyx_rina_worker_ingest_prospects($1,$2::uuid,$3::jsonb)",
              [scope.tenantId, scope.subjectId, JSON.stringify(payload)]
            );
            return {
              inserted: Number(result.rows[0]?.inserted ?? 0),
              refreshed: Number(result.rows[0]?.refreshed ?? 0)
            };
          });
        }
      });
    }
  });
}
