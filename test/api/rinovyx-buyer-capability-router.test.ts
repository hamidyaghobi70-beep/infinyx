import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { createApiApp } from "../../src/api/app.js";
import { createRinovyxBuyerCapabilityRouter } from "../../src/api/rinovyx-buyer-capability-router.js";

describe("RINOVYX buyer capability boundary", () => {
  it("does not disclose whether a checkout exists for missing or malformed capabilities", async () => {
    const connect = vi.fn();
    const app = express();
    app.use("/api/rinovyx/buyer", createRinovyxBuyerCapabilityRouter({
      connect
    } as unknown as Pool));

    const missing = await request(app).get("/api/rinovyx/buyer/checkouts/status");
    const malformed = await request(app)
      .get("/api/rinovyx/buyer/checkouts/status")
      .set("Authorization", "Bearer short");

    expect(missing.status).toBe(404);
    expect(malformed.status).toBe(404);
    expect(missing.body).toEqual({ error: "checkout_not_found" });
    expect(malformed.body).toEqual({ error: "checkout_not_found" });
    expect(missing.headers["cache-control"]).toContain("no-store");
    expect(malformed.headers["cache-control"]).toContain("no-store");
    expect(connect).not.toHaveBeenCalled();
  });

  it("mounts the public buyer API in the production app composition", async () => {
    const connect = vi.fn();
    const app = createApiApp({
      publicApi: createRinovyxBuyerCapabilityRouter({ connect } as unknown as Pool)
    });
    const response = await request(app).get("/api/rinovyx/buyer/checkouts/status");

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "checkout_not_found" });
    expect(response.headers["cache-control"]).toContain("no-store");
    expect(connect).not.toHaveBeenCalled();
  });

  it("keeps buyer capability access separate from cookie-authenticated APIs", async () => {
    const app = createApiApp({
      publicApi: createRinovyxBuyerCapabilityRouter({
        connect: vi.fn()
      } as unknown as Pool),
      authenticatedApi: {
        middleware: (_request, response) => {
          response.status(401).json({ error: "authentication_required" });
        },
        router: express.Router()
      }
    });
    const response = await request(app).get("/api/rinovyx/buyer/checkouts/status");

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "checkout_not_found" });
  });

  it("fails closed when the database connection cannot be acquired", async () => {
    const app = express();
    app.use("/api/rinovyx/buyer", createRinovyxBuyerCapabilityRouter({
      connect: vi.fn().mockRejectedValue(new Error("database unavailable"))
    } as unknown as Pool));

    const response = await request(app)
      .get("/api/rinovyx/buyer/checkouts/status")
      .set("Authorization", "Bearer aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");

    expect(response.status).toBe(503);
    expect(response.headers["cache-control"]).toContain("no-store");
    expect(response.body.error).toBe("buyer_checkout_unavailable");
  });

  it("fails closed while private receipt storage and scanning are not configured", async () => {
    const app = express();
    app.use("/api/rinovyx/buyer", createRinovyxBuyerCapabilityRouter({
      connect: vi.fn()
    } as unknown as Pool));

    const response = await request(app).post("/api/rinovyx/buyer/checkouts/receipt");
    expect(response.status).toBe(503);
    expect(response.headers["cache-control"]).toContain("no-store");
    expect(response.body.error).toBe("receipt_upload_unavailable");
  });
});
