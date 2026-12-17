import { rankRinovyxRinaLeads, type RinovyxRinaLeadAssessment, type RinovyxRinaLeadSignal, type RinovyxRinaLeadSource } from "./rinovyx-rina-lead-scoring.js";

export interface RinovyxRinaLeadSourceAdapter {
  readonly source: RinovyxRinaLeadSource;
  readonly enabled: boolean;
  discover(input: { readonly query: string; readonly category: string; readonly limit: number; readonly signal: AbortSignal }): Promise<readonly RinovyxRinaLeadSignal[]>;
}

export interface RinovyxRinaLeadDiscoveryResult {
  readonly status: "completed" | "partial" | "no_sources";
  readonly sourcesQueried: number;
  readonly sourcesUnavailable: readonly RinovyxRinaLeadSource[];
  readonly candidates: readonly { readonly signal: RinovyxRinaLeadSignal; readonly assessment: RinovyxRinaLeadAssessment }[];
}

/**
 * Fan-out coordinator for separately authorized platform connectors.
 * It never scrapes, logs in as a user, contacts prospects, or treats a lead
 * as a customer. Connectors must enforce their platform permissions.
 */
export async function discoverRinovyxRinaLeads(input: {
  readonly adapters: readonly RinovyxRinaLeadSourceAdapter[];
  readonly query: string;
  readonly category: string;
  readonly limitPerSource?: number;
  readonly timeoutMs?: number;
  readonly now?: Date;
}): Promise<RinovyxRinaLeadDiscoveryResult> {
  const query = input.query.normalize("NFC").trim();
  const category = input.category.normalize("NFC").trim();
  if (!query || query.length > 160 || !category || category.length > 80) throw new TypeError("A bounded query and category are required.");
  const adapters = input.adapters.filter(adapter => adapter && adapter.enabled && typeof adapter.discover === "function");
  if (adapters.length === 0) return Object.freeze({ status: "no_sources", sourcesQueried: 0, sourcesUnavailable: Object.freeze([]), candidates: Object.freeze([]) });
  const limit = Number.isSafeInteger(input.limitPerSource) ? Math.max(1, Math.min(25, input.limitPerSource!)) : 10;
  const timeoutMs = Number.isSafeInteger(input.timeoutMs) ? Math.max(250, Math.min(15_000, input.timeoutMs!)) : 5_000;
  const settled = await Promise.all(adapters.map(async adapter => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const rows = await Promise.race([
        adapter.discover({ query, category, limit, signal: controller.signal }),
        new Promise<never>((_, reject) => controller.signal.addEventListener("abort", () => reject(new Error("source_timeout")), { once: true }))
      ]);
      return { source: adapter.source, rows: rows.slice(0, limit), unavailable: false as const };
    } catch { return { source: adapter.source, rows: [] as readonly RinovyxRinaLeadSignal[], unavailable: true as const }; }
    finally { clearTimeout(timer); controller.abort(); }
  }));
  const candidates = settled.flatMap(result => result.rows.filter(row => row.source === result.source && row.sourceAllowsBusinessUse));
  const ranked = rankRinovyxRinaLeads(candidates, input.now ?? new Date());
  const unavailable = settled.filter(result => result.unavailable).map(result => result.source);
  return Object.freeze({ status: unavailable.length === 0 ? "completed" : candidates.length > 0 ? "partial" : "partial", sourcesQueried: adapters.length, sourcesUnavailable: Object.freeze(unavailable), candidates: ranked });
}
