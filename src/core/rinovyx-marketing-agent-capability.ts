import { RinovyxAgentOperationGateway } from "../agent/rinovyx-agent-operation-gateway.js";
import type { CoreModule } from "./contracts.js";
import type { RinovyxMarketingProductContext } from "./rinovyx-marketing-engine.js";
import { RinovyxLocalAgentOrchestrator, type RinovyxLocalAgentResult } from "./rinovyx-local-agent-orchestrator.js";
import type { RinovyxMarketingUsageGuard, RinovyxMarketingLanguageProvider } from "./rinovyx-marketing-language-provider.js";

export interface RinovyxMarketingDraftExecution {
  readonly context: RinovyxMarketingProductContext;
  readonly usageGuard: RinovyxMarketingUsageGuard;
  readonly sellerGoal?: "awareness" | "consideration" | "purchase_intent";
  readonly evidenceScope: {
    readonly tenantId: string;
    readonly productId: string;
    readonly observedAt: string;
  };
}

export interface RinovyxMarketingAgentCapabilityPort {
  executeDraft(input: RinovyxMarketingDraftExecution): Promise<RinovyxLocalAgentResult>;
}

export class RinovyxMarketingAgentCapabilityUnavailableError extends Error {
  constructor() {
    super("RINOVYX Smart Marketing Agent capability is not running.");
    this.name = "RinovyxMarketingAgentCapabilityUnavailableError";
  }
}

/**
 * Core-lifecycle-owned V1 marketing capability. The HTTP adapter supplies
 * tenant-authorized product evidence and the durable usage guard; this module
 * owns the single marketing orchestrator and operation-policy gateway.
 */
export function createRinovyxMarketingAgentCapability(
  languageProvider: RinovyxMarketingLanguageProvider | null = null
): { readonly module: CoreModule; readonly port: RinovyxMarketingAgentCapabilityPort } {
  let active = false;
  const orchestrator = new RinovyxLocalAgentOrchestrator(languageProvider);
  const gateway = new RinovyxAgentOperationGateway({
    execute: async (agentId, operation, payload) => {
      if (agentId !== "marketing" || operation !== "marketing.content_draft" ||
          !payload || typeof payload !== "object" || Array.isArray(payload)) {
        throw new TypeError("Invalid Smart Marketing Agent operation.");
      }
      const input = payload as RinovyxMarketingDraftExecution;
      if (!input.context || typeof input.context !== "object" ||
          !input.usageGuard || typeof input.usageGuard !== "object" ||
          !input.evidenceScope || typeof input.evidenceScope !== "object" ||
          typeof input.evidenceScope.tenantId !== "string" || input.evidenceScope.tenantId.length === 0 ||
          typeof input.evidenceScope.productId !== "string" || input.evidenceScope.productId.length === 0 ||
          typeof input.evidenceScope.observedAt !== "string" || input.evidenceScope.observedAt.length === 0 ||
          (input.sellerGoal !== undefined &&
            !["awareness", "consideration", "purchase_intent"].includes(input.sellerGoal))) {
        throw new TypeError("Authorized marketing evidence and usage guard are required.");
      }
      return orchestrator.run({
        agent: "marketing",
        context: input.context,
        ...(input.sellerGoal === undefined ? {} : { sellerGoal: input.sellerGoal }),
        evidenceScope: input.evidenceScope
      }, input.usageGuard);
    }
  });

  const port: RinovyxMarketingAgentCapabilityPort = Object.freeze({
    async executeDraft(input: RinovyxMarketingDraftExecution) {
      if (!active) throw new RinovyxMarketingAgentCapabilityUnavailableError();
      const result = await gateway.run({
        agentId: "marketing",
        operation: "marketing.content_draft",
        payload: input
      });
      if (result.status !== "completed") {
        throw new Error(result.status === "denied"
          ? "Smart Marketing Agent operation was denied."
          : "Smart Marketing Agent operation did not complete.");
      }
      return result.value as RinovyxLocalAgentResult;
    }
  });

  const module: CoreModule = Object.freeze({
    id: "rinovyx-smart-marketing-agent",
    version: "1.0.0",
    dependencies: ["rinovyx-marketing-growth"],
    start: async () => { active = true; },
    stop: async () => { active = false; }
  });
  return Object.freeze({ module, port });
}
