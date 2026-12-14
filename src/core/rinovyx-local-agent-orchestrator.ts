import type { ModelPort } from "../agent/model-port.js";
import {
  RinovyxMarketingBuyerConversation,
  type RinovyxBuyerConversationRequest,
  type RinovyxBuyerConversationResult
} from "./rinovyx-marketing-buyer-conversation.js";
import {
  RinovyxMarketingGeneration
} from "./rinovyx-marketing-generation.js";
import type { RinovyxMarketingProductContext } from "./rinovyx-marketing-agent.js";

export interface RinovyxLocalAgentRequest {
  readonly agent: "marketing";
  readonly context: RinovyxMarketingProductContext;
}

/**
 * RINOVYX V1 exposes one centrally operated Smart Marketing Agent.
 * Provider injection is intentionally not wired from environment variables.
 * A live provider may be injected only by a composition root that enforces
 * durable tenant-aware usage reservation and budget limits. The default path
 * remains local-only and creates no external requests or provider charges.
 */
export class RinovyxLocalAgentOrchestrator {
  private readonly generation: RinovyxMarketingGeneration;
  private readonly buyerConversation: RinovyxMarketingBuyerConversation;

  constructor(modelPort?: ModelPort) {
    this.generation = new RinovyxMarketingGeneration(modelPort);
    this.buyerConversation = new RinovyxMarketingBuyerConversation(modelPort ? { model: modelPort } : {});
  }

  async run(request: RinovyxLocalAgentRequest) {
    if (!request || typeof request !== "object" || request.agent !== "marketing") {
      throw new TypeError("Only the RINOVYX Smart Marketing Agent is available.");
    }
    return this.generation.createDraft(request.context);
  }

  async respondToBuyer(request: RinovyxBuyerConversationRequest): Promise<RinovyxBuyerConversationResult> {
    if (!request || typeof request !== "object" || !request.context) {
      throw new TypeError("A valid buyer conversation request is required.");
    }
    return this.buyerConversation.respond(request);
  }
}
