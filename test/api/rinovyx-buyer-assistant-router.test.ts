import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApiApp } from "../../src/api/app.js";
import { createRinovyxBuyerAssistantRouter } from "../../src/api/rinovyx-buyer-assistant-router.js";

describe("RINOVYX public buyer assistant route", () => {
  it("keeps the V2 buyer assistant unavailable in V1, regardless of host or provider", async () => {
    const provider = { complete: vi.fn() };
    const pool = { query: vi.fn() };
    const publicRouter = express.Router();
    publicRouter.use(createRinovyxBuyerAssistantRouter(pool as never, provider as never));
    const app = createApiApp({ publicRouter });

    const response = await request(app)
      .post("/api/public/marketplace/assistant")
      .set("Host", "rinovyx.test")
      .send({ message: "یه کیف چرمی می‌خوام" });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "buyer_assistant_deferred_to_v2" });
    expect(provider.complete).not.toHaveBeenCalled();
    expect(pool.query).not.toHaveBeenCalled();
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
  });
});
