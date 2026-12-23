import {
  discoverRinovyxRinaProspects,
  type RinovyxRinaProspectAdapter,
  type RinovyxRinaProspectResult
} from "./rinovyx-rina-prospect-discovery.js";

export interface RinovyxRinaProspectQueuePort {
  ingest(
    scope: { readonly tenantId: string; readonly subjectId: string },
    signals: readonly import("./rinovyx-rina-lead-scoring.js").RinovyxRinaLeadSignal[]
  ): Promise<{ readonly inserted: number; readonly refreshed: number }>;
}

/**
 * Worker entry point for the two prospecting tracks. It persists only candidates
 * already qualified for seller review; queue authorization/RLS remains the
 * persistence boundary. No HTTP request or prospect contact is performed here.
 */
export async function runRinovyxRinaProspectPipeline(input: {
  readonly tenantId: string;
  readonly subjectId: string;
  readonly query: string;
  readonly category: string;
  readonly adapters: readonly RinovyxRinaProspectAdapter[];
  readonly queue: RinovyxRinaProspectQueuePort;
  readonly now?: Date;
}): Promise<{
  readonly tracks: readonly RinovyxRinaProspectResult[];
  readonly persistence: { readonly inserted: number; readonly refreshed: number };
}> {
  if (!input.tenantId?.trim() || !input.subjectId?.trim() || !input.queue ||
      typeof input.queue.ingest !== "function") {
    throw new TypeError("An authenticated seller scope and durable Rina lead queue are required.");
  }
  const tracks = await discoverRinovyxRinaProspects({
    adapters: input.adapters,
    query: input.query,
    category: input.category,
    ...(input.now ? { now: input.now } : {})
  });
  const eligible = tracks.flatMap(track => track.candidates
    .filter(candidate => candidate.assessment.eligibleForSellerReview)
    .map(candidate => candidate.signal));
  const persistence = eligible.length === 0
    ? { inserted: 0, refreshed: 0 }
    : await input.queue.ingest(
        { tenantId: input.tenantId, subjectId: input.subjectId },
        eligible
      );
  return Object.freeze({ tracks, persistence: Object.freeze(persistence) });
}
