import type { RinovyxMarketingProductContext } from "./rinovyx-marketing-engine.js";

export interface RinovyxMarketingLanguageOutput {
  readonly caption: string;
  readonly variants: readonly [string, string, string];
  readonly variantAngles: readonly [string, string, string];
}

export interface RinovyxMarketingUsageReservation {
  readonly state: "RESERVED" | "DISPATCHED" | "SETTLED" | "RELEASED" | "UNKNOWN_OUTCOME" | "RECONCILIATION_REQUIRED";
  readonly providerId: string;
  readonly modelId: string;
  readonly maximumInputTokens: number;
  readonly maximumOutputTokens: number;
  markDispatched(): Promise<boolean>;
  markUnknownOutcome(): Promise<void>;
  settle(input: {
    inputTokens: number;
    outputTokens: number;
    providerRequestId: string | null;
    evidenceHash: string;
  }): Promise<"SETTLED" | "RECONCILIATION_REQUIRED">;
  releaseBeforeDispatch(evidenceHash: string): Promise<void>;
}

export interface RinovyxMarketingUsageGuard {
  reserve(input: {
    operationClass: "marketing.content_draft" | "marketing.agent_conversation";
    requestFingerprint: string;
  }): Promise<RinovyxMarketingUsageReservation | null>;
}

/**
 * Provider-neutral boundary for customer-facing marketing language.
 * Implementations may target a local runtime or an approved remote provider;
 * the deterministic policy engine remains authoritative in either case.
 */
export interface RinovyxMarketingLanguageProvider {
  generate(
    context: RinovyxMarketingProductContext,
    usageGuard: RinovyxMarketingUsageGuard
  ): Promise<RinovyxMarketingLanguageOutput | null>;
}
