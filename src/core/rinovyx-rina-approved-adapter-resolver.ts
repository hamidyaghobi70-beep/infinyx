import { randomUUID } from "node:crypto";
import type {
  RinovyxRinaProspectAdapter,
  RinovyxRinaProspectMode
} from "./rinovyx-rina-prospect-discovery.js";
import type { RinovyxRinaLeadSignal } from "./rinovyx-rina-lead-scoring.js";

export type RinovyxRinaApprovedSource =
  | "instagram" | "facebook" | "tiktok" | "telegram" | "linkedin" | "web";

export interface RinovyxRinaApprovedSourceConfig {
  readonly source: RinovyxRinaApprovedSource;
  readonly supportedModes: readonly RinovyxRinaProspectMode[];
  readonly approvalReference: string;
  readonly approvalExpiresAt: string | null;
  readonly secretReferenceName: string | null;
  readonly maxResults: number;
  readonly configRevision: number;
}

export interface RinovyxRinaSourceUsagePort {
  listEligibleSources(): Promise<readonly RinovyxRinaApprovedSourceConfig[]>;
  reserveUsage(input: {
    readonly source: RinovyxRinaApprovedSource;
    readonly tenantId: string;
    readonly subjectId: string;
    readonly mode: RinovyxRinaProspectMode;
    readonly requestId: string;
  }): Promise<boolean>;
  recordOutcome(input: {
    readonly source: RinovyxRinaApprovedSource;
    readonly tenantId: string;
    readonly subjectId: string;
    readonly mode: RinovyxRinaProspectMode;
    readonly requestId: string;
    readonly outcome: "succeeded" | "failed";
    readonly resultCount: number;
  }): Promise<void>;
}

export interface RinovyxRinaProviderFactory {
  create(input: {
    readonly source: RinovyxRinaApprovedSource;
    readonly credential: string | null;
    readonly approvalReference: string;
    readonly configRevision: number;
  }): {
    discover(input: {
      readonly mode: RinovyxRinaProspectMode;
      readonly query: string;
      readonly category: string;
      readonly limit: number;
      readonly signal: AbortSignal;
    }): Promise<readonly RinovyxRinaLeadSignal[]>;
  };
}

export interface RinovyxRinaSecretResolver {
  resolve(referenceName: string): Promise<string | null>;
}

const MODES = new Set<RinovyxRinaProspectMode>(["related_pages", "buyer_intent"]);
const SOURCES = new Set<RinovyxRinaApprovedSource>([
  "instagram", "facebook", "tiktok", "telegram", "linkedin", "web"
]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function validScope(scope: { readonly tenantId: string; readonly subjectId: string }): boolean {
  return typeof scope?.tenantId === "string" && scope.tenantId.trim().length > 0 &&
    scope.tenantId.length <= 256 && !/[\u0000-\u001f\u007f-\u009f]/u.test(scope.tenantId) &&
    UUID.test(scope.subjectId);
}

/**
 * Resolves approved registry entries into seller-scoped discovery adapters.
 * Every provider call reserves a durable source/tenant quota and updates source/seller retry state before or after execution
 * and appends exactly one success/failure outcome. Credentials remain in the
 * injected secret resolver and are never copied into registry rows or logs.
 */
export function createRinovyxRinaApprovedAdapterResolver(input: {
  readonly registry: RinovyxRinaSourceUsagePort;
  readonly secretResolver: RinovyxRinaSecretResolver;
  readonly factories: Readonly<Partial<Record<RinovyxRinaApprovedSource, RinovyxRinaProviderFactory>>>;
}) {
  if (!input?.registry || typeof input.registry.listEligibleSources !== "function" ||
      typeof input.registry.reserveUsage !== "function" ||
      typeof input.registry.recordOutcome !== "function" ||
      !input.secretResolver || typeof input.secretResolver.resolve !== "function" ||
      !input.factories || typeof input.factories !== "object") {
    throw new TypeError("Rina approved-source resolver dependencies are required.");
  }

  return Object.freeze({
    async getApprovedAdapters(scope: {
      readonly tenantId: string;
      readonly subjectId: string;
    }): Promise<readonly RinovyxRinaProspectAdapter[]> {
      if (!validScope(scope)) throw new TypeError("Rina approved-source seller scope is invalid.");
      const rawEntries: unknown = await input.registry.listEligibleSources();
      if (!Array.isArray(rawEntries) || rawEntries.length > 6) {
        throw new TypeError("Rina source registry exceeded its bounded source count.");
      }
      const entries = rawEntries as readonly RinovyxRinaApprovedSourceConfig[];
      const adapters: RinovyxRinaProspectAdapter[] = [];
      const seen = new Set<RinovyxRinaApprovedSource>();

      for (const entry of entries) {
        if (!entry || typeof entry !== "object") continue;
        const source = entry.source;
        const modes = entry.supportedModes as readonly RinovyxRinaProspectMode[];
        if (!SOURCES.has(source) || seen.has(source) ||
            !Array.isArray(modes) || modes.length < 1 ||
            modes.length > 2 || modes.some((mode: RinovyxRinaProspectMode) => !MODES.has(mode)) ||
            new Set(modes).size !== modes.length ||
            typeof entry.approvalReference !== "string" || !entry.approvalReference.trim() ||
            entry.approvalReference.length > 200 ||
            !Number.isSafeInteger(entry.maxResults) || entry.maxResults < 1 || entry.maxResults > 25 ||
            !Number.isSafeInteger(entry.configRevision) || entry.configRevision < 1) continue;
        seen.add(source);

        const factory = input.factories[source];
        if (!factory || typeof factory.create !== "function") continue;

        let credential: string | null = null;
        if (entry.secretReferenceName !== null) {
          if (!/^RINOVYX_RINA_SECRET_[A-Z0-9_]{1,140}$/u.test(entry.secretReferenceName)) continue;
          try {
            credential = await input.secretResolver.resolve(entry.secretReferenceName);
          } catch {
            continue;
          }
          if (typeof credential !== "string" || credential.length === 0 || credential.length > 16_384) continue;
        }

        let provider: ReturnType<RinovyxRinaProviderFactory["create"]>;
        try {
          provider = factory.create({
            source: entry.source,
            credential,
            approvalReference: entry.approvalReference,
            configRevision: entry.configRevision
          });
        } catch {
          continue;
        }
        if (!provider || typeof provider.discover !== "function") continue;

        const authorization = {
          businessUseApproved: true as const,
          approvalReference: entry.approvalReference,
          ...(entry.approvalExpiresAt ? { expiresAt: entry.approvalExpiresAt } : {})
        };

        adapters.push(Object.freeze({
          source: entry.source,
          enabled: true,
          authorization: Object.freeze(authorization),
          supportedModes: Object.freeze([...modes]),
          maxResults: entry.maxResults,
          discover: async (request: {
            readonly mode: RinovyxRinaProspectMode;
            readonly query: string;
            readonly category: string;
            readonly limit: number;
            readonly signal: AbortSignal;
          }): Promise<readonly RinovyxRinaLeadSignal[]> => {
            if (!modes.includes(request.mode) ||
                !Number.isSafeInteger(request.limit) || request.limit < 1 ||
                request.limit > entry.maxResults) {
              throw new TypeError("Rina provider request exceeds its approved registry scope.");
            }
            if (!request.signal || typeof request.signal.aborted !== "boolean" ||
                typeof request.signal.addEventListener !== "function") {
              throw new TypeError("Rina provider cancellation signal is required.");
            }
            if (request.signal.aborted) {
              const error = new Error("Rina provider request was aborted before quota reservation.");
              error.name = "AbortError";
              throw error;
            }

            const requestId = randomUUID();
            const reserved = await input.registry.reserveUsage({
              source: entry.source,
              tenantId: scope.tenantId,
              subjectId: scope.subjectId,
              mode: request.mode,
              requestId
            });
            if (!reserved) throw new Error("Rina source daily quota is exhausted or no longer approved.");
            if (request.signal.aborted) {
              try {
                await input.registry.recordOutcome({
                  source: entry.source,
                  tenantId: scope.tenantId,
                  subjectId: scope.subjectId,
                  mode: request.mode,
                  requestId,
                  outcome: "failed",
                  resultCount: 0
                });
              } catch {
                // The durable reservation remains consumed if outcome recording fails.
              }
              const error = new Error("Rina provider request was aborted after quota reservation.");
              error.name = "AbortError";
              throw error;
            }

            let rows: readonly RinovyxRinaLeadSignal[];
            try {
              rows = await provider.discover(request);
            } catch (error) {
              try {
                await input.registry.recordOutcome({
                  source: entry.source,
                  tenantId: scope.tenantId,
                  subjectId: scope.subjectId,
                  mode: request.mode,
                  requestId,
                  outcome: "failed",
                  resultCount: 0
                });
              } catch {
                // The durable reservation remains consumed if outcome recording fails.
              }
              throw error;
            }

            if (request.signal.aborted) {
              try {
                await input.registry.recordOutcome({
                  source: entry.source,
                  tenantId: scope.tenantId,
                  subjectId: scope.subjectId,
                  mode: request.mode,
                  requestId,
                  outcome: "failed",
                  resultCount: 0
                });
              } catch {
                // The durable reservation remains consumed if outcome recording fails.
              }
              const error = new Error("Rina provider request was aborted before results could be accepted.");
              error.name = "AbortError";
              throw error;
            }

            if (!Array.isArray(rows) || rows.length > request.limit ||
                rows.some(row => !row || row.source !== entry.source)) {
              try {
                await input.registry.recordOutcome({
                  source: entry.source,
                  tenantId: scope.tenantId,
                  subjectId: scope.subjectId,
                  mode: request.mode,
                  requestId,
                  outcome: "failed",
                  resultCount: 0
                });
              } catch {
                // The durable reservation remains consumed if outcome recording fails.
              }
              throw new TypeError("Rina provider returned an invalid or over-limit result set.");
            }

            await input.registry.recordOutcome({
              source: entry.source,
              tenantId: scope.tenantId,
              subjectId: scope.subjectId,
              mode: request.mode,
              requestId,
              outcome: "succeeded",
              resultCount: rows.length
            });
            return rows;
          }
        }));
      }

      return Object.freeze(adapters);
    }
  });
}
