import type { CoreModule } from "./contracts.js";
import {
  createRinovyxAcquisitionFollowUpPlan,
  type RinovyxAcquisitionFollowUpContext,
  type RinovyxAcquisitionFollowUpPlan
} from "./rinovyx-acquisition-follow-up-agent.js";

export interface RinovyxMarketingRecoveryCapabilityPort {
  suggest(context: RinovyxAcquisitionFollowUpContext): RinovyxAcquisitionFollowUpPlan;
}

export class RinovyxMarketingRecoveryCapabilityUnavailableError extends Error {
  constructor() {
    super("RINOVYX marketing recovery capability is not running.");
    this.name = "RinovyxMarketingRecoveryCapabilityUnavailableError";
  }
}

/** Core-lifecycle-owned deterministic recovery suggestions; never creates tasks or contacts customers. */
export function createRinovyxMarketingRecoveryCapability(): {
  readonly module: CoreModule;
  readonly port: RinovyxMarketingRecoveryCapabilityPort;
} {
  let active = false;
  const port: RinovyxMarketingRecoveryCapabilityPort = Object.freeze({
    suggest(context: RinovyxAcquisitionFollowUpContext): RinovyxAcquisitionFollowUpPlan {
      if (!active) throw new RinovyxMarketingRecoveryCapabilityUnavailableError();
      return createRinovyxAcquisitionFollowUpPlan(context);
    }
  });
  const module: CoreModule = Object.freeze({
    id: "rinovyx-marketing-recovery",
    version: "1.0.0",
    dependencies: ["rinovyx-marketing-growth"],
    start: async () => { active = true; },
    stop: async () => { active = false; }
  });
  return Object.freeze({ module, port });
}
