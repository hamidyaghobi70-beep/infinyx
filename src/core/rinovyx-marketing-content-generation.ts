import {
  createRinovyxMarketingDraft,
  type RinovyxMarketingDraft,
  type RinovyxMarketingProductContext
} from "./rinovyx-marketing-engine.js";
import type {
  RinovyxMarketingLanguageProvider,
  RinovyxMarketingUsageGuard
} from "./rinovyx-marketing-language-provider.js";

export interface RinovyxMarketingContentResult {
  readonly draft: RinovyxMarketingDraft;
  readonly generation: "local_rules" | "provider_assisted" | "safe_fallback";
}

/**
 * The single content-generation boundary for RINOVYX V1.
 * Deterministic local policy is authoritative; provider output is optional,
 * draft-only, and accepted only after the provider adapter's strict validators.
 */
export class RinovyxMarketingContentGenerator {
  constructor(private readonly provider: RinovyxMarketingLanguageProvider | null = null) {}

  async generate(
    context: RinovyxMarketingProductContext,
    usageGuard?: RinovyxMarketingUsageGuard
  ): Promise<RinovyxMarketingContentResult> {
    const localDraft = createRinovyxMarketingDraft(context);
    if (localDraft.reviewStatus !== "approved") {
      return { draft: localDraft, generation: "safe_fallback" };
    }
    if (!this.provider || !usageGuard) {
      return { draft: localDraft, generation: "local_rules" };
    }
    const language = await this.provider.generate(context, usageGuard);
    if (!language) return { draft: localDraft, generation: "safe_fallback" };
    return {
      draft: {
        ...localDraft,
        mode: "provider_assisted",
        caption: language.caption,
        variants: language.variants,
        variantAngles: language.variantAngles,
        // Trusted local policy remains authoritative for destinations and CTA.
        callToAction: localDraft.callToAction
      },
      generation: "provider_assisted"
    };
  }
}