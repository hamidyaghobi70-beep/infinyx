import { rankRinovyxRinaLeads, type RinovyxRinaLeadAssessment, type RinovyxRinaLeadSignal, type RinovyxRinaLeadSource } from "./rinovyx-rina-lead-scoring.js";

export type RinovyxRinaProspectMode = "related_pages" | "buyer_intent";

export interface RinovyxRinaProspectAdapter {
  readonly source: RinovyxRinaLeadSource;
  readonly enabled: boolean;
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

/**
 * Runs the two independent Rina prospecting tracks. This is a provider-neutral
 * orchestration boundary: it never scrapes, accesses private accounts, sends
 * messages, or upgrades a prospect into a customer.
 */
export async function discoverRinovyxRinaProspects(input: {
  readonly adapters: readonly RinovyxRinaProspectAdapter[];
  readonly query: string;
  readonly category: string;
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
  const enabled = input.adapters.filter(adapter => adapter && adapter.enabled === true &&
    typeof adapter.discover === "function");
  const unique = [...new Map(enabled.map(adapter => [adapter.source, adapter])).values()];
  const limit = Number.isSafeInteger(input.limitPerSource)
    ? Math.max(1, Math.min(25, input.limitPerSource!)) : 10;
  const timeoutMs = Number.isSafeInteger(input.timeoutMs)
    ? Math.max(250, Math.min(15_000, input.timeoutMs!)) : 5_000;

  return Promise.all(MODES.map(async mode => {
    if (unique.length === 0) return Object.freeze({
      mode, status: "no_sources" as const, sourcesQueried: 0,
      sourcesUnavailable: Object.freeze([]), candidates: Object.freeze([])
    });
    const settled = await Promise.all(unique.map(async adapter => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const rows = await Promise.race([
          adapter.discover({ mode, query, category, limit, signal: controller.signal }),
          new Promise<never>((_, reject) => controller.signal.addEventListener(
            "abort", () => reject(new Error("source_timeout")), { once: true }
          ))
        ]);
        if (!Array.isArray(rows)) throw new TypeError("Source returned an invalid prospect result.");
        return { source: adapter.source, rows: rows.slice(0, limit), unavailable: false as const };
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
    const ranked = rankRinovyxRinaLeads(candidates, input.now ?? new Date());
    const unavailable = settled.filter(result => result.unavailable).map(result => result.source);
    return Object.freeze({
      mode,
      status: unavailable.length === 0 ? "completed" as const : "partial" as const,
      sourcesQueried: unique.length,
      sourcesUnavailable: Object.freeze(unavailable),
      candidates: ranked
    });
  }));
}
