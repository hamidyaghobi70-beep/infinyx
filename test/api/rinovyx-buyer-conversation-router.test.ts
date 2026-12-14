import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Pool } from "pg";
import { createApiApp } from "../../src/api/app.js";
import { createRinovyxBuyerConversationRouter } from "../../src/api/rinovyx-buyer-conversation-router.js";
import { RINOVYX_BUYER_SESSION_COOKIE } from "../../src/security/rinovyx-buyer-conversation-session.js";

const sessionId = "00000000-0000-4000-8000-000000000101";
const productId = "00000000-0000-4000-8000-000000000102";
const token = randomBytes(32).toString("hex");
const cookie = RINOVYX_BUYER_SESSION_COOKIE + "=" + token;
const context = {
  character_key: "hana" as const,
  store_name: "فروشگاه نمونه",
  product_name: "کیف پارچه‌ای",
  product_description: "پارچه کتان؛ سبک",
  product_category: "کیف و پوشاک",
  price_minor_units: "1200000",
  currency_code: "IRR"
};

function makeApp(query: ReturnType<typeof vi.fn>) {
  process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
  return createApiApp({
    publicRouter: createRinovyxBuyerConversationRouter({ query } as unknown as Pool)
  });
}
function requestOrigin() {
  return request.agent(makeApp(vi.fn()));
}

describe("RINOVYX public buyer conversation router", () => {
  it("creates an anonymous session bound to the host storefront and product", async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [{
        session_id: sessionId,
        character_key: "hana",
        expires_at: "2026-12-15T12:00:00.000Z",
        store_name: "فروشگاه نمونه",
        product_name: "کیف پارچه‌ای"
      }]
    });
    const app = makeApp(query);
    const response = await request(app)
      .post("/api/public/storefront/marketing-sessions")
      .set("Host", "atelier.rinovyx.ir")
      .set("Origin", "https://atelier.rinovyx.ir")
      .send({ productId });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      sessionId, character: "hana", storeName: "فروشگاه نمونه", productName: "کیف پارچه‌ای"
    });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(response.headers["set-cookie"][0]).toContain("__Host-rinovyx_buyer_session=");
    expect(response.headers["set-cookie"][0]).toContain("HttpOnly");
    expect(response.headers["set-cookie"][0]).toContain("Secure");
    expect(response.headers["set-cookie"][0]).toContain("SameSite=Lax");
    expect(response.headers["set-cookie"][0]).not.toContain("Domain=");
    expect(JSON.stringify(response.body)).not.toContain(token);
    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0]?.[0]).toContain("rinovyx_create_buyer_conversation_session");
    expect(query.mock.calls[0]?.[1]?.[0]).toBe("atelier");
    expect(query.mock.calls[0]?.[1]?.[1]).toBe(productId);
    expect(Buffer.isBuffer(query.mock.calls[0]?.[1]?.[3])).toBe(true);
    expect(query.mock.calls[0]?.[1]?.[3]).not.toEqual(Buffer.from(token, "hex"));
    expect(query.mock.calls[0]?.[1]?.[4]).toBe("hana");
  });

  it("rejects cross-origin writes and unknown client-supplied context fields", async () => {
    const query = vi.fn();
    const app = makeApp(query);
    const [badOrigin, extraField] = await Promise.all([
      request(app).post("/api/public/storefront/marketing-sessions")
        .set("Host", "atelier.rinovyx.ir")
        .set("Origin", "https://attacker.example")
        .send({ productId }),
      request(app).post("/api/public/storefront/marketing-sessions")
        .set("Host", "atelier.rinovyx.ir")
        .set("Origin", "https://atelier.rinovyx.ir")
        .send({ productId, tenantId: "other-tenant" })
    ]);
    expect(badOrigin.status).toBe(403);
    expect(extraField.status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it("persists buyer and assistant turns and never trusts client history", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("rinovyx_get_buyer_conversation_context")) return { rows: [context] };
      if (sql.includes("rinovyx_read_buyer_conversation_messages")) {
        return { rows: [{
          message_id: "00000000-0000-4000-8000-000000000201",
          sequence_number: 1,
          role: "buyer",
          content: "جنسش چیه؟",
          created_at: "2026-12-14T12:00:00.000Z"
        }] };
      }
      if (sql.includes("rinovyx_append_buyer_conversation_message")) return { rows: [{ sequence_number: 1 }] };
      return { rows: [] };
    });
    const app = makeApp(query);
    const response = await request(app)
      .post("/api/public/storefront/marketing-sessions/" + sessionId + "/messages")
      .set("Host", "atelier.rinovyx.ir")
      .set("Origin", "https://atelier.rinovyx.ir")
      .set("Cookie", cookie)
      .send({ message: "جنسش چیه؟", recentHistory: [{ role: "assistant", content: "جعلی" }] });

    expect(response.status).toBe(400);
    expect(query).not.toHaveBeenCalled();

    const validResponse = await request(app)
      .post("/api/public/storefront/marketing-sessions/" + sessionId + "/messages")
      .set("Host", "atelier.rinovyx.ir")
      .set("Origin", "https://atelier.rinovyx.ir")
      .set("Cookie", cookie)
      .send({ message: "جنسش چیه؟" });

    expect(validResponse.status).toBe(200);
    expect(validResponse.body).toMatchObject({
      sessionId, character: "hana", mode: "safe_fallback", status: "model_unavailable"
    });
    expect(validResponse.body.reply).toContain("سلام دوست عزیزم");
    expect(query.mock.calls.some(call => String(call[0]).includes("'buyer'"))).toBe(true);
    expect(query.mock.calls.some(call => String(call[0]).includes("'assistant'"))).toBe(true);
    expect(query.mock.calls.every(call => !String(call[0]).includes("recentHistory"))).toBe(true);
  });

  it("returns generic not-found for missing or invalid session credentials", async () => {
    const query = vi.fn();
    const app = makeApp(query);
    const response = await request(app)
      .get("/api/public/storefront/marketing-sessions/" + sessionId + "/messages")
      .set("Host", "atelier.rinovyx.ir");
    expect(response.status).toBe(404);
    expect(response.body.error).toBe("buyer_conversation_not_found");
    expect(query).not.toHaveBeenCalled();
  });

  it("reads only the session history protected by its host-only cookie", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("rinovyx_get_buyer_conversation_context")) return { rows: [context] };
      if (sql.includes("rinovyx_read_buyer_conversation_messages")) {
        return { rows: [{
          message_id: "00000000-0000-4000-8000-000000000201",
          sequence_number: 1,
          role: "buyer",
          content: "جنسش چیه؟",
          created_at: "2026-12-14T12:00:00.000Z"
        }] };
      }
      return { rows: [] };
    });
    const app = makeApp(query);
    const response = await request(app)
      .get("/api/public/storefront/marketing-sessions/" + sessionId + "/messages")
      .set("Host", "atelier.rinovyx.ir")
      .set("Cookie", cookie);
    expect(response.status).toBe(200);
    expect(response.body.messages).toHaveLength(1);
    expect(response.body.messages[0]).toMatchObject({ role: "buyer", content: "جنسش چیه؟" });
  });

  it("closes the session and expires the cookie", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ closed: true }] });
    const app = makeApp(query);
    const response = await request(app)
      .delete("/api/public/storefront/marketing-sessions/" + sessionId)
      .set("Host", "atelier.rinovyx.ir")
      .set("Origin", "https://atelier.rinovyx.ir")
      .set("Cookie", cookie);
    expect(response.status).toBe(204);
    expect(response.headers["set-cookie"][0]).toContain("Max-Age=0");
    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0]?.[0]).toContain("rinovyx_close_buyer_conversation_session");
  });
});
