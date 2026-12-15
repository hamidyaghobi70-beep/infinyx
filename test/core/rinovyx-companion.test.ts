import { describe, expect, it, vi } from "vitest";
import { getRinovyxCompanionCharacter } from "../../src/core/rinovyx-companion/character-profile.js";
import { RinovyxCompanionConversation } from "../../src/core/rinovyx-companion/conversation.js";
import type { RinovyxCompanionModelProvider } from "../../src/core/rinovyx-companion/contracts.js";

const request = {
  characterId: "ario" as const,
  conversationId: "conversation-1",
  userId: "user-1",
  message: "سلام آریو، امروز چه خبر؟"
};

function provider(reply = "سلام! چه خبر از تو؟"): RinovyxCompanionModelProvider {
  return {
    generate: vi.fn(async () => ({
      text: reply,
      inputTokens: 42,
      outputTokens: 18,
      providerModel: "test-model"
    }))
  };
}

function budget(maxEstimatedTurnCost = 1) {
  return {
    maxEstimatedTurnCost,
    estimateCost: () => 0.01
  };
}

describe("RINOVYX digital companion foundation", () => {
  it("keeps Ario and Rina distinct while sharing transparency and non-coercion rules", () => {
    const ario = getRinovyxCompanionCharacter("ario");
    const rina = getRinovyxCompanionCharacter("rina");
    expect(ario.id).toBe("hamid");\n    expect(ario.displayName).toBe("حمید");
    expect(rina.id).toBe("hana");\n    expect(rina.displayName).toBe("هانا");
    expect(ario.voice).toContain("تحلیل‌گر");
    expect(rina.voice).toContain("مهربان");
    for (const profile of [ario, rina]) {
      expect(profile.systemInstruction).toContain("virtual AI character");
      expect(profile.systemInstruction).toContain("Never create guilt");
      expect(profile.systemInstruction).toContain("Shopping is secondary");
    }
    expect(ario.systemInstruction).not.toBe(rina.systemInstruction);
  });

  it("normalizes legacy identifiers while exposing canonical character identity", async () => {\n    const legacy = await new RinovyxCompanionConversation({ provider: provider(), budget: budget() }).respond(request);\n    const canonical = await new RinovyxCompanionConversation({ provider: provider(), budget: budget() }).respond({ ...request, characterId: "hamid" });\n    expect(legacy.characterId).toBe("hamid");\n    expect(canonical.characterId).toBe("hamid");\n    expect(legacy.characterName).toBe("حمید");\n  });\n\n  it("routes ordinary small talk through the efficient model and records usage without storing message text", async () => {
    const model = provider();
    const record = vi.fn(async () => undefined);
    const service = new RinovyxCompanionConversation({
      provider: model,
      usageSink: { record },
      budget: budget(),
      now: () => new Date("2026-12-14T00:00:00.000Z")
    });
    const result = await service.respond(request);
    expect(result.status).toBe("completed");
    expect(result.modelTier).toBe("efficient");
    expect(result.characterId).toBe("hamid");\n    expect(result.characterName).toBe("حمید");
    expect(result.reply).toBe("سلام! چه خبر از تو؟");
    expect(model.generate).toHaveBeenCalledOnce();
    expect(record).toHaveBeenCalledWith(expect.objectContaining({
      userId: "user-1",
      conversationId: "conversation-1",
      characterId: "ario",
      modelTier: "efficient",
      inputTokens: 42,
      outputTokens: 18,
      occurredAt: "2026-12-14T00:00:00.000Z"
    }));
    expect(JSON.stringify(record.mock.calls)).not.toContain(request.message);
  });

  it("escalates complex requests to the advanced model", async () => {
    const model = provider();
    const service = new RinovyxCompanionConversation({ provider: model, budget: budget() });
    const result = await service.respond({ ...request, message: "لطفاً یک تحلیل عمیق و مرحله به مرحله ارائه بده." });
    expect(result.modelTier).toBe("advanced");
    expect(model.generate).toHaveBeenCalledWith(expect.objectContaining({ modelTier: "advanced" }));
  });

  it("does not call the model when the estimated turn cost exceeds the configured ceiling", async () => {
    const model = provider();
    const service = new RinovyxCompanionConversation({
      provider: model,
      budget: { maxEstimatedTurnCost: 0, estimateCost: () => 0.01 }
    });
    const result = await service.respond(request);
    expect(result.status).toBe("budget_protected");
    expect(model.generate).not.toHaveBeenCalled();
  });

  it("returns a neutral temporary-unavailability message when the provider fails", async () => {
    const model: RinovyxCompanionModelProvider = {
      generate: vi.fn(async () => { throw new Error("provider secret"); })
    };
    const service = new RinovyxCompanionConversation({ provider: model, budget: budget() });
    const result = await service.respond(request);
    expect(result.status).toBe("provider_unavailable");
    expect(result.reply).toContain("کمی بعد");
    expect(result.reply).not.toContain("provider secret");
  });

  it("limits supplied history and memory context and rejects blank messages", async () => {
    const model = provider();
    const service = new RinovyxCompanionConversation({
      provider: model,
      budget: budget(),
      maxHistoryMessages: 1,
      maxHistoryMessageCharacters: 12
    });
    await service.respond({
      ...request,
      recentHistory: [
        { role: "user", content: "old message" },
        { role: "assistant", content: "a".repeat(80) }
      ],
      memorySummary: "b".repeat(2000)
    });
    const sent = vi.mocked(model.generate).mock.calls[0]?.[0];
    expect(sent?.messages).toHaveLength(3);
    expect(sent?.messages[0]?.content.length).toBeLessThan(1300);
    expect(sent?.messages[1]?.content).toBe("a".repeat(12));
    await expect(service.respond({ ...request, message: "   " })).rejects.toThrow("non-empty");
  });
});
