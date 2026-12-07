export { CustomerAcquisitionEngine } from "./acquisition-engine.js";
export { DisabledInstagramDiscoveryPort, DisabledProspectAnalysisPort } from "./ports.js";
export { MetaInstagramHashtagDiscoveryPort, InstagramDiscoveryProviderError, type MetaInstagramHashtagDiscoveryOptions } from "./meta-instagram-discovery.js";
export { ModelProspectAnalysisPort } from "./model-prospect-analysis.js";
export { PostgresOpportunityRepository } from "./postgres-opportunity-repository.js";
export { PostgresSalesFollowUpPort, SalesFollowUpCustomerNotFoundError } from "./postgres-sales-follow-up-port.js";
export { normalizeProspectText, scoreProspect } from "./scoring.js";
export {
  DiscoveryProviderDisabledError,
  type AcquisitionProduct,
  type AcquisitionRunResult,
  type AcquisitionSource,
  type AiProspectAssessment,
  type DiscoveredProspect,
  type DiscoveryRequest,
  type ProspectAnalysisPort,
  type ProspectAnalysisRequest,
  type ProspectDisposition,
  type ProspectDiscoveryPort,
  type ProspectSignal,
  type ProspectSignalKind,
  type RankedProspect,
  type StoreAcquisitionProfile
} from "./contracts.js";
