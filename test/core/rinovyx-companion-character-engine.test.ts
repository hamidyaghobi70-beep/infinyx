import { describe, expect, it, vi } from "vitest";
import { RinovyxCompanionConversation } from "../../src/core/rinovyx-companion/conversation.js";
import { RinovyxCompanionCharacterEngine } from "../../src/core/rinovyx-companion/character-engine.js";

function engine(
  characterId: "hamid" | "hana",
  options: {
    readonly summary?: string | null;
    readonly authorize?: boolean;
    readonly readSummary?: (input: { characterId: "hamid" | "hana"; userId: string; conversationId: string }) => Promise<string | null>;
    readonly providerText?: string;
  } = {}
) {
  const policy = { authorize: vi.fn(async (request: { characterId: "hamid" | "hana" }) => options.authorize ?? request.characterId === characterId) };
  const memory = {
    readSummary: vi.fn(options.readSummary ?? (async () => options.summary ?? null))
  };
  const conversation = new RinovyxCompanionConversation({
    provider: {
      generate: async (request) => ({
        text: options.providerText ?? (request.systemInstruction.includes("Character: حمید.") ? "پاسخ حمید" : "پاسخ هانا"),
        inputTokens: 10,
        outputTokens: 8,
        providerModel: "isolated-engine-test"
      })
    },
    budget: { maxEstimatedTurnCost: 1, estimateCost: () => 0 }
  });
  return {
    instance: new RinovyxCompanionCharacterEngine({ characterId, conversation, policy, memory }),
    policy,
    memory
  };
}

const turn = (characterId: "hamid" | "hana") => ({
  characterId,
  userId: "user-1",
  conversationId: "conversation-1",
  message: "سلام"
});

describe("isolated Hamid and Hana companion engines", () => {
  it("uses separate engine, policy and memory instances for each character", async () => {
    const hamid = engine("hamid", { summary: "خلاصه مختص حمید" });
    const hana = engine("hana", { summary: "خلاصه مختص هانا" });
    expect(hamid.instance).not.toBe(hana.instance);
    expect(hamid.policy).not.toBe(hana.policy);
    expect(hamid.memory).not.toBe(hana.memory);

    const [hamidResult, hanaResult] = await Promise.all([
      hamid.instance.respond(turn("hamid"), { memoryConsent: true }),
      hana.instance.respond(turn("hana"), { memoryConsent: true })
    ]);
    expect(hamidResult).toMatchObject({ characterId: "hamid", characterName: "حمید", reply: "پاسخ حمید", memoryUsed: true });
    expect(hanaResult).toMatchObject({ characterId: "hana", characterName: "هانا", reply: "پاسخ هانا", memoryUsed: true });
    expect(hamid.memory.readSummary).toHaveBeenCalledWith({ characterId: "hamid", userId: "user-1", conversationId: "conversation-1" });
    expect(hana.memory.readSummary).toHaveBeenCalledWith({ characterId: "hana", userId: "user-1", conversationId: "conversation-1" });
  });

  it("never reads character memory without explicit consent", async () => {
    const hamid = engine("hamid", { summary: "نباید بارگذاری شود" });
    const result = await hamid.instance.respond(turn("hamid"), { memoryConsent: false });
    expect(result).toMatchObject({ status: "completed", memoryUsed: false });
    expect(hamid.memory.readSummary).not.toHaveBeenCalled();
  });

  it("denies the turn before reading memory or invoking the model when policy refuses", async () => {
    const denied = engine("hana", { authorize: false, summary: "private" });
    const result = await denied.instance.respond(turn("hana"), { memoryConsent: true });
    expect(result).toMatchObject({ status: "policy_denied", characterId: "hana", memoryUsed: false });
    expect(denied.memory.readSummary).not.toHaveBeenCalled();
  });

  it("prevents one character engine from serving the other identity", async () => {
    const hamid = engine("hamid");
    await expect(hamid.instance.respond(turn("hana"), { memoryConsent: false }))
      .rejects.toThrow("cannot serve another character identity");
  });

  it("degrades to a memory-free turn if the isolated memory port is unavailable", async () => {
    const hana = engine("hana", {
      readSummary: async () => { throw new Error("memory unavailable"); }
    });
    const result = await hana.instance.respond(turn("hana"), { memoryConsent: true });
    expect(result).toMatchObject({ status: "completed", characterId: "hana", memoryUsed: false });
  });
});
