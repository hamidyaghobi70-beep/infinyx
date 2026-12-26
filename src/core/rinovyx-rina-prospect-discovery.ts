import { rankRinovyxRinaLeads, type RinovyxRinaLeadAssessment, type RinovyxRinaLeadSignal, type RinovyxRinaLeadSource } from "./rinovyx-rina-lead-scoring.js";

export type RinovyxRinaProspectMode = "related_pages" | "buyer_intent";

export interface RinovyxRinaProspectAdapter {
  readonly source: RinovyxRinaLeadSource;
  readonly enabled: boolean;
  /** Server-side evidence that this connector was reviewed and approved for commercial use. */
  readonly authorization: {
    readonly businessUseApproved: boolean;
    readonly approvalReference: string;
    readonly expiresAt?: string;
  };
  readonly supportedModes: readonly RinovyxRinaProspectMode[];
  readonly maxResults: number;
  discover(input: {
    readonly mode: RinovyxRinaProspectMode;
    readonly query: string;
    readonly category: string;
    readonly limit: number;
    readonly signal: AbortSignal;
  }): Promise<readonly RinovyxRinaLeadSignal[]>;
}

export interface RinovyxRinaProspectResult {
  readonly mode: RinovyxRinaProspectMode;
  readonly status: "completed" | "partial" | "no_sources";
  readonly sourcesQueried: number;
  readonly sourcesUnavailable: readonly RinovyxRinaLeadSource[];
  readonly candidates: readonly {
    readonly signal: RinovyxRinaLeadSignal;
    readonly assessment: RinovyxRinaLeadAssessment;
  }[];
}

const MODES: readonly RinovyxRinaProspectMode[] = ["related_pages", "buyer_intent"];

function hasApprovedConnector(adapter: RinovyxRinaProspectAdapter, now: Date): boolean {
  if (!adapter || adapter.enabled !== true || typeof adapter.discover !== "function" ||
      !adapter.authorization || adapter.authorization.businessUseApproved !== true ||
      typeof adapter.authorization.approvalReference !== "string" ||
      !adapter.authorization.approvalReference.trim() ||
      adapter.authorization.approvalReference.length > 200 ||
      !Array.isArray(adapter.supportedModes) ||
      !adapter.supportedModes.some(mode => MODES.includes(mode)) ||
      !Number.isSafeInteger(adapter.maxResults) || adapter.maxResults < 1 || adapter.maxResults > 25) return false;
  if (adapter.authorization.expiresAt !== undefined) {
    const expiry = Date.parse(adapter.authorization.expiresAt);
    if (!Number.isFinite(expiry) || expiry <= now.getTime()) return false;
  }
  return true;
}

/**
 * Runs the two independent Rina prospecting tracks. This is a provider-neutral
 * orchestration boundary: it never scrapes, accesses private accounts, sends
 * messages, or upgrades a prospect into a customer.
 */
export async function discoverRinovyxRinaProspects(input: {
  readonly adapters: readonly RinovyxRinaProspectAdapter[];
  readonly query: string;
  readonly category: string;
  readonly modes?: readonly RinovyxRinaProspectMode[];
  readonly limitPerSource?: number;
  readonly timeoutMs?: number;
  readonly now?: Date;
}): Promise<readonly RinovyxRinaProspectResult[]> {
  const query = input.query.normalize("NFC").trim();
  const category = input.category.normalize("NFC").trim();
  if (!query || query.length > 160 || !category || category.length > 80) {
    throw new TypeError("A bounded seller query and product category are required.");
  }
  if (!Array.isArray(input.adapters) || input.adapters.length > 7) {
    throw new TypeError("The prospect source adapter list exceeds the configured limit.");
  }
  const now = input.now ?? new Date();
  if (!Number.isFinite(now.getTime())) throw new TypeError("A valid discovery clock is required.");
  const approved = input.adapters.filter((adapter): adapter is RinovyxRinaProspectAdapter =>
    hasApprovedConnector(adapter, now));
  const unique = [...new Map(approved.map(adapter => [adapter.source, adapter])).values()];
  const requestedModes = input.modes ?? MODES;
  if (!Array.isArray(requestedModes) || requestedModes.length < 1 || requestedModes.length > MODES.length ||
      requestedModes.some(mode => !MODES.includes(mode)) || new Set(requestedModes).size !== requestedModes.length) {
    throw new TypeError("The requested prospect discovery modes are invalid.");
  }
  const requestedLimit = Number.isSafeInteger(input.limitPerSource)
    ? Math.max(1, Math.min(25, input.limitPerSource!)) : 10;
  const timeoutMs = Number.isSafeInteger(input.timeoutMs)
    ? Math.max(250, Math.min(15_000, input.timeoutMs!)) : 5_000;

  return Promise.all(requestedModes.map(async mode => {
    const supporting = unique.filter(adapter => adapter.supportedModes.includes(mode));
    if (supporting.length === 0) return Object.freeze({
      mode, status: "no_sources" as const, sourcesQueried: 0,
      sourcesUnavailable: Object.freeze([]), candidates: Object.freeze([])
    });
    const settled = await Promise.all(supporting.map(async adapter => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const rows = await Promise.race([
          adapter.discover({
            mode, query, category,
            limit: Math.min(requestedLimit, adapter.maxResults),
            signal: controller.signal
          }),
          new Promise<never>((_, reject) => controller.signal.addEventListener(
            "abort", () => reject(new Error("source_timeout")), { once: true }
          ))
        ]);
        if (!Array.isArray(rows)) throw new TypeError("Source returned an invalid prospect result.");
        return { source: adapter.source, rows: rows.slice(0, Math.min(requestedLimit, adapter.maxResults)), unavailable: false as const };
      } catch {
        return { source: adapter.source, rows: [] as readonly RinovyxRinaLeadSignal[], unavailable: true as const };
      } finally {
        clearTimeout(timer);
        controller.abort();
      }
    }));
    const candidates = settled.flatMap(result => result.rows.filter(signal =>
      signal && typeof signal === "object" && signal.source === result.source &&
      signal.sourceAllowsBusinessUse === true
    ));
    const ranked = rankRinovyxRinaLeads(candidates, now);
    const unavailable = settled.filter(result => result.unavailable).map(result => result.source);
    return Object.freeze({
      mode,
      status: unavailable.length === 0 ? "completed" as const : "partial" as const,
      sourcesQueried: supporting.length,
      sourcesUnavailable: Object.freeze(unavailable),
      candidates: ranked
    });
  }));
}
