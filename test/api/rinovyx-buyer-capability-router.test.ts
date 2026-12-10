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

  it("stores a clean receipt privately and records it against the scoped checkout", async () => {
    const png = Buffer.from([137,80,78,71,13,10,26,10,1,2,3,4]);
    const store = {
      putQuarantined: vi.fn().mockResolvedValue({
        objectKey: "00000000-0000-4000-8000-000000000010",
        byteSize: png.length,
        sha256: "a".repeat(64)
      }),
      openQuarantined: vi.fn(() => Readable.from([png])),
      promoteClean: vi.fn().mockResolvedValue(undefined),
      openClean: vi.fn(),
      delete: vi.fn().mockResolvedValue(undefined)
    };
    const scanner = { scan: vi.fn().mockResolvedValue({ status: "clean" as const, engine: "clamav" as const }) };
    const query = vi.fn().mockResolvedValue({
      rows: [{ receipt: { kind: "recorded", receiptId: "00000000-0000-4000-8000-000000000011", paymentStatus: "receipt_submitted" } }]
    });
    const app = express();
    app.use("/api/rinovyx/buyer", createRinovyxBuyerCapabilityRouter({
      connect: vi.fn(), query
    } as unknown as Pool, { store, scanner }));

    const response = await request(app)
      .post("/api/rinovyx/buyer/checkouts/receipt")
      .set("Authorization", "Bearer aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
      .set("Content-Type", "image/png")
      .send(png);

    expect(response.status).toBe(201);
    expect(response.body.paymentStatus).toBe("receipt_submitted");
    expect(store.promoteClean).toHaveBeenCalledWith("00000000-0000-4000-8000-000000000010");
    expect(scanner.scan).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("deletes infected receipt uploads and never records them as submitted", async () => {
    const png = Buffer.from([137,80,78,71,13,10,26,10,1,2,3,4]);
    const store = {
      putQuarantined: vi.fn().mockResolvedValue({
        objectKey: "00000000-0000-4000-8000-000000000010",
        byteSize: png.length,
        sha256: "a".repeat(64)
      }),
      openQuarantined: vi.fn(() => Readable.from([png])),
      promoteClean: vi.fn(),
      openClean: vi.fn(),
      delete: vi.fn().mockResolvedValue(undefined)
    };
    const scanner = { scan: vi.fn().mockResolvedValue({
      status: "infected" as const, engine: "clamav" as const, signature: "test-signature"
    }) };
    const query = vi.fn();
    const app = express();
    app.use("/api/rinovyx/buyer", createRinovyxBuyerCapabilityRouter({
      connect: vi.fn(), query
    } as unknown as Pool, { store, scanner }));

    const response = await request(app)
      .post("/api/rinovyx/buyer/checkouts/receipt")
      .set("Authorization", "Bearer aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
      .set("Content-Type", "image/png")
      .send(png);

    expect(response.status).toBe(422);
    expect(store.delete).toHaveBeenCalledWith("00000000-0000-4000-8000-000000000010");
    expect(store.promoteClean).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });

});
