import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { createRinovyxGrowthRouter } from "../../src/api/rinovyx-growth-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

vi.mock("../../src/security/authorized-tenant-operation.js", () => ({
  runAuthorizedTenantOperation: vi.fn(async (input: {
    execute: (transaction: { query: (sql: string) => Promise<unknown[]> }) => Promise<unknown>;
  }) => {
    return input.execute({
      query: async (sql: string) => {
        if (sql.includes("FROM rinovyx_growth_links")) return [{
          link_id: "00000000-0000-4000-8000-000000000011",
          link_code: "ABCDEF0123456789",
          link_kind: "store",
          channel: "seller_social",
          product_id: null,
          campaign_code: null,
          disabled_at: null,
          expires_at: null,
          created_at: new Date("2026-12-12T10:00:00.000Z")
        }];
        if (sql.includes("FROM tenants")) return [{
          storefront_slug: "blue-house",
          storefront_status: "published"
        }];
        throw new Error("Unexpected tenant query in QR route test.");
      }
    });
  })
}));

const linkId = "00000000-0000-4000-8000-000000000011";

describe("RINOVYX Growth QR endpoint", () => {
  afterEach(() => {
    delete process.env.RINOVYX_BASE_DOMAIN;
    vi.clearAllMocks();
  });

  it("returns an authenticated, tenant-scoped SVG for the canonical HTTPS growth URL", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-growth-qr-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const pool = {
      connect: async () => { throw new Error("The mocked authorization boundary must own execution."); },
      query: async () => { throw new Error("The mocked authorization boundary must own execution."); }
    };
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(createRinovyxGrowthRouter(pool as unknown as Pool));

    const response = await request(app)
      .get(`/growth/links/${linkId}/qr`)
      .query({ tenantId: "00000000-0000-4000-8000-000000000022" });
    const svg = Buffer.isBuffer(response.body)
      ? response.body.toString("utf8")
      : typeof response.text === "string" ? response.text : "";

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toMatch(/^image\/svg\+xml/u);
    expect(response.headers["content-disposition"]).toContain("rinovyx-growth-qr.svg");
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(svg).toContain("<svg xmlns=\"http://www.w3.org/2000/svg\"");
    expect(svg).toContain("shape-rendering=\"crispEdges\"");
    expect(svg).toMatch(/<path d="M[0-9 ]/u);
  });
});
