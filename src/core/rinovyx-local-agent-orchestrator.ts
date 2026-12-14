import type { ModelPort } from "../agent/model-port.js";
import { createConfiguredMarketingModelPort } from "../agent/openai-compatible-model-port.js";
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
 * Model generation is opt-in; without explicit provider configuration the
 * evidence-bounded local generator remains the zero-cost fallback.
 */
export class RinovyxLocalAgentOrchestrator {
  private readonly generation: RinovyxMarketingGeneration;

  constructor(modelPort?: ModelPort) {
    this.generation = new RinovyxMarketingGeneration(
      modelPort ?? createConfiguredMarketingModelPort()
    );
  }

  async run(request: RinovyxLocalAgentRequest) {
    if (!request || typeof request !== "object" || request.agent !== "marketing") {
      throw new TypeError("Only the RINOVYX Smart Marketing Agent is available.");
    }
    return this.generation.createDraft(request.context);
  }
}
