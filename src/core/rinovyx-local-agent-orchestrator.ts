import type { ModelPort } from "../agent/model-port.js";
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

  constructor(modelPort?: ModelPort) {
    this.generation = new RinovyxMarketingGeneration(modelPort);
  }

  async run(request: RinovyxLocalAgentRequest) {
    if (!request || typeof request !== "object" || request.agent !== "marketing") {
      throw new TypeError("Only the RINOVYX Smart Marketing Agent is available.");
    }
    return this.generation.createDraft(request.context);
  }
}
