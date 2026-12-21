import { describe, expect, it, vi } from "vitest";
import {
  createRinovyxRinaConversationCapability,
  RinovyxRinaConversationCapabilityUnavailableError
} from "../../src/core/rinovyx-rina-conversation-capability.js";
import { createRinovyxRinaToolRegistry } from "../../src/core/rinovyx-rina-tool-registry.js";

describe("Rina conversation lifecycle capability", () => {
  it("remains unavailable before startup and after shutdown", async () => {
    const provider = {
      complete: vi.fn(async () => ({
        message: { role: "assistant" as const, content: "سلام. چطور می‌توانم کمک کنم؟" },
        inputTokens: 10,
        outputTokens: 8,
        requestId: "rina-request"
      }))
    };
    const capability = createRinovyxRinaConversationCapability(provider);
    const dependencies = {
      conversations: {
        load: vi.fn(async () => ({ revision: 0, messages: [] as const })),
        save: vi.fn(async () => true)
      },
      usage: {
        reserve: vi.fn(async () => ({
          markDispatched: async () => true,
          settle: async () => true,
          markUnknownOutcome: async () => undefined,
          releaseBeforeDispatch: async () => undefined
        }))
      },
      tools: createRinovyxRinaToolRegistry({
        getStoreProfile: async () => null,
        search: async () => ({ products: [] }),
        getProduct: async () => null
      }),
      authorize: async () => true
    };
    const input = {
      principal: { tenantId: "tenant-a", subjectId: "seller-a", permissions: ["marketing.manage"] },
      request: {
        tenantId: "tenant-a",
        subjectId: "seller-a",
        conversationId: "00000000-0000-4000-8000-000000000123",
        message: "سلام"
      },
      dependencies
    };

    await expect(capability.port.turn(input)).rejects.toBeInstanceOf(RinovyxRinaConversationCapabilityUnavailableError);
    await capability.module.start();
    await expect(capability.port.turn(input)).resolves.toMatchObject({ status: "completed" });
    expect(provider.complete).toHaveBeenCalledOnce();
    await capability.module.stop();
    await expect(capability.port.turn(input)).rejects.toBeInstanceOf(RinovyxRinaConversationCapabilityUnavailableError);
  });
});
