import {
  type RinovyxMarketingProductContext
} from "./rinovyx-marketing-engine.js";
import {
  buildMarketingStrategy,
  type MarketingStrategy
} from "./rinovyx-marketing-intelligence.js";
import {
  buildRinovyxProductEvidence,
  extractExplicitRinovyxSellerAttributes,
  type RinovyxProductEvidenceRecord
} from "./rinovyx-product-evidence.js";
import {
  RinovyxMarketingContentGenerator
} from "./rinovyx-marketing-content-generation.js";
import type { RinovyxMarketingLanguageProvider, RinovyxMarketingUsageGuard } from "./rinovyx-marketing-language-provider.js";
import {
  evaluateMarketingExperiment,
  summarizeMarketingFunnel,
  type ExperimentDecision,
  type FunnelSummary,
  type MarketingFunnelEvent,
  type VariantPerformance
} from "./rinovyx-marketing-analytics.js";
import {
  evaluateRinovyxLearningCandidate,
  type RinovyxLearningCandidate,
  type RinovyxLearningDecision,
  type RinovyxLearningEvidence
} from "./rinovyx-controlled-learning.js";

export interface RinovyxLocalAgentRequest {
  readonly agent: "marketing";
  readonly context: RinovyxMarketingProductContext;
  readonly sellerGoal?: "awareness" | "consideration" | "purchase_intent";
  /** Supplied only by the tenant-authorized API composition boundary. */
  readonly evidenceScope?: { readonly tenantId: string; readonly productId: string; readonly observedAt: string };
}

export type RinovyxLocalAgentResult = Awaited<ReturnType<RinovyxMarketingContentGenerator["generate"]>>["draft"] & {
  readonly marketingIntelligence: MarketingStrategy;
  readonly productEvidence: RinovyxProductEvidenceRecord | null;
  readonly contentGeneration: "local_rules" | "provider_assisted" | "safe_fallback";
};

/**
 * Central RINOVYX V1 orchestrator. It coordinates evidence, strategy and
 * content modules while analytics and controlled learning operate on their
 * separately authorized, versioned data contracts.
 */
export class RinovyxLocalAgentOrchestrator {
  private readonly contentGenerator: RinovyxMarketingContentGenerator;

  constructor(languageProvider: RinovyxMarketingLanguageProvider | null = null) {
    this.contentGenerator = new RinovyxMarketingContentGenerator(languageProvider);
  }

  async run(request: RinovyxLocalAgentRequest, usageGuard?: RinovyxMarketingUsageGuard): Promise<RinovyxLocalAgentResult> {
    if (!request || typeof request !== "object" || request.agent !== "marketing") {
      throw new TypeError("Only the RINOVYX Smart Marketing Agent is available.");
    }
    const productEvidence = request.evidenceScope
      ? buildRinovyxProductEvidence({
          tenantId: request.evidenceScope.tenantId,
          productId: request.evidenceScope.productId,
          category: request.context.productCategory ?? null,
          facts: [
            {
              key: "نام محصول",
              value: request.context.productName,
              source: "platform_record",
              sourceId: "product:" + request.evidenceScope.productId + ":name",
              verification: "system_verified",
              observedAt: request.evidenceScope.observedAt
            },
            ...(request.context.productCategory ? [{
              key: "دسته‌بندی",
              value: request.context.productCategory,
              source: "platform_record" as const,
              sourceId: "product:" + request.evidenceScope.productId + ":category",
              verification: "system_verified" as const,
              observedAt: request.evidenceScope.observedAt
            }] : []),
            {
              key: "قیمت ثبت‌شده",
              value: request.context.priceMinorUnits + " " + (request.context.currencyCode ?? "UNKNOWN"),
              source: "platform_record",
              sourceId: "product:" + request.evidenceScope.productId + ":price",
              verification: "system_verified",
              observedAt: request.evidenceScope.observedAt
            },
            ...(request.context.productDescription?.trim() ? [{
              key: "توضیحات محصول",
              value: request.context.productDescription,
              source: "seller_description" as const,
              sourceId: "product:" + request.evidenceScope.productId + ":description",
              verification: "seller_declared" as const,
              observedAt: request.evidenceScope.observedAt
            }, ...extractExplicitRinovyxSellerAttributes(
              request.context.productDescription,
              "product:" + request.evidenceScope.productId + ":description",
              request.evidenceScope.observedAt
            )] : [])
          ]
        })
      : null;
    const marketingIntelligence = buildMarketingStrategy({
      channel: request.context.channel,
      productName: request.context.productName,
      ...(request.sellerGoal ? { sellerGoal: request.sellerGoal } : {}),
      evidence: {
        category: request.context.productCategory ?? null,
        facts: productEvidence
          ? productEvidence.facts.map(fact => fact.key + ": " + fact.value)
          : [request.context.productDescription ?? ""]
      }
    });
    const content = await this.contentGenerator.generate(request.context, usageGuard);
    return {
      ...content.draft,
      marketingIntelligence,
      productEvidence,
      contentGeneration: content.generation
    };
  }

  summarizePerformance(campaignId: string, events: readonly MarketingFunnelEvent[]): FunnelSummary {
    return summarizeMarketingFunnel(campaignId, events);
  }

  evaluateExperiment(
    variants: readonly VariantPerformance[],
    minimumVisits?: number,
    minimumRelativeLift?: number
  ): ExperimentDecision {
    return evaluateMarketingExperiment(variants, minimumVisits, minimumRelativeLift);
  }

  evaluateLearning(
    candidate: RinovyxLearningCandidate,
    feedback: readonly RinovyxLearningEvidence[],
    options?: { readonly minimumFeedback?: number; readonly now?: string }
  ): RinovyxLearningDecision {
    return evaluateRinovyxLearningCandidate(candidate, feedback, options);
  }
}