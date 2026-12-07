export type AcquisitionSource = "instagram";

export interface AcquisitionProduct {
  readonly productId: string;
  readonly name: string;
  readonly description?: string;
  readonly keywords?: readonly string[];
}

export interface StoreAcquisitionProfile {
  readonly tenantId: string;
  readonly locale: "fa" | "en" | "ar";
  readonly products: readonly AcquisitionProduct[];
  readonly excludedTerms?: readonly string[];
  /** Optional product/category terms used only for official, authorized discovery. */
  readonly discoveryTerms?: readonly string[];
}

export type ProspectSignalKind =
  | "buying_intent"
  | "product_question"
  | "category_interest"
  | "engagement";

export interface ProspectSignal {
  readonly kind: ProspectSignalKind;
  readonly strength: 1 | 2 | 3;
}

export interface DiscoveredProspect {
  /** Stable identifier supplied by the approved source adapter; never a guessed identity. */
  readonly sourceId: string;
  readonly source: AcquisitionSource;
  readonly profileUrl: string;
  readonly displayName?: string;
  readonly publicBio?: string;
  readonly publicContent?: string;
  readonly language?: string;
  readonly observedAt: string;
  readonly signals: readonly ProspectSignal[];
}

export type ProspectDisposition = "qualified" | "review" | "discarded";

export interface RankedProspect {
  readonly sourceId: string;
  readonly source: AcquisitionSource;
  readonly profileUrl: string;
  readonly displayName?: string;
  readonly score: number;
  readonly disposition: ProspectDisposition;
  readonly reasonCodes: readonly string[];
  readonly observedAt: string;
}

export interface DiscoveryRequest {
  readonly profile: StoreAcquisitionProfile;
  readonly limit: number;
  readonly signal: AbortSignal;
  readonly deadlineAt: number;
}

export interface ProspectDiscoveryPort {
  discover(request: DiscoveryRequest): Promise<readonly DiscoveredProspect[]>;
}

export interface AiProspectAssessment {
  /** Relevance and purchase-intent assessment, bounded to 0..100. */
  readonly score: number;
  /** Short, non-sensitive reason codes; never return a message to send. */
  readonly reasonCodes: readonly string[];
}

export interface ProspectAnalysisRequest {
  readonly profile: StoreAcquisitionProfile;
  readonly prospect: DiscoveredProspect;
  readonly signal: AbortSignal;
  readonly deadlineAt: number;
}

export interface ProspectAnalysisPort {
  assess(request: ProspectAnalysisRequest): Promise<AiProspectAssessment | null>;
}

export interface AcquisitionRunResult {
  readonly status: "completed" | "source_unavailable" | "cancelled";
  readonly discoveredCount: number;
  readonly rankedCount: number;
  readonly prospects: readonly RankedProspect[];
}

export class DiscoveryProviderDisabledError extends Error {
  readonly code = "DISCOVERY_PROVIDER_DISABLED";

  constructor() {
    super("No approved Instagram discovery provider is configured.");
    this.name = "DiscoveryProviderDisabledError";
  }
}
