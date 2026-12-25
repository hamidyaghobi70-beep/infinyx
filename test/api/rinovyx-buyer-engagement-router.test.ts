import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { createRinovyxBuyerEngagementRouter } from "../../src/api/rinovyx-buyer-engagement-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const userId = "00000000-0000-4000-8000-000000000001";
const productId = "00000000-0000-4000-8000-000000000099";
const tenantId = "atelier";

async function app(pool: Pool, authenticated = true) {
  const instance = express();
  instance.use(express.json());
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
  it("reads private buyer growth preferences under the authenticated principal", async () => {
    const result = { personalizationEnabled: false, interestCategories: [] };
    const { pool, query } = poolWith(result);
    const response = await request(await app(pool)).get("/buyer/preferences");
    expect(response.status).toBe(200);
    expect(response.body).toEqual(result);
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_get_buyer_growth_preferences() AS result", []
    );
    expect(response.headers["cache-control"]).toBe("private, no-store");
  });

  it("updates only validated explicit buyer personalization preferences", async () => {
    const result = { personalizationEnabled: true, interestCategories: ["books_stationery"] };
    const { pool, query } = poolWith(result);
    const response = await request(await app(pool)).put("/buyer/preferences").send({
      personalizationEnabled: true,
      interestCategories: ["books_stationery"],
      buyerUserId: "00000000-0000-4000-8000-000000000002"
    });
    expect(response.status).toBe(200);
    expect(response.body).toEqual(result);
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_set_buyer_growth_preferences($1::boolean,$2::text[]) AS result",
      [true, ["books_stationery"]]
    );
  });

  it("rejects unknown or duplicate buyer interest categories before database access", async () => {
    const { pool } = poolWith();
    const response = await request(await app(pool)).put("/buyer/preferences").send({
      personalizationEnabled: true,
      interestCategories: ["unknown_category", "unknown_category"]
    });
    expect(response.status).toBe(400);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("lists private saved searches with a bounded limit", async () => {
    const searches = [{ searchId: productId, query: "کیف چرمی", categoryCode: "apparel_bags_shoes" }];
    const { pool, query } = poolWith(searches);
    const response = await request(await app(pool)).get("/buyer/saved-searches?limit=20");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ searches, limit: 20 });
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_list_buyer_saved_searches($1::integer) AS result", [20]
    );
  });

  it("rejects a saved-search limit above the server cap before database access", async () => {
    const { pool } = poolWith();
    const response = await request(await app(pool)).get("/buyer/saved-searches?limit=51");
    expect(response.status).toBe(400);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("saves a normalized buyer-owned search without accepting client ownership", async () => {
    const { pool, query } = poolWith({ kind: "saved", searchId: productId });
    const response = await request(await app(pool)).post("/buyer/saved-searches").send({
      query: "  کیف چرمی  ",
      categoryCode: "apparel_bags_shoes",
      buyerUserId: "00000000-0000-4000-8000-000000000002"
    });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ kind: "saved", searchId: productId });
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_save_buyer_search($1::text,$2::text) AS result",
      ["کیف چرمی", "apparel_bags_shoes"]
    );
    expect(query).toHaveBeenCalledWith("SELECT set_config('app.user_id', $1, true)", [userId]);
  });

  it("rejects invalid saved-search content before database access", async () => {
    const { pool } = poolWith();
    const response = await request(await app(pool)).post("/buyer/saved-searches").send({
      query: "x", categoryCode: "banking"
    });
    expect(response.status).toBe(400);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("returns a conflict when the buyer reaches the saved-search cap", async () => {
    const { pool } = poolWith({ kind: "limit_reached" });
    const response = await request(await app(pool)).post("/buyer/saved-searches").send({ query: "کیف چرمی" });
    expect(response.status).toBe(409);
  });

  it("deletes only the authenticated buyer's saved search", async () => {
    const { pool, query } = poolWith({ kind: "removed" });
    const response = await request(await app(pool)).delete("/buyer/saved-searches/" + productId);
    expect(response.status).toBe(200);
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_delete_buyer_saved_search($1::uuid) AS result", [productId]
    );
  });

});
