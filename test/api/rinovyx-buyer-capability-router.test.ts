import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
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
    expect(connect).not.toHaveBeenCalled();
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
