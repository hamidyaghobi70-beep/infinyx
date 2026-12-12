import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Pool } from "pg";
import { createRinovyxPublicStorefrontRouter } from "../../src/api/rinovyx-public-storefront-router.js";
import { createApiApp } from "../../src/api/app.js";

describe("RINOVYX public storefront host routing", () => {
  afterEach(() => {
    delete process.env.RINOVYX_BASE_DOMAIN;
    vi.restoreAllMocks();
  });

  it("serves only published storefront data resolved from the direct Host header", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const storefront = {
      slug: "atelier",
      name: "Atelier",
      currencyCode: "IRR",
      currencyMinorUnitExponent: 0,
      products: [{ productId: "product-1", name: "Handmade item", priceMinorUnits: "1200000" }]
    };
    const query = vi.fn().mockResolvedValue({ rows: [{ storefront }] });
    const router = createRinovyxPublicStorefrontRouter({ query } as unknown as Pool);
    const app = createApiApp({ publicRouter: router });

    const response = await request(app)
      .get("/api/public/storefront")
      .set("Host", "atelier.rinovyx.ir")
      .set("X-Forwarded-Host", "attacker.rinovyx.ir");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ storefront });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(query).toHaveBeenCalledWith(
      "SELECT public.rinovyx_get_public_storefront($1) AS storefront",
      ["atelier"]
    );
  });

  it("does not trust forwarded host values or resolve reserved platform labels", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn();
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const [forwarded, reserved] = await Promise.all([
      request(app).get("/api/public/storefront")
        .set("Host", "attacker.example")
        .set("X-Forwarded-Host", "atelier.rinovyx.ir"),
      request(app).get("/api/public/storefront").set("Host", "api.rinovyx.ir")
    ]);

    expect(forwarded.status).toBe(404);
    expect(reserved.status).toBe(404);
    expect(query).not.toHaveBeenCalled();
  });

  it("fails closed when the database function cannot be reached", async () => {
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    const query = vi.fn().mockRejectedValue(new Error("database unavailable"));
    const app = createApiApp({
      publicRouter: createRinovyxPublicStorefrontRouter({ query } as unknown as Pool)
    });

    const response = await request(app).get("/api/public/storefront").set("Host", "atelier.rinovyx.ir");

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "storefront_unavailable" });
  });
});
