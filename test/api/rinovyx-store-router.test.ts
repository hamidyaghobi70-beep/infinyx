import { createHash } from "node:crypto";
import express from "express";
import sharp from "sharp";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createRinovyxStoreRouter } from "../../src/api/rinovyx-store-router.js";
import { createTestPrincipal } from "../security/test-principal.js";
import { normalizeProductImage } from "../../src/rinovyx/images/product-image-engine.js";

const imageRateLimitCounters = new Map<string, { totalHits: number; resetAt: Date }>();
const unusedPool = {
  connect: async () => { throw new Error("Database must not be accessed."); },
  query: async (sql: string, values: unknown[] = []) => {
    if (sql.includes("WITH expired AS")) return { rows: [], rowCount: 0 };
    if (sql.includes("INSERT INTO api_rate_limit_counters")) {
      const keyHash = Buffer.isBuffer(values[0]) ? values[0].toString("hex") : "";
      const now = Date.now();
      const current = imageRateLimitCounters.get(keyHash);
      const counter = !current || current.resetAt.getTime() <= now
        ? { totalHits: 1, resetAt: new Date(now + 60_000) }
        : { totalHits: current.totalHits + 1, resetAt: current.resetAt };
      imageRateLimitCounters.set(keyHash, counter);
      return {
        rows: [{ total_hits: counter.totalHits, reset_at: counter.resetAt }],
        rowCount: 1
      };
    }
    throw new Error("Database must not be accessed.");
  }
};

async function authenticatedApp() {
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "rinovyx-store-api-test",
    userId: "00000000-0000-4000-8000-000000000001"
  });
  const app = express();
  app.use((_request, response, next) => {
    response.locals.authenticatedPrincipal = principal;
    next();
  });
  app.use(express.json());
  app.use(createRinovyxStoreRouter(unusedPool as never, Buffer.alloc(32, 42)));
  return app;
}

describe("RINOVYX Store API boundary", () => {
  it("rejects unauthenticated profile and product requests", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxStoreRouter(unusedPool as never, Buffer.alloc(32, 42)));

    const profile = await request(app).get("/store/profile").query({ tenantId: "tenant-a" });
    const products = await request(app).get("/store/products").query({ tenantId: "tenant-a" });
    const create = await request(app).post("/store/products").query({ tenantId: "tenant-a" }).send({
      name: "Item",
      price: "10.00"
    });

    expect(profile.status).toBe(401);
    expect(products.status).toBe(401);
    expect(create.status).toBe(401);
  });


  it("rejects unsupported product image media types before database access", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .post("/store/products/00000000-0000-4000-8000-000000000002/image")
      .query({ tenantId: "tenant-a" })
      .set("Content-Type", "text/html")
      .send("<script>alert(1)</script>");
    expect(response.status).toBe(415);
    expect(response.body).toEqual({ error: "unsupported_product_image_type" });
  });



  it("rate limits authenticated product image reads independently of uploads", async () => {
    imageRateLimitCounters.clear();
    const previous = process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED;
    delete process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED;
    try {
      const app = await authenticatedApp();
      const productId = "00000000-0000-4000-8000-000000000002";
      let lastStatus: number | undefined;
      let lastBody: unknown;
      let lastRetryAfter: string | undefined;
      for (let index = 0; index < 61; index += 1) {
        const response = await request(app)
          .get(`/store/products/${productId}/image`)
          .query({ tenantId: "tenant-image-read-limit" });
        lastStatus = response.status;
        lastBody = response.body;
        lastRetryAfter = response.headers["retry-after"];
      }
      expect(lastStatus).toBe(429);
      expect(lastBody).toEqual({ error: "product_image_read_rate_limited" });
      expect(lastRetryAfter).toBe("60");
    } finally {
      if (previous === undefined) delete process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED;
      else process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED = previous;
      imageRateLimitCounters.clear();
    }
  });

  it("accepts a structurally valid PNG before failing closed on unconfirmed storage", async () => {
    const previous = process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED;
    delete process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED;
    try {
      const app = await authenticatedApp();
      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==",
        "base64"
      );
      const response = await request(app)
        .post("/store/products/00000000-0000-4000-8000-000000000002/image")
        .query({ tenantId: "tenant-a" })
        .set("Content-Type", "image/png")
        .send(png);
      expect(response.status).toBe(503);
      expect(response.body).toEqual({ error: "private_object_storage_unavailable" });
    } finally {
      if (previous === undefined) delete process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED;
      else process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED = previous;
    }
  });

  it("rejects a PNG with a corrupted chunk checksum", async () => {
    const app = await authenticatedApp();
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==",
      "base64"
    );
    png[png.length - 13] ^= 0xff;
    const response = await request(app)
      .post("/store/products/00000000-0000-4000-8000-000000000002/image")
      .query({ tenantId: "tenant-a" })
      .set("Content-Type", "image/png")
      .send(png);
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_product_image_content" });
  });

  it("returns 413 when a product image exceeds the five-megabyte request ceiling", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .post("/store/products/00000000-0000-4000-8000-000000000002/image")
      .query({ tenantId: "tenant-a" })
      .set("Content-Type", "image/png")
      .send(Buffer.alloc(5 * 1024 * 1024 + 1));
    expect(response.status).toBe(413);
    expect(response.body).toEqual({ error: "product_image_too_large" });
  });

  it("rejects image payloads whose bytes do not match an allowed image format", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .post("/store/products/00000000-0000-4000-8000-000000000002/image")
      .query({ tenantId: "tenant-a" })
      .set("Content-Type", "image/png")
      .send(Buffer.from("not-a-png-image"));
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_product_image_content" });
  });


  it("fails closed until private object storage is explicitly attested", async () => {
    const previous = process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED;
    delete process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED;
    try {
      const app = await authenticatedApp();
      const response = await request(app)
        .get("/store/products/00000000-0000-4000-8000-000000000002/image")
        .query({ tenantId: "tenant-a" });
      expect(response.status).toBe(503);
      expect(response.body).toEqual({ error: "private_object_storage_unavailable" });
    } finally {
      if (previous === undefined) delete process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED;
      else process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED = previous;
    }
  });

  it("rejects unauthenticated product image reads and uploads", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxStoreRouter(unusedPool as never, Buffer.alloc(32, 42)));
    const productId = "00000000-0000-4000-8000-000000000002";
    const read = await request(app).get(`/store/products/${productId}/image`).query({ tenantId: "tenant-a" });
    const upload = await request(app).post(`/store/products/${productId}/image`)
      .query({ tenantId: "tenant-a" }).set("Content-Type", "image/png").send(Buffer.from("invalid"));
    const unsupportedUpload = await request(app).post(`/store/products/${productId}/image`)
      .query({ tenantId: "tenant-a" }).set("Content-Type", "text/html").send("<script>not-an-image</script>");
    expect(read.status).toBe(401);
    expect(upload.status).toBe(401);
    expect(unsupportedUpload.status).toBe(401);
  });

  it("rejects malformed tenant selectors before database access", async () => {
    const app = await authenticatedApp();
    const response = await request(app).get("/store/products").query({ tenantId: " " });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_tenant_selector" });
  });

  it("rejects client-supplied currency precision and unknown profile fields", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .patch("/store/profile")
      .query({ tenantId: "tenant-a" })
      .send({ currencyMinorUnitExponent: 2 });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_store_profile_fields" });
  });

  it("rejects unsupported Store currency codes before database access", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .patch("/store/profile")
      .query({ tenantId: "tenant-a" })
      .send({ currencyCode: "XXX" });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_store_currency" });
  });

  it("validates public contact details and IANA timezone before database access", async () => {
    const app = await authenticatedApp();

    const email = await request(app)
      .patch("/store/profile")
      .query({ tenantId: "tenant-a" })
      .send({ publicBusinessEmail: "not-an-email" });
    const timezone = await request(app)
      .patch("/store/profile")
      .query({ tenantId: "tenant-a" })
      .send({ timezone: "Not/A_Timezone" });
    const website = await request(app)
      .patch("/store/profile")
      .query({ tenantId: "tenant-a" })
      .send({ websiteUrl: "javascript:alert(1)" });

    expect(email.status).toBe(400);
    expect(email.body).toEqual({ error: "invalid_public_business_email" });
    expect(timezone.status).toBe(400);
    expect(timezone.body).toEqual({ error: "invalid_store_timezone" });
    expect(website.status).toBe(400);
    expect(website.body).toEqual({ error: "invalid_website_url" });
  });

  it("requires decimal-string prices and rejects malformed product identifiers", async () => {
    const app = await authenticatedApp();

    const price = await request(app)
      .post("/store/products")
      .query({ tenantId: "tenant-a" })
      .send({ name: "Item", price: 10.5 });
    const malformedId = await request(app)
      .patch("/store/products/not-a-uuid")
      .query({ tenantId: "tenant-a" })
      .send({ name: "Updated item" });
    const invalidCategoryOnCreate = await request(app)
      .post("/store/products")
      .query({ tenantId: "tenant-a" })
      .send({ name: "Item", price: "10.00", categoryCode: "miscellaneous" });
    const invalidCategoryOnUpdate = await request(app)
      .patch("/store/products/00000000-0000-4000-8000-000000000002")
      .query({ tenantId: "tenant-a" })
      .send({ categoryCode: "miscellaneous" });

    expect(price.status).toBe(400);
    expect(price.body).toEqual({ error: "invalid_product_fields" });
    expect(malformedId.status).toBe(400);
    expect(malformedId.body).toEqual({ error: "invalid_product_id" });
    expect(invalidCategoryOnCreate.status).toBe(400);
    expect(invalidCategoryOnCreate.body).toEqual({ error: "invalid_product_fields" });
    expect(invalidCategoryOnUpdate.status).toBe(400);
    expect(invalidCategoryOnUpdate.body).toEqual({ error: "invalid_product_category" });
  });

  it("rejects invalid inventory quantities during product creation", async () => {
    const app = await authenticatedApp();
    const fractional = await request(app).post("/store/products").query({ tenantId: "tenant-a" })
      .send({ name: "Item", price: "10.00", categoryCode: "apparel", stockQuantity: 1.5 });
    const negative = await request(app).post("/store/products").query({ tenantId: "tenant-a" })
      .send({ name: "Item", price: "10.00", categoryCode: "apparel", stockQuantity: -1 });
    const oversized = await request(app).post("/store/products").query({ tenantId: "tenant-a" })
      .send({ name: "Item", price: "10.00", categoryCode: "apparel", stockQuantity: 2147483648 });
    expect(fractional.status).toBe(400);
    expect(negative.status).toBe(400);
    expect(oversized.status).toBe(400);
  });

  it("accepts the separate apparel and bags/shoes categories", async () => {
    const app = await authenticatedApp();
    const apparel = await request(app).post("/store/products")
      .query({ tenantId: "tenant-a" })
      .send({ name: "Shirt", price: "10.00", categoryCode: "apparel" });
    const bagsShoes = await request(app).post("/store/products")
      .query({ tenantId: "tenant-a" })
      .send({ name: "Shoes", price: "10.00", categoryCode: "bags_shoes" });
    const updateApparel = await request(app)
      .patch("/store/products/00000000-0000-4000-8000-000000000002")
      .query({ tenantId: "tenant-a" }).send({ categoryCode: "apparel" });
    const updateBagsShoes = await request(app)
      .patch("/store/products/00000000-0000-4000-8000-000000000003")
      .query({ tenantId: "tenant-a" }).send({ categoryCode: "bags_shoes" });
    expect(apparel.status).toBe(503);
    expect(bagsShoes.status).toBe(503);
    expect(updateApparel.status).toBe(503);
    expect(updateBagsShoes.status).toBe(503);
  });

  it("rejects invalid archive states and unsupported list filters", async () => {
    const app = await authenticatedApp();

    const archive = await request(app)
      .patch("/store/products/00000000-0000-4000-8000-000000000002/archive")
      .query({ tenantId: "tenant-a" })
      .send({ archived: "yes" });
    const list = await request(app)
      .get("/store/products")
      .query({ tenantId: "tenant-a", includeArchived: "sometimes" });

    expect(archive.status).toBe(400);
    expect(archive.body).toEqual({ error: "invalid_archive_state" });
    expect(list.status).toBe(400);
    expect(list.body).toEqual({ error: "invalid_include_archived" });
  });
  it("durably retries failed private-object deletion after image replacement", async () => {
    const statements: Array<{ sql: string; values: unknown[] }> = [];
    let storedBytes = Buffer.alloc(0);
    let uploadResponseCancelled = false;
    const previousObjectKey = "product-images/00000000-0000-4000-8000-000000000099";
    const deletedObjectPaths: string[] = [];
    const cleanupRows: Array<{ cleanup_id: string; tenant_id: string; object_key: string; status: string; lease_token?: string; last_error?: string }> = [];
    let currentObjectKey = previousObjectKey;
    let deleteFailuresRemaining = 1;
    let simulateArchiveBetweenImageChecks = false;
    const productId = "00000000-0000-4000-8000-000000000002";
    const tenantId = "tenant-image-engine";
    const pool = {
      query: async (sql: string, values: unknown[] = []) => {
        if (sql.includes("WITH expired AS")) return { rows: [], rowCount: 0 };
        if (sql.includes("INSERT INTO api_rate_limit_counters")) {
          const keyHash = Buffer.isBuffer(values[0]) ? values[0].toString("hex") : "";
          const now = Date.now();
          const current = imageRateLimitCounters.get(keyHash);
          const counter = !current || current.resetAt.getTime() <= now
            ? { totalHits: 1, resetAt: new Date(now + 60_000) }
            : { totalHits: current.totalHits + 1, resetAt: current.resetAt };
          imageRateLimitCounters.set(keyHash, counter);
          return {
            rows: [{ total_hits: counter.totalHits, reset_at: counter.resetAt }],
            rowCount: 1
          };
        }
        throw new Error("Unexpected top-level database query.");
      },
      connect: async () => ({
        query: async <Row = Record<string, unknown>>(sql: string, values: unknown[] = []) => {
          statements.push({ sql, values });
          let rows: unknown[] = [];
          if (sql.includes("infinyx_get_active_tenant_membership")) {
            rows = [{
              membership_id: "00000000-0000-4000-8000-000000000010",
              role: "owner",
              generation: 1,
              version: "1"
            }];
          } else if (sql.includes("infinyx_get_active_merchant_suspension")) {
            rows = [];
          } else if (sql.includes("FROM products")) {
            // Simulate an archive occurring after the initial eligibility read
            // but before the final row-locked image-pointer transaction.
            rows = sql.includes("FOR UPDATE") && simulateArchiveBetweenImageChecks &&
              sql.includes("archived_at IS NULL") ? [] : [{ product_id: productId }];
          } else if (sql.includes("FROM rinovyx_private_product_images")) {
            rows = [{ object_key: currentObjectKey }];
          } else if (sql.includes("INSERT INTO rinovyx_private_product_images")) {
            currentObjectKey = String(values[3]);
            rows = [{ asset_id: "00000000-0000-4000-8000-000000000011" }];
          } else if (sql.includes("INSERT INTO public.rinovyx_private_product_image_cleanup")) {
            cleanupRows.push({
              cleanup_id: `cleanup-${cleanupRows.length + 1}`,
              tenant_id: String(values[1]),
              object_key: String(values[2]),
              status: sql.includes("'uploading'") ? "uploading" : "pending_delete"
            });
          } else if (sql.includes("DELETE FROM public.rinovyx_private_product_image_cleanup") &&
                     sql.includes("status = 'uploading'")) {
            rows = [{ cleanup_id: "upload-intent" }];
            const index = cleanupRows.findIndex(item => item.object_key === values[1] && item.status === "uploading");
            if (index >= 0) cleanupRows.splice(index, 1);
          } else if (sql.includes("WITH candidates AS") &&
                     sql.includes("UPDATE public.rinovyx_private_product_image_cleanup AS cleanup")) {
            const eligible = cleanupRows.filter(item => item.status === "pending_delete");
            for (const item of eligible.slice(0, 5)) item.lease_token = String(values[1]);
            rows = eligible.slice(0, 5).map(item => ({ cleanup_id: item.cleanup_id, object_key: item.object_key }));
          } else if (sql.includes("DELETE FROM public.rinovyx_private_product_image_cleanup") &&
                     sql.includes("lease_token = $3::uuid")) {
            const index = cleanupRows.findIndex(item => item.cleanup_id === values[1] && item.lease_token === values[2]);
            if (index >= 0) cleanupRows.splice(index, 1);
          } else if (sql.includes("UPDATE public.rinovyx_private_product_image_cleanup") &&
                     sql.includes("provider_delete_failed")) {
            const item = cleanupRows.find(entry => entry.cleanup_id === values[1]);
            if (item) {
              item.lease_token = undefined;
              item.last_error = "provider_delete_failed";
            }
          } else if (sql.includes("UPDATE public.rinovyx_private_product_image_cleanup")) {
            // Upload-intent promotion is covered by the success path.
          } else if (sql.includes("INSERT INTO security_audit_events")) {
            rows = [{ event_id: "00000000-0000-4000-8000-000000000012" }];
          }
          return { rows: rows as Row[], rowCount: rows.length };
        },
        release: () => undefined
      })
    };
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-image-upload-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxStoreRouter(pool as never, Buffer.alloc(32, 42)));

    const envKeys = [
      "RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED",
      "RINOVYX_OBJECT_STORAGE_ENDPOINT",
      "RINOVYX_OBJECT_STORAGE_BUCKET",
      "RINOVYX_OBJECT_STORAGE_ACCESS_KEY_ID",
      "RINOVYX_OBJECT_STORAGE_SECRET_ACCESS_KEY",
      "RINOVYX_OBJECT_STORAGE_REGION"
    ] as const;
    const previousEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
    process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED = "true";
    process.env.RINOVYX_OBJECT_STORAGE_ENDPOINT = "https://storage.example.test";
    process.env.RINOVYX_OBJECT_STORAGE_BUCKET = "rinovyx-private";
    process.env.RINOVYX_OBJECT_STORAGE_ACCESS_KEY_ID = "test-access";
    process.env.RINOVYX_OBJECT_STORAGE_SECRET_ACCESS_KEY = "test-secret";
    process.env.RINOVYX_OBJECT_STORAGE_REGION = "eu-central-1";

    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === "PUT") {
        storedBytes = Buffer.from(init.body as Uint8Array);
        const body = new ReadableStream<Uint8Array>({
          cancel: () => { uploadResponseCancelled = true; }
        });
        return new Response(body, { status: 200 });
      }
      if (init?.method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: {
            "content-length": String(storedBytes.length),
            "content-type": "image/webp",
            "cache-control": "private, no-store, max-age=0"
          }
        });
      }
      if (init?.method === "GET") {
        return new Response(storedBytes, {
          status: 200,
          headers: {
            "content-length": String(storedBytes.length),
            "content-type": "image/webp"
          }
        });
      }
      if (init?.method === "DELETE") {
        deletedObjectPaths.push(new URL(url.toString()).pathname);
        if (deleteFailuresRemaining > 0) {
          deleteFailuresRemaining -= 1;
          return new Response(null, { status: 503 });
        }
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 404 });
    }));

    try {
      const source = await sharp({
        create: {
          width: 120,
          height: 80,
          channels: 4,
          background: { r: 220, g: 40, b: 90, alpha: 0.6 }
        }
      }).png().toBuffer();
      const directCanonical = await normalizeProductImage(source);
      expect(directCanonical.contentType).toBe("image/webp");
      const response = await request(app)
        .post(`/store/products/${productId}/image`)
        .query({ tenantId })
        .set("Content-Type", "image/png")
        .send(source);

      expect(response.status, `Unexpected product image upload response: ${JSON.stringify(response.body)}`).toBe(200);
      expect(uploadResponseCancelled).toBe(true);
      expect(deletedObjectPaths).toEqual([`/rinovyx-private/${previousObjectKey}`]);
      expect(cleanupRows).toHaveLength(1);
      expect(cleanupRows[0]).toMatchObject({ object_key: previousObjectKey, status: "pending_delete", last_error: "provider_delete_failed" });
      expect(statements.some(entry =>
        entry.sql.includes("INSERT INTO public.rinovyx_private_product_image_cleanup") &&
        entry.values[2] === previousObjectKey
      )).toBe(true);
      expect(statements.some(entry =>
        entry.sql.includes("DELETE FROM public.rinovyx_private_product_image_cleanup") &&
        entry.sql.includes("status = 'uploading'")
      )).toBe(true);
      expect(statements.some(entry =>
        entry.sql.includes("UPDATE public.rinovyx_private_product_image_cleanup") &&
        entry.sql.includes("provider_delete_failed")
      )).toBe(true);

      const firstUploadedObjectKey = currentObjectKey;
      const retryResponse = await request(app)
        .post(`/store/products/${productId}/image`)
        .query({ tenantId })
        .set("Content-Type", "image/png")
        .send(source);
      expect(retryResponse.status).toBe(200);
      expect(deletedObjectPaths).toEqual([
        `/rinovyx-private/${previousObjectKey}`,
        `/rinovyx-private/${previousObjectKey}`,
        `/rinovyx-private/${firstUploadedObjectKey}`
      ]);
      expect(cleanupRows).toHaveLength(0);

      // The product is archived after the initial read. The final row lock must
      // re-check archived_at and refuse to attach the newly uploaded object.
      simulateArchiveBetweenImageChecks = true;
      const metadataInsertCountBeforeArchiveRace = statements.filter(entry =>
        entry.sql.includes("INSERT INTO rinovyx_private_product_images")
      ).length;
      const archivedDuringUpload = await request(app)
        .post(`/store/products/${productId}/image`)
        .query({ tenantId })
        .set("Content-Type", "image/png")
        .send(source);
      expect(archivedDuringUpload.status).toBe(404);
      expect(archivedDuringUpload.body).toEqual({ error: "product_not_found" });
      expect(statements.filter(entry =>
        entry.sql.includes("INSERT INTO rinovyx_private_product_images")
      )).toHaveLength(metadataInsertCountBeforeArchiveRace);

      expect(response.body).toMatchObject({
        status: "ready",
        contentType: "image/webp",
        byteSize: storedBytes.length
      });
      const storedMetadata = await sharp(storedBytes).metadata();
      expect(storedMetadata.format).toBe("webp");
      expect(storedMetadata.width).toBe(120);
      expect(storedMetadata.height).toBe(80);
      expect(storedMetadata.hasAlpha).toBe(true);

      const insert = statements.find(entry => entry.sql.includes("INSERT INTO rinovyx_private_product_images"));
      expect(insert?.values[4]).toBe("image/webp");
      expect(insert?.values[5]).toBe(storedBytes.length);
      expect(Buffer.isBuffer(insert?.values[6])).toBe(true);
      expect(insert?.values[6]).toEqual(createHash("sha256").update(storedBytes).digest());
      expect(storedBytes.subarray(0, 4).toString("ascii")).toBe("RIFF");
    } finally {
      vi.unstubAllGlobals();
      for (const key of envKeys) {
        const value = previousEnv[key];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

});
