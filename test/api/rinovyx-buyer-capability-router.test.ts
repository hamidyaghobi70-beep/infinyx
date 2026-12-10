import express from "express";
import { Readable } from "node:stream";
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
      connect,
      query: vi.fn()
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
      publicApi: createRinovyxBuyerCapabilityRouter({ connect, query: vi.fn() } as unknown as Pool)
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
        connect: vi.fn(),
        query: vi.fn()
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
      connect: vi.fn().mockRejectedValue(new Error("database unavailable")),
      query: vi.fn()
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
      connect: vi.fn(), query: vi.fn()
    } as unknown as Pool));

    const response = await request(app)
      .post("/api/rinovyx/buyer/checkouts/receipt")
      .set("Authorization", "Bearer aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    expect(response.status).toBe(503);
    expect(response.headers["cache-control"]).toContain("no-store");
    expect(response.body.error).toBe("receipt_upload_unavailable");
  });

  it("keeps receipt upload disabled until the trusted verifier service is configured", async () => {
    const store = {
      putQuarantined: vi.fn(),
      openQuarantined: vi.fn(),
      promoteClean: vi.fn(),
      openClean: vi.fn(),
      delete: vi.fn()
    };
    const scanner = { scan: vi.fn() };
    const query = vi.fn();
    const app = express();
    app.use("/api/rinovyx/buyer", createRinovyxBuyerCapabilityRouter({
      connect: vi.fn(), query
    } as unknown as Pool, { store, scanner } as never));

    const response = await request(app)
      .post("/api/rinovyx/buyer/checkouts/receipt")
      .set("Authorization", "Bearer aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
      .set("Content-Type", "image/png")
      .send(Buffer.from([137,80,78,71,13,10,26,10,1,2,3,4]));

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "receipt_trusted_scanner_unavailable" });
    expect(store.putQuarantined).not.toHaveBeenCalled();
    expect(scanner.scan).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });

  it("preserves quarantined receipt evidence when verifier handoff has an ambiguous outcome", async () => {
    const objectKey = "11111111-1111-4111-8111-111111111111";
    const store = {
      putQuarantined: vi.fn().mockResolvedValue({
        objectKey, byteSize: 12, sha256: "a".repeat(64)
      }),
      openQuarantined: vi.fn(() => Readable.from([
        Buffer.from([137,80,78,71,13,10,26,10,1,2,3,4])
      ])),
      promoteClean: vi.fn(),
      openClean: vi.fn(),
      delete: vi.fn().mockResolvedValue(undefined)
    };
    const trustedProcessor = {
      processProductImage: vi.fn(),
      processBuyerReceipt: vi.fn().mockRejectedValue(new Error("verifier response lost"))
    };
    const app = express();
    app.use("/api/rinovyx/buyer", createRinovyxBuyerCapabilityRouter({
      connect: vi.fn(), query: vi.fn()
    } as unknown as Pool, { store, scanner: { scan: vi.fn() }, trustedProcessor } as never));

    const response = await request(app)
      .post("/api/rinovyx/buyer/checkouts/receipt")
      .set("Authorization", "Bearer aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
      .set("Content-Type", "image/png")
      .send(Buffer.from([137,80,78,71,13,10,26,10,1,2,3,4]));

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "receipt_upload_unavailable" });
    expect(trustedProcessor.processBuyerReceipt).toHaveBeenCalledOnce();
    expect(store.delete).not.toHaveBeenCalled();
  });
});
