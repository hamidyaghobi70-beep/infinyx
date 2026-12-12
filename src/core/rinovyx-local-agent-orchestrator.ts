import {
  createRinovyxMarketingDraft,
  type RinovyxMarketingProductContext
} from "./rinovyx-marketing-agent.js";

export interface RinovyxLocalAgentRequest {
  readonly agent: "marketing";
  readonly context: RinovyxMarketingProductContext;
}

export type RinovyxLocalAgentResult = ReturnType<typeof createRinovyxMarketingDraft>;

/**
 * RINOVYX V1 exposes one centrally operated Smart Marketing Agent.
 * Each invocation receives only the authenticated store's scoped context.
 * No sales, support, finance, analytics or product-specialist agents are dispatched.
 */
export class RinovyxLocalAgentOrchestrator {
  run(request: RinovyxLocalAgentRequest): RinovyxLocalAgentResult {
    if (!request || typeof request !== "object" || request.agent !== "marketing") {
      throw new TypeError("Only the RINOVYX Smart Marketing Agent is available.");
    }
    return createRinovyxMarketingDraft(request.context);
  }
}
