import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { createApiApp } from "../../src/api/app.js";
import { createRinovyxBuyerConversationRouter } from "../../src/api/rinovyx-buyer-conversation-router.js";
import { rinovyxBuyerConversationWidgetMiddleware } from "../../src/api/rinovyx-buyer-conversation-widget-middleware.js";

describe("RINOVYX buyer conversation storefront widget", () => {
  it("does not inject the widget unless the founder enables the feature flag", async () => {
    const previous = process.env.RINOVYX_BUYER_CONVERSATION_ENABLED;
    delete process.env.RINOVYX_BUYER_CONVERSATION_ENABLED;
    const app = express();
    app.use(rinovyxBuyerConversationWidgetMiddleware);
    app.get("/", (_request, response) => response.type("html").send("<html><body><main>store</main></body></html>"));
    const response = await request(app).get("/");
    expect(response.status).toBe(200);
    expect(response.text).not.toContain("rinovyx-buyer-conversation.js");
    if (previous === undefined) delete process.env.RINOVYX_BUYER_CONVERSATION_ENABLED;
    else process.env.RINOVYX_BUYER_CONVERSATION_ENABLED = previous;
  });

  it("injects one same-origin script tag into storefront HTML when enabled", async () => {
    const previous = process.env.RINOVYX_BUYER_CONVERSATION_ENABLED;
    process.env.RINOVYX_BUYER_CONVERSATION_ENABLED = "true";
    const app = express();
    app.use(rinovyxBuyerConversationWidgetMiddleware);
    app.get("/", (_request, response) => response.type("html").send("<html><body><main>store</main></body></html>"));
    const response = await request(app).get("/");
    expect(response.status).toBe(200);
    expect(response.text.match(/rinovyx-buyer-conversation\.js/g)).toHaveLength(1);
    expect(response.text).toContain('<script defer src="/rinovyx-buyer-conversation.js"></script>');
    if (previous === undefined) delete process.env.RINOVYX_BUYER_CONVERSATION_ENABLED;
    else process.env.RINOVYX_BUYER_CONVERSATION_ENABLED = previous;
  });

  it("serves the chat client with no-store and same-origin security headers", async () => {
    const previous = process.env.RINOVYX_BUYER_CONVERSATION_ENABLED;
    process.env.RINOVYX_BUYER_CONVERSATION_ENABLED = "true";
    const router = createRinovyxBuyerConversationRouter({ query: vi.fn() } as unknown as Pool);
    const app = createApiApp({ publicRouter: router });
    const response = await request(app).get("/rinovyx-buyer-conversation.js");
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("application/javascript");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.text).toContain("rinovyx.buyer.conversation.session.v1");
    expect(response.text).toContain("/api/public/storefront/marketing-sessions");
    expect(response.text).not.toContain("localStorage");
    if (previous === undefined) delete process.env.RINOVYX_BUYER_CONVERSATION_ENABLED;
    else process.env.RINOVYX_BUYER_CONVERSATION_ENABLED = previous;
  });
});
