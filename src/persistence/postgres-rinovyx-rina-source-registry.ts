import type { PostgresPoolLike } from "./postgres-pool-adapter.js";
import type { RinovyxRinaProspectMode } from "../core/rinovyx-rina-prospect-discovery.js";

export type RinovyxRinaRegisteredSource =
  | "instagram" | "facebook" | "tiktok" | "telegram" | "linkedin" | "web";

export interface RinovyxRinaSourceRegistryEntry {
  readonly source: RinovyxRinaRegisteredSource;
  readonly supportedModes: readonly RinovyxRinaProspectMode[];
  readonly approvalReference: string;
  readonly approvalExpiresAt: string | null;
  readonly secretReferenceName: string | null;
  readonly maxResults: number;
  readonly globalDailyRequestLimit: number;
  readonly tenantDailyRequestLimit: number;
  readonly healthState: "healthy";
  readonly configRevision: number;
}

const SOURCES = new Set<RinovyxRinaRegisteredSource>([
  "instagram", "facebook", "tiktok", "telegram", "linkedin", "web"
]);
const MODES = new Set<RinovyxRinaProspectMode>(["related_pages", "buyer_intent"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export class RinovyxRinaWorkerIdentityError extends Error {
  constructor() {
    super("Rina worker database identity verification failed.");
    this.name = "RinovyxRinaWorkerIdentityError";
  }
}

function validTenantId(value: string): boolean {
  return typeof value === "string" && value.trim().length > 0 &&
    value.length <= 256 && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
}

/**
 * Control-plane adapter for a separately provisioned worker pool.
 * It never accepts an authenticated seller principal and verifies current_user
 * on every transaction before invoking worker-only database functions.
 */
export function createPostgresRinovyxRinaSourceRegistry(input: {
  readonly pool: PostgresPoolLike;
  readonly expectedDatabaseRole: string;
}) {
  if (!input?.pool || typeof input.expectedDatabaseRole !== "string" ||
      !/^[a-z][a-z0-9_]{2,62}$/u.test(input.expectedDatabaseRole)) {
    throw new TypeError("A dedicated Rina worker pool and database role are required.");
  }

  async function withWorkerTransaction<Result>(
    work: (client: Awaited<ReturnType<PostgresPoolLike["connect"]>>) => Promise<Result>
  ): Promise<Result> {
    const client = await input.pool.connect();
    let open = false;
    let destroy = false;
    try {
      await client.query("BEGIN");
      open = true;
      const identity = await client.query<{ role_name: string }>(
        "SELECT current_user AS role_name"
      );
      if (identity.rows[0]?.role_name !== input.expectedDatabaseRole) {
        throw new RinovyxRinaWorkerIdentityError();
      }
      await client.query("SELECT set_config('statement_timeout', '5000', true)");
      await client.query("SELECT set_config('lock_timeout', '1500', true)");
      const result = await work(client);
      await client.query("COMMIT");
      open = false;
      return result;
    } catch (error) {
      if (!open) destroy = true;
      if (open) {
        try {
          await client.query("ROLLBACK");
        } catch {
          destroy = true;
        }
      }
      if (error instanceof RinovyxRinaWorkerIdentityError) destroy = true;
      throw error;
    } finally {
      client.release(destroy ? new Error("Discarding Rina worker database connection.") : undefined);
    }
  }

  return Object.freeze({
    async listEligibleSources(): Promise<readonly RinovyxRinaSourceRegistryEntry[]> {
      return withWorkerTransaction(async client => {
        const result = await client.query<{
          source_key: RinovyxRinaRegisteredSource;
          allowed_modes: RinovyxRinaProspectMode[];
          approval_reference: string;
          approval_expires_at: string | null;
          secret_reference_name: string | null;
          max_results_per_request: number;
          global_daily_request_limit: number;
          tenant_daily_request_limit: number;
          config_revision: number;
        }>(
          `SELECT source_key, allowed_modes, approval_reference,
                  approval_expires_at::text, secret_reference_name,
                  max_results_per_request, global_daily_request_limit,
                  tenant_daily_request_limit, config_revision
             FROM public.rinovyx_rina_prospect_sources
            WHERE enabled = true AND health_state = 'healthy'
              AND (approval_expires_at IS NULL OR approval_expires_at > clock_timestamp())
            ORDER BY source_key ASC`
        );
        return Object.freeze(result.rows.flatMap(row => {
          if (!SOURCES.has(row.source_key) || !Array.isArray(row.allowed_modes) ||
              row.allowed_modes.length < 1 || row.allowed_modes.length > 2 ||
              row.allowed_modes.some(mode => !MODES.has(mode)) ||
              new Set(row.allowed_modes).size !== row.allowed_modes.length ||
              typeof row.approval_reference !== "string" ||
              !row.approval_reference.trim() || row.approval_reference.length > 200 ||
              (row.secret_reference_name !== null &&
                (typeof row.secret_reference_name !== "string" ||
                 !/^RINOVYX_RINA_SECRET_[A-Z0-9_]{1,140}$/u.test(row.secret_reference_name))) ||
              !Number.isSafeInteger(row.max_results_per_request) ||
              row.max_results_per_request < 1 || row.max_results_per_request > 25 ||
              !Number.isSafeInteger(row.global_daily_request_limit) ||
              !Number.isSafeInteger(row.tenant_daily_request_limit) ||
              row.tenant_daily_request_limit < 1 ||
              row.tenant_daily_request_limit > row.global_daily_request_limit ||
              !Number.isSafeInteger(row.config_revision) || row.config_revision < 1) return [];
          return [Object.freeze({
            source: row.source_key,
            supportedModes: Object.freeze([...row.allowed_modes]),
            approvalReference: row.approval_reference,
            approvalExpiresAt: row.approval_expires_at,
            secretReferenceName: row.secret_reference_name,
            maxResults: row.max_results_per_request,
            globalDailyRequestLimit: row.global_daily_request_limit,
            tenantDailyRequestLimit: row.tenant_daily_request_limit,
            healthState: "healthy" as const,
            configRevision: row.config_revision
          })];
        }));
      });
    },

    async reserveUsage(input: {
      readonly source: RinovyxRinaRegisteredSource;
      readonly tenantId: string;
      readonly subjectId: string;
      readonly mode: RinovyxRinaProspectMode;
      readonly requestId: string;
    }): Promise<boolean> {
      if (!input || !SOURCES.has(input.source) || !validTenantId(input.tenantId) || !UUID.test(input.subjectId) ||
          !MODES.has(input.mode) || !UUID.test(input.requestId)) {
        throw new TypeError("Rina source usage reservation is invalid.");
      }
      return withWorkerTransaction(async client => {
        const result = await client.query<{ reserved: boolean }>(
          "SELECT public.reserve_rinovyx_rina_prospect_source_usage_with_retry($1,$2,$3,$4,$5::uuid) AS reserved",
          [input.source, input.tenantId, input.subjectId, input.mode, input.requestId]
        );
        return result.rows[0]?.reserved === true;
      });
    },

    async recordOutcome(input: {
      readonly source: RinovyxRinaRegisteredSource;
      readonly tenantId: string;
      readonly subjectId: string;
      readonly mode: RinovyxRinaProspectMode;
      readonly requestId: string;
      readonly outcome: "succeeded" | "failed";
      readonly resultCount: number;
    }): Promise<void> {
      if (!input || !SOURCES.has(input.source) || !validTenantId(input.tenantId) || !UUID.test(input.subjectId) ||
          !MODES.has(input.mode) || !UUID.test(input.requestId) ||
          !["succeeded", "failed"].includes(input.outcome) ||
          !Number.isSafeInteger(input.resultCount) || input.resultCount < 0 ||
          input.resultCount > 25 || (input.outcome === "failed" && input.resultCount !== 0)) {
        throw new TypeError("Rina source usage outcome is invalid.");
      }
      await withWorkerTransaction(async client => {
        await client.query(
          "SELECT public.record_rinovyx_rina_prospect_source_result_with_retry($1,$2,$3,$4,$5::uuid,$6,$7::smallint)",
          [input.source, input.tenantId, input.subjectId, input.mode, input.requestId, input.outcome, input.resultCount]
        );
      });
    }
  });
}
