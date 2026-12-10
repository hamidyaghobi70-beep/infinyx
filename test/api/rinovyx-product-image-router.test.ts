import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxProductImageRouter } from "../../src/api/rinovyx-product-image-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unusedPool = {
  connect: async () => { throw new Error("Database must not be accessed."); },
  query: async () => { throw new Error("Database must not be accessed."); }
};

async function authenticatedApp(dependencies?: Parameters<typeof createRinovyxProductImageRouter>[1]) {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.rinovyx.test",
    audience: "rinovyx-test",
    subject: "rinovyx-product-image-test",
    userId: "00000000-0000-4000-8000-000000000001"
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(createRinovyxProductImageRouter(unusedPool as never, dependencies));
  return app;
}

describe("RINOVYX product image API", () => {
  it("rejects unauthenticated image upload and listing requests", async () => {
    const app = express();
    app.use(createRinovyxProductImageRouter(unusedPool as never));
    const upload = await request(app)
      .post("/store/products/00000000-0000-4000-8000-000000000002/images")
      .query({ tenantId: "tenant-a" })
      .set("Content-Type", "image/png")
      .send(Buffer.from([137,80,78,71,13,10,26,10]));
    const list = await request(app)
      .get("/store/products/00000000-0000-4000-8000-000000000002/images")
      .query({ tenantId: "tenant-a" });
    expect(upload.status).toBe(401);
    expect(list.status).toBe(401);
  });

  it("rejects malformed tenant selectors before touching storage or database", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .post("/store/products/00000000-0000-4000-8000-000000000002/images")
      .query({ tenantId: " " })
      .set("Content-Type", "image/png")
      .send(Buffer.from([137,80,78,71,13,10,26,10]));
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_tenant_selector" });
  });

  it("rejects unsupported content types before database access", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .post("/store/products/00000000-0000-4000-8000-000000000002/images")
      .query({ tenantId: "tenant-a" })
      .set("Content-Type", "text/plain")
      .send("not an image");
    expect(response.status).toBe(415);
    expect(response.body).toEqual({ error: "unsupported_image_content_type" });
  });

  it("fails closed when the private storage and scanner dependencies are not configured", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .post("/store/products/00000000-0000-4000-8000-000000000002/images")
      .query({ tenantId: "tenant-a" })
      .set("Content-Type", "image/png")
      .send(Buffer.from([137,80,78,71,13,10,26,10]));
    expect(response.status).toBe(503);
    expect(response.headers["cache-control"]).toContain("no-store");
    expect(response.body).toEqual({ error: "product_image_storage_unavailable" });
  });

  it("keeps image upload disabled until the trusted verifier service is configured", async () => {
    const store = {
      putQuarantined: async () => { throw new Error("storage must not be touched"); },
      openQuarantined: () => { throw new Error("storage must not be touched"); },
      promoteClean: async () => { throw new Error("storage must not be touched"); },
      openClean: () => { throw new Error("storage must not be touched"); },
      delete: async () => undefined
    };
    const scanner = { scan: async () => { throw new Error("scanner must not be called directly"); } };
    const app = await authenticatedApp({ store, scanner } as never);
    const response = await request(app)
      .post("/store/products/00000000-0000-4000-8000-000000000002/images")
      .query({ tenantId: "tenant-a" })
      .set("Content-Type", "image/png")
      .send(Buffer.from([137,80,78,71,13,10,26,10]));

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "product_image_trusted_scanner_unavailable" });
    expect(response.headers["cache-control"]).toContain("no-store");
  });

  it("rejects malformed product and image identifiers", async () => {
    const app = await authenticatedApp();
    const upload = await request(app)
      .post("/store/products/not-a-uuid/images")
      .query({ tenantId: "tenant-a" })
      .set("Content-Type", "image/png")
      .send(Buffer.from([137,80,78,71,13,10,26,10]));
    const content = await request(app)
      .get("/store/product-images/not-a-uuid/content")
      .query({ tenantId: "tenant-a" });
    expect(upload.status).toBe(400);
    expect(upload.body).toEqual({ error: "invalid_product_id" });
    expect(content.status).toBe(400);
    expect(content.body).toEqual({ error: "invalid_image_id" });
  });
});
