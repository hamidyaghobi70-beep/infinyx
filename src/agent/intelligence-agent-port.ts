import type { AgentModule } from "./agent-module.js";
import type { IntelligenceAgentInvocation, IntelligenceAgentPort } from "../core/intelligence-core.js";

/** Adapts the real AgentModule to the Central Intelligence Core dispatch contract. */
export function createAgentModuleIntelligencePort(module: AgentModule): IntelligenceAgentPort {
  if (!module || typeof module.execute !== "function") {
    throw new TypeError("A real AgentModule instance is required.");
  }
  return Object.freeze({
    id: "general-agent",
    capabilities: Object.freeze(["general-task-execution", "planning", "analysis"]),
    execute: async (invocation: IntelligenceAgentInvocation) => {
      const prompt = invocation.input.prompt;
      const timeoutMs = invocation.input.timeoutMs;
      if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 8_000 ||
          (timeoutMs !== undefined &&
            (typeof timeoutMs !== "number" || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000))) {
        throw new TypeError("Agent invocation input is invalid.");
      }
      return module.execute({
        taskId: invocation.requestId,
        prompt,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
        signal: invocation.signal
      });
    }
  });
}
