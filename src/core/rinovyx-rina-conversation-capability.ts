import type { CoreModule } from "./contracts.js";
import {
  createRinovyxRinaConversationRuntime,
  type RinovyxRinaConversationPrincipal,
  type RinovyxRinaConversationRequest,
  type RinovyxRinaConversationResult,
  type RinovyxRinaConversationStore,
  type RinovyxRinaConversationUsageGuard,
  type RinovyxRinaLanguageProvider
} from "./rinovyx-rina-conversation-runtime.js";
import type { createRinovyxRinaToolRegistry } from "./rinovyx-rina-tool-registry.js";

export interface RinovyxRinaConversationTurnDependencies {
  readonly conversations: RinovyxRinaConversationStore;
  readonly usage: RinovyxRinaConversationUsageGuard;
  readonly tools: ReturnType<typeof createRinovyxRinaToolRegistry>;
  readonly authorize: (principal: RinovyxRinaConversationPrincipal) => Promise<boolean>;
  readonly systemPrompt?: string;
}

export interface RinovyxRinaConversationCapabilityPort {
  turn(input: {
    readonly principal: RinovyxRinaConversationPrincipal;
    readonly request: RinovyxRinaConversationRequest;
    readonly dependencies: RinovyxRinaConversationTurnDependencies;
  }): Promise<RinovyxRinaConversationResult>;
}

export class RinovyxRinaConversationCapabilityUnavailableError extends Error {
  constructor() {
    super("RINOVYX Rina conversation capability is not running.");
    this.name = "RinovyxRinaConversationCapabilityUnavailableError";
  }
}

/** Core-lifecycle-owned Rina chat runtime; request-specific adapters remain tenant-bound at the API edge. */
export function createRinovyxRinaConversationCapability(
  provider: RinovyxRinaLanguageProvider | null
): { readonly module: CoreModule; readonly port: RinovyxRinaConversationCapabilityPort } {
  let active = false;
  const port: RinovyxRinaConversationCapabilityPort = Object.freeze({
    async turn(input: Parameters<RinovyxRinaConversationCapabilityPort["turn"]>[0]) {
      if (!active || !provider) throw new RinovyxRinaConversationCapabilityUnavailableError();
      const runtime = createRinovyxRinaConversationRuntime({
        provider,
        conversations: input.dependencies.conversations,
        usage: input.dependencies.usage,
        tools: input.dependencies.tools,
        authorize: input.dependencies.authorize,
        ...(input.dependencies.systemPrompt ? { systemPrompt: input.dependencies.systemPrompt } : {})
      });
      return runtime.turn(input.principal, input.request);
    }
  });

  const module: CoreModule = Object.freeze({
    id: "rinovyx-rina-conversation",
    version: "1.0.0",
    dependencies: ["rinovyx-smart-marketing-agent"],
    start: async () => { active = true; },
    stop: async () => { active = false; }
  });
  return Object.freeze({ module, port });
}
