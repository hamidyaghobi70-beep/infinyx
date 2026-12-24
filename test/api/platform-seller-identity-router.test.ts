import express from "express";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createPlatformSellerIdentityRouter } from "../../src/api/platform-seller-identity-router.js";

describe("platform seller identity verification route", () => {
  it("requires a trusted authenticated principal before acquiring a database connection", async () => {
    const pool = { connect: vi.fn(), query: vi.fn() };
    const app = express();
    app.use(express.json());
    app.use(createPlatformSellerIdentityRouter(pool as any, {
      requiredAcr: "urn:rinovyx:mfa", requiredAmr: "otp", maxAgeSeconds: 300
    }));
    const response = await request(app).post("/seller-identity-verifications")
      .send({
        tenantId: "seller-tenant",
        sellerUserId: "10000000-0000-4000-8000-000000000002",
        evidenceReferenceDigest: "a".repeat(64)
      });
    expect(response.status).toBe(401);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("does not expose an unauthenticated read or mutation surface", async () => {
    const app = express();
    app.use(createPlatformSellerIdentityRouter({ connect: vi.fn(), query: vi.fn() } as any));
    const response = await request(app).get("/seller-identity-verifications");
    expect(response.status).toBe(404);
  });
});
