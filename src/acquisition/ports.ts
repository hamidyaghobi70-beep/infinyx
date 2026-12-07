import {
  DiscoveryProviderDisabledError,
  type AiProspectAssessment,
  type DiscoveryRequest,
  type ProspectAnalysisPort,
  type ProspectAnalysisRequest,
  type ProspectDiscoveryPort
} from "./contracts.js";

/**
 * Safe default until Meta app review, permissions, and a permitted use case
 * have been verified. This adapter does not scrape Instagram or access accounts.
 */
export class DisabledInstagramDiscoveryPort implements ProspectDiscoveryPort {
  async discover(_request: DiscoveryRequest): Promise<never> {
    throw new DiscoveryProviderDisabledError();
  }
}

/** Zero-cost deterministic scoring remains available when no AI model is configured. */
export class DisabledProspectAnalysisPort implements ProspectAnalysisPort {
  async assess(_request: ProspectAnalysisRequest): Promise<AiProspectAssessment | null> {
    return null;
  }
}
