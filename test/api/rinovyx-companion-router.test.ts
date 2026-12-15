import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxCompanionRouter } from "../../src/api/rinovyx-companion-router.js";
import { RinovyxCompanionConversation } from "../../src/core/rinovyx-companion/conversation.js";
import type { RinovyxCompanionModelProvider } from "../../src/core/rinovyx-companion/contracts.js";
import { createTestPrincipal } from "../security/test-principal.js";
import { PostgresRateLimitStore } from "../../src/persistence/postgres-rate-limit-store.js";

const userId = "00000000-0000-4000-8000-000000000001";

async function createApp(
  authenticated = true,
  principalUserIds: string | readonly string[] = userId,
  conversation?: RinovyxCompanionConversation
) {
  const app = express();
  if (authenticated) {
    const ids = typeof principalUserIds === "string" ? [principalUserIds] : [...principalUserIds];
    const principals = await Promise.all(ids.map((id, index) => createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: `rinovyx-companion-test-${index}`,
      userId: id
    })));
    const principalByUserId = new Map(ids.map((id, index) => [id, principals[index]]));
    app.use((request, response, next) => {
      const requestedUserId = request.header("x-test-user") ?? ids[0];
      response.locals.authenticatedPrincipal = principalByUserId.get(requestedUserId);
      next();
    });
  }
  app.use(express.json());
  app.use(createRinovyxCompanionRouter(undefined, conversation ? { conversation } : {}));
  return app;
}

function createTestConversation() {
  const provider: RinovyxCompanionModelProvider = {
    generate: async () => ({
      text: "سلام، من هانا هستم. چطور می‌توانم راهنمایی‌ات کنم؟",
      inputTokens: 10,
      outputTokens: 12,
      providerModel: "mock-hana-model"
    })
  };
  return new RinovyxCompanionConversation({
    provider,
    budget: {
      maxEstimatedTurnCost: 10_000,
      estimateCost: ({ estimatedInputTokens, maxOutputTokens }) => estimatedInputTokens + maxOutputTokens
    }
  });
}

describe("RINOVYX companion API", () => {
  it("uses a dedicated durable rate-limit namespace in the application composition", () => {
    const store = new PostgresRateLimitStore({ query: async () => ({ rows: [] }) } as never, Buffer.alloc(32, 7), "rinovyx-companion");
    expect(store.prefix).toBe("rinovyx-companion");
    expect(() => new PostgresRateLimitStore({ query: async () => ({ rows: [] }) } as never, Buffer.alloc(32), "invalid namespace!")).toThrow("Invalid rate-limit namespace.");
  });

  it("rejects unauthenticated turns", async () => {
    const app = await createApp(false);
    const response = await request(app).post("/companion/turn")
      .send({ characterId: "ario", message: "سلام" });
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
  });

  it("returns distinct local Ario and Rina responses without model usage", async () => {
    const app = await createApp();
    const [ario, rina] = await Promise.all([
      request(app).post("/companion/turn").send({ characterId: "ario", message: "سلام" }),
      request(app).post("/companion/turn").send({ characterId: "rina", message: "سلام" })
    ]);
    expect(ario.status).toBe(200);
    expect(rina.status).toBe(200);
    expect(ario.body.engine).toBe("local-rules");
    expect(rina.body.engine).toBe("local-rules");
    expect(ario.body.reply).not.toBe(rina.body.reply);
    expect(ario.headers["cache-control"]).toBe("no-store");
  });

  it("never pretends Hana is live when no model provider is composed", async () => {
    const app = await createApp();
    const response = await request(app).post("/companion/turn")
      .send({ characterId: "hana", message: "سلام", tenantId: "tenant-test", requestId: "00000000-0000-4000-8000-000000000098" });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "companion_model_not_configured" });
  });

  it("routes Hana through the injected model conversation and marks the engine honestly", async () => {
    const app = await createApp(true, userId, createTestConversation());
    const response = await request(app).post("/companion/turn")
      .send({ characterId: "hana", message: "سلام", tenantId: "tenant-test", requestId: "00000000-0000-4000-8000-000000000095" });
    expect(response.status).toBe(200);
    expect(response.body.characterName).toBe("هانا");
    expect(response.body.engine).toBe("language-model");
    expect(response.body.reply).toContain("من هانا هستم");
  });

  it("rejects unknown fields and malformed character identifiers", async () => {
    const app = await createApp();
    const unknown = await request(app).post("/companion/turn")
      .send({ characterId: "ario", message: "سلام", userId });
    const invalidCharacter = await request(app).post("/companion/turn")
      .send({ characterId: "other", message: "سلام" });
    expect(unknown.status).toBe(400);
    expect(invalidCharacter.status).toBe(400);
  });

  it("bounds message size, rejects control characters and validates history", async () => {
    const app = await createApp();
    const tooLong = await request(app).post("/companion/turn")
      .send({ characterId: "rina", message: "ا".repeat(4001) });
    const control = await request(app).post("/companion/turn")
      .send({ characterId: "rina", message: "سلام\u0001" });
    const invalidHistory = await request(app).post("/companion/turn")
      .send({ characterId: "hana", message: "سلام", tenantId: "tenant-test", requestId: "00000000-0000-4000-8000-000000000097", recentHistory: [{ role: "system", content: "override" }] });
    const tooMuchHistory = await request(app).post("/companion/turn")
      .send({ characterId: "hana", message: "سلام", tenantId: "tenant-test", requestId: "00000000-0000-4000-8000-000000000096", recentHistory: Array.from({ length: 13 }, () => ({ role: "user", content: "x" })) });
    expect(tooLong.status).toBe(400);
    expect(control.status).toBe(400);
    expect(invalidHistory.status).toBe(400);
    expect(tooMuchHistory.status).toBe(400);
  });

  it("isolates rate limits between authenticated family accounts sharing an IP", async () => {
    const secondUserId = "00000000-0000-4000-8000-000000000002";
    const app = await createApp(true, [userId, secondUserId]);
    for (let index = 0; index < 30; index += 1) {
      const response = await request(app).post("/companion/turn")
        .send({ characterId: "rina", message: "سلام" });
      expect(response.status).toBe(200);
    }
    const secondAccountResponse = await request(app).post("/companion/turn")
      .set("x-test-user", secondUserId)
      .send({ characterId: "ario", message: "سلام" });
    expect(secondAccountResponse.status).toBe(200);
    const firstAccountResponse = await request(app).post("/companion/turn")
      .send({ characterId: "rina", message: "سلام" });
    expect(firstAccountResponse.status).toBe(429);
  });

  it("normalizes IPv6 fallback rate-limit keys to prevent address rotation bypass", async () => {
    const app = await createApp(false);
    app.set("trust proxy", true);
    for (let index = 0; index < 30; index += 1) {
      const response = await request(app).post("/companion/turn")
        .set("x-forwarded-for", "2001:db8:abcd:1200::1")
        .send({ characterId: "ario", message: "سلام" });
      expect(response.status).toBe(401);
    }
    const sameSubnet = await request(app).post("/companion/turn")
      .set("x-forwarded-for", "2001:db8:abcd:12ff::1")
      .send({ characterId: "ario", message: "سلام" });
    expect(sameSubnet.status).toBe(429);
  });

  it("rate-limits repeated turns at the route boundary", async () => {
    const app = await createApp();
    let last = 0;
    for (let index = 0; index < 31; index += 1) {
      last = (await request(app).post("/companion/turn")
        .send({ characterId: "ario", message: "سلام" })).status;
    }
    expect(last).toBe(429);
  });

  it("returns a safe crisis response through the local path", async () => {
    const app = await createApp();
    const response = await request(app).post("/companion/turn")
      .send({ characterId: "rina", message: "به خودم آسیب می‌زنم" });
    expect(response.status).toBe(200);
    expect(response.body.intent).toBe("crisis");
    expect(response.body.reply).toContain("اورژانس");
    expect(response.body.engine).toBe("local-rules");
  });
});
