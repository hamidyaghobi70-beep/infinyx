/**
 * Deterministic marketing intelligence primitives for RINOVYX V1.
 *
 * This module makes strategy selection, funnel reporting, and experiment decisions
 * explicit and testable. It does not infer causality,
 * create customer identities, publish content, or mutate campaign settings.
 */

export type MarketingChannel = "instagram" | "website" | "referral" | "offline";
import type { FunnelEventType } from "./rinovyx-marketing-analytics.js";


export {
  summarizeMarketingFunnel,
  evaluateMarketingExperiment
} from "./rinovyx-marketing-analytics.js";
export type {
  FunnelEventType,
  MarketingFunnelEvent,
  FunnelSummary,
  VariantPerformance,
  ExperimentDecision
} from "./rinovyx-marketing-analytics.js";
