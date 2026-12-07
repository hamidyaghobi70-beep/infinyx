import {
  DiscoveryProviderDisabledError,
  type AcquisitionRunResult,
  type DiscoveredProspect,
  type ProspectAnalysisPort,
  type ProspectDiscoveryPort,
  type RankedProspect,
  type StoreAcquisitionProfile
} from "./contracts.js";
import { scoreProspect } from "./scoring.js";

const MAX_DISCOVERY_LIMIT = 100;

function isInstagramProfileUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      (url.hostname === "instagram.com" || url.hostname === "www.instagram.com") &&
      url.username.length === 0 && url.password.length === 0;
  } catch {
    return false;
  }
}

function validCandidate(candidate: DiscoveredProspect): boolean {
  return typeof candidate.sourceId === "string" &&
    candidate.sourceId.trim().length > 0 &&
    candidate.sourceId.length <= 256 &&
    candidate.source === "instagram" &&
    isInstagramProfileUrl(candidate.profileUrl) &&
    Number.isFinite(Date.parse(candidate.observedAt)) &&
    Array.isArray(candidate.signals);
}

function deduplicate(candidates: readonly DiscoveredProspect[]): DiscoveredProspect[] {
  const unique = new Map<string, DiscoveredProspect>();
  for (const candidate of candidates) {
    if (!validCandidate(candidate)) continue;
    const key = candidate.source + ":" + candidate.sourceId.trim().toLowerCase();
    if (!unique.has(key)) unique.set(key, candidate);
  }
  return [...unique.values()];
}

/**
 * Coordinates discovery and qualification only. It never sends messages,
 * follows accounts, creates customer records, or changes tenant data.
 */
export class CustomerAcquisitionEngine {
  constructor(
    private readonly discovery: ProspectDiscoveryPort,
    private readonly analysis: ProspectAnalysisPort
  ) {}

  async run(
    profile: StoreAcquisitionProfile,
    options: { readonly limit?: number; readonly signal?: AbortSignal; readonly deadlineAt?: number } = {}
  ): Promise<AcquisitionRunResult> {
    if (!profile.tenantId.trim() || profile.products.length === 0) {
      throw new TypeError("A tenant and at least one active product are required.");
    }
    const limit = options.limit ?? 30;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_DISCOVERY_LIMIT) {
      throw new RangeError("Discovery limit is outside the permitted range.");
    }
    const signal = options.signal ?? new AbortController().signal;
    const deadlineAt = options.deadlineAt ?? Date.now() + 30_000;
    if (!Number.isFinite(deadlineAt) || deadlineAt <= Date.now()) {
      throw new RangeError("Acquisition deadline must be in the future.");
    }
    if (signal.aborted) {
      return { status: "cancelled", discoveredCount: 0, rankedCount: 0, prospects: [] };
    }

    let discovered: readonly DiscoveredProspect[];
    try {
      discovered = await this.discovery.discover({ profile, limit, signal, deadlineAt });
    } catch (error) {
      if (signal.aborted) {
        return { status: "cancelled", discoveredCount: 0, rankedCount: 0, prospects: [] };
      }
      if (error instanceof DiscoveryProviderDisabledError) {
        return { status: "source_unavailable", discoveredCount: 0, rankedCount: 0, prospects: [] };
      }
      throw error;
    }

    if (signal.aborted) {
      return { status: "cancelled", discoveredCount: discovered.length, rankedCount: 0, prospects: [] };
    }

    const unique = deduplicate(discovered).slice(0, limit);
    const ranked: RankedProspect[] = [];
    for (const prospect of unique) {
      if (signal.aborted || Date.now() >= deadlineAt) break;
      const assessment = await this.analysis.assess({
        profile,
        prospect,
        signal,
        deadlineAt
      });
      if (signal.aborted) break;
      const result = scoreProspect(
        profile,
        prospect,
        assessment?.score,
        assessment?.reasonCodes ?? []
      );
      ranked.push({
        sourceId: prospect.sourceId,
        source: prospect.source,
        profileUrl: prospect.profileUrl,
        ...(prospect.displayName === undefined ? {} : { displayName: prospect.displayName }),
        score: result.score,
        disposition: result.disposition,
        reasonCodes: result.reasonCodes,
        observedAt: prospect.observedAt
      });
    }

    ranked.sort((left, right) => right.score - left.score || left.sourceId.localeCompare(right.sourceId));
    return {
      status: signal.aborted ? "cancelled" : "completed",
      discoveredCount: discovered.length,
      rankedCount: ranked.length,
      prospects: ranked
    };
  }
}
