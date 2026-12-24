import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { createRinovyxBuyerEngagementRouter } from "../../src/api/rinovyx-buyer-engagement-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const userId = "00000000-0000-4000-8000-000000000001";
const productId = "00000000-0000-4000-8000-000000000099";
const tenantId = "store_alpha";

async function app(pool: Pool, authenticated = true) {
  const instance = express();
  if (authenticated) {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test", audience: "infinyx-test",
      subject: "rinovyx-buyer-engagement-test", userId
    });
    instance.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
  }
  instance.use(createRinovyxBuyerEngagementRouter(pool));
  return instance;
}

function poolWith(result: unknown = { products: [], sellers: [], limit: 50 }) {
  const query = vi.fn(async (_sql: string, _params?: readonly unknown[]) => ({
    rows: [{ result }]
  }));
  const client = { query, release: vi.fn() };
  return {
    pool: { connect: vi.fn().mockResolvedValue(client), query } as unknown as Pool,
    client, query
  };
}

describe("RINOVYX buyer saved-item API", () => {
  it("requires a verified buyer principal before any database access", async () => {
    const { pool, query } = poolWith();
    const response = await request(await app(pool, false)).get("/buyer/saved-items");
    expect(response.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("lists only the saved-item projection under the authenticated buyer context", async () => {
    const result = {
      products: [{ productId, tenantId, name: "محصول نمونه", storeName: "فروشگاه نمونه" }],
      sellers: [{ tenantId, storeSlug: "sample-store", storeName: "فروشگاه نمونه" }],
      limit: 50
    };
    const { pool, query } = poolWith(result);
    const response = await request(await app(pool)).get("/buyer/saved-items");
    expect(response.status).toBe(200);
    expect(response.body).toEqual(result);
    expect(query).toHaveBeenCalledWith("SELECT set_config('app.user_id', $1, true)", [userId]);
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_list_buyer_saved_items($1::integer) AS result", [50]
    );
    expect(response.headers["cache-control"]).toBe("private, no-store");
  });

  it("rejects invalid limits before connecting to PostgreSQL", async () => {
    const { pool } = poolWith();
    const response = await request(await app(pool)).get("/buyer/saved-items?limit=101");
    expect(response.status).toBe(400);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("saves a currently public product idempotently", async () => {
    const { pool, query } = poolWith({ kind: "saved" });
    const response = await request(await app(pool)).post(`/buyer/saved-items/products/${productId}`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ kind: "saved" });
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_save_buyer_product($1::uuid) AS result", [productId]
    );
  });

  it("does not save a product that is no longer public", async () => {
    const { pool } = poolWith({ kind: "not_available" });
    const response = await request(await app(pool)).post(`/buyer/saved-items/products/${productId}`);
    expect(response.status).toBe(404);
  });

  it("removes a saved product idempotently", async () => {
    const { pool } = poolWith({ kind: "not_saved" });
    const response = await request(await app(pool)).delete(`/buyer/saved-items/products/${productId}`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ kind: "not_saved" });
  });

  it("saves only a published seller storefront", async () => {
    const { pool, query } = poolWith({ kind: "saved" });
    const response = await request(await app(pool)).post(`/buyer/saved-items/sellers/${tenantId}`);
    expect(response.status).toBe(200);
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_save_buyer_seller($1::text) AS result", [tenantId]
    );
  });

  it("rejects malformed seller identifiers before database access", async () => {
    const { pool } = poolWith();
    const response = await request(await app(pool)).post("/buyer/saved-items/sellers/%20");
    expect(response.status).toBe(400);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("does not expose seller private data or accept a buyer id from the client", async () => {
    const { pool, query } = poolWith({ kind: "saved" });
    const response = await request(await app(pool))
      .post(`/buyer/saved-items/sellers/${tenantId}`)
      .send({ buyerUserId: "00000000-0000-4000-8000-000000000002" });
    expect(response.status).toBe(200);
    expect(query).not.toHaveBeenCalledWith(
      expect.stringContaining("buyerUserId"),
      expect.anything()
    );
    expect(query).toHaveBeenCalledWith("SELECT set_config('app.user_id', $1, true)", [userId]);
  });
});
