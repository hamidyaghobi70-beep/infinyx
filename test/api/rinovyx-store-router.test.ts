import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { deflateSync, inflateSync } from "node:zlib";
import { createRinovyxStoreRouter, normalizeRinovyxProductPng } from "../../src/api/rinovyx-store-router.js";
import type { RinovyxSellerStoreCapabilityPort } from "../../src/core/rinovyx-seller-store-capability.js";
import { createTestPrincipal } from "../security/test-principal.js";
import { decryptBuyerContactField } from "../../src/security/rinovyx-buyer-contact-encryption.js";
import { decryptSellerBankField } from "../../src/security/rinovyx-seller-bank-details-encryption.js";

function crc32(bytes: Buffer, start: number, end: number): number {
  let crc = 0xffffffff;
  for (let index = start; index < end; index += 1) {
    crc ^= bytes[index]!;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Buffer): Buffer {
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length, 0);chunk.write(type, 4, 4, "ascii");data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk, 4, 8 + data.length), 8 + data.length);
  return chunk;
}
function validPngWithMetadata(): Buffer {
  const source = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==",
    "base64"
  );
  return Buffer.concat([
    source.subarray(0, 33),
    pngChunk("tEXt", Buffer.from("Comment\0EXIF GPS location: 51.5072,-0.1276", "latin1")),
    source.subarray(33)
  ]);
}
function pngWithFilter(filter: number, colorType = 6): { source: Buffer; pixels: Buffer } {
  const width = 2;
  const height = 2;
  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : 4;
  const rowBytes = width * channels;
  const pixels = Buffer.from(Array.from({ length: height * rowBytes }, (_, index) => (index * 17 + 10) & 0xff));
  const scanlines = Buffer.alloc(height * (rowBytes + 1));
  const paeth = (left: number, above: number, upperLeft: number): number => {
    const estimate = left + above - upperLeft;
    const leftDistance = Math.abs(estimate - left);
    const aboveDistance = Math.abs(estimate - above);
    const upperLeftDistance = Math.abs(estimate - upperLeft);
    return leftDistance <= aboveDistance && leftDistance <= upperLeftDistance
      ? left : aboveDistance <= upperLeftDistance ? above : upperLeft;
  };
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (rowBytes + 1);
    scanlines[rowStart] = filter;
    for (let x = 0; x < rowBytes; x += 1) {
      const left = x >= channels ? pixels[y * rowBytes + x - channels]! : 0;
      const above = y > 0 ? pixels[(y - 1) * rowBytes + x]! : 0;
      const upperLeft = y > 0 && x >= channels
        ? pixels[(y - 1) * rowBytes + x - channels]! : 0;
      const predictor = filter === 1 ? left
        : filter === 2 ? above
          : filter === 3 ? Math.floor((left + above) / 2)
            : filter === 4 ? paeth(left, above, upperLeft) : 0;
      scanlines[rowStart + 1 + x] = (pixels[y * rowBytes + x]! - predictor) & 0xff;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = colorType;
  const signature = Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
  return {
    source: Buffer.concat([
      signature, pngChunk("IHDR", header), pngChunk("IDAT", deflateSync(scanlines)),
      pngChunk("IEND", Buffer.alloc(0))
    ]),
    pixels
  };
}
function rewritePngHeader(source: Buffer, mutate: (headerData: Buffer) => void): Buffer {
  const result = Buffer.from(source);
  const chunk = Buffer.from(result.subarray(8, 33));
  const data = chunk.subarray(8, 21);
  mutate(data);
  chunk.writeUInt32BE(crc32(chunk, 4, 21), 21);
  chunk.copy(result, 8);
  return result;
}

const unusedPool = {
  connect: async () => { throw new Error("Database must not be accessed."); },
  query: async () => { throw new Error("Database must not be accessed."); }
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
  app.use(createRinovyxStoreRouter(unusedPool as never));
  return app;
}

describe("RINOVYX private PNG normalization", () => {
  it("re-decodes and re-encodes pixels while stripping all ancillary metadata", () => {
    const source = validPngWithMetadata();
    expect(normalizeRinovyxProductPng(source)).not.toBeNull();
    const normalized = normalizeRinovyxProductPng(source)!;
    expect(normalized.toString("latin1")).not.toContain("GPS location");
    expect(normalized.toString("latin1")).not.toContain("Comment");
    const chunkTypes: string[] = [];
    let offset = 8;
    while (offset + 12 <= normalized.length) {
      const length = normalized.readUInt32BE(offset);
      chunkTypes.push(normalized.toString("ascii", offset + 4, offset + 8));
      offset += 12 + length;
    }
    expect(chunkTypes).toEqual(["IHDR","IDAT","IEND"]);
    expect(normalizeRinovyxProductPng(normalized)).toEqual(normalized);
  });

  it("rejects interlaced PNG, unsupported palette encodings, and trailing polyglot bytes", () => {
    const source = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==",
      "base64"
    );
    expect(normalizeRinovyxProductPng(rewritePngHeader(source, header => { header[12] = 1; }))).toBeNull();
    expect(normalizeRinovyxProductPng(rewritePngHeader(source, header => { header[9] = 3; }))).toBeNull();
    const transparencyKey = Buffer.concat([
      source.subarray(0,33), pngChunk("tRNS",Buffer.from([0,0])), source.subarray(33)
    ]);
    expect(normalizeRinovyxProductPng(transparencyKey)).toBeNull();
    expect(normalizeRinovyxProductPng(Buffer.concat([source, Buffer.from("<script>")]))).toBeNull();
  });

  it("decodes all five PNG filters across grayscale, RGB, grayscale-alpha and RGBA", () => {
    for (const colorType of [0, 2, 4, 6]) {
      const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : 4;
      const rowBytes = 2 * channels;
      for (const filter of [0, 1, 2, 3, 4]) {
        const fixture = pngWithFilter(filter, colorType);
        const normalized = normalizeRinovyxProductPng(fixture.source);
        expect(normalized).not.toBeNull();
        const idatLength = normalized!.readUInt32BE(33);
        const decoded = inflateSync(normalized!.subarray(41, 41 + idatLength));
        expect(decoded[0]).toBe(0);
        expect(decoded[rowBytes + 1]).toBe(0);
        expect(decoded.subarray(1, rowBytes + 1)).toEqual(fixture.pixels.subarray(0, rowBytes));
        expect(decoded.subarray(rowBytes + 2, rowBytes * 2 + 2)).toEqual(fixture.pixels.subarray(rowBytes));
      }
    }
  });

  it("rejects APNG animation chunks and unknown critical chunks", () => {
    const source = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==",
      "base64"
    );
    for (const [type, data] of [
      ["acTL", Buffer.alloc(8)],
      ["fcTL", Buffer.alloc(26)],
      ["fdAT", Buffer.alloc(4)]
    ] as const) {
      const animated = Buffer.concat([source.subarray(0, 33), pngChunk(type, data), source.subarray(33)]);
      expect(normalizeRinovyxProductPng(animated)).toBeNull();
    }
    const unknownCritical = Buffer.concat([
      source.subarray(0, 33), pngChunk("ABCD", Buffer.alloc(0)), source.subarray(33)
    ]);
    expect(normalizeRinovyxProductPng(unknownCritical)).toBeNull();
  });

  it("rejects malformed checksums, invalid scanline filters, and oversized decoded pixel planes", () => {
    const source = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==",
      "base64"
    );
    const badChecksum = Buffer.from(validPngWithMetadata());
    badChecksum[badChecksum.length - 13] ^= 0xff;
    expect(normalizeRinovyxProductPng(badChecksum)).toBeNull();

    const idatLength = source.readUInt32BE(33);
    const pixels = inflateSync(source.subarray(41, 41 + idatLength));
    pixels[0] = 5;
    const invalidFilter = Buffer.concat([
      source.subarray(0, 33),
      pngChunk("IDAT", deflateSync(pixels)),
      source.subarray(33 + 12 + idatLength)
    ]);
    expect(normalizeRinovyxProductPng(invalidFilter)).toBeNull();

    const oversizedPixels = rewritePngHeader(source, header => {
      header.writeUInt32BE(3000, 0);
      header.writeUInt32BE(3000, 4);
    });
    expect(normalizeRinovyxProductPng(oversizedPixels)).toBeNull();
  });
});

describe("RINOVYX product image upload size boundary", () => {
  it("rejects a single PNG upload above 10 MiB before database or storage access", async () => {
    const app = await authenticatedApp();
    const response = await request(app)
      .post("/store/products/00000000-0000-4000-8000-000000000002/image")
      .query({ tenantId: "tenant-a" })
      .set("Content-Type", "image/png")
      .send(Buffer.alloc(10 * 1024 * 1024 + 1));
    expect(response.status).toBe(413);
    expect(response.body).toEqual({ error: "product_image_too_large" });
  });
});

describe("RINOVYX Store API boundary", () => {

  it("rejects unauthenticated seller receiving-detail reads and writes", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxStoreRouter(unusedPool as never));

    const read = await request(app).get("/store/receiving-details").query({ tenantId: "tenant-a" });
    const write = await request(app).patch("/store/receiving-details")
      .query({ tenantId: "tenant-a" }).send({ method: "cash_on_handoff" });

    expect(read.status).toBe(401);
    expect(write.status).toBe(401);
    expect(read.headers["cache-control"]).toBe("no-store");
    expect(write.headers["cache-control"]).toBe("no-store");
  });

  it("returns only masked seller receiving details after tenant-read authorization", async () => {
    const statements: string[] = [];
    let releaseCount = 0;
    const client = {
      async query(sql: string) {
        statements.push(sql);
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return { rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010",
            role: "viewer",
            generation: 1,
            version: "1"
          }], rowCount: 1 };
        }
        if (sql.includes("FROM public.rinovyx_seller_receiving_details")) {
          return { rows: [{
            receiving_method: "card_to_card",
            card_last_four: "8265",
            iban_last_four: null,
            version: "4",
            changed_at: new Date("2026-12-22T10:00:00.000Z"),
            card_number_ciphertext: "must-not-be-selected-or-returned",
            account_holder_name_ciphertext: "must-not-be-selected-or-returned"
          }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release() { releaseCount += 1; }
    };
    const pool = { connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) };
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-receiving-read-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxStoreRouter(pool as never));

    const response = await request(app).get("/store/receiving-details").query({ tenantId: "tenant-a" });

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({
      configured: true,
      details: {
        method: "card_to_card",
        cardLastFour: "8265",
        ibanLastFour: null,
        version: "4",
        changedAt: "2026-12-22T10:00:00.000Z"
      }
    });
    expect(JSON.stringify(response.body)).not.toContain("ciphertext");
    expect(statements.some(sql => sql.includes("card_number_ciphertext"))).toBe(false);
    expect(releaseCount).toBe(1);
  });

  it("encrypts seller receiving details and appends audit evidence after settings authorization", async () => {
    const previousKey = process.env.RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY;
    process.env.RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY = Buffer.alloc(32, 0x33).toString("base64");
    const statements: Array<{ sql: string; values?: unknown[] }> = [];
    let releaseCount = 0;
    const client = {
      async query(sql: string, values: unknown[] = []) {
        statements.push({ sql, values });
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return { rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010",
            role: "owner",
            generation: 1,
            version: "1"
          }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO public.rinovyx_seller_receiving_details")) {
          return { rows: [{ version: "1", created: true }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release() { releaseCount += 1; }
    };
    const pool = { connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) };
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-receiving-write-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxStoreRouter(pool as never));

    try {
      const response = await request(app).patch("/store/receiving-details")
        .query({ tenantId: "tenant-a" })
        .send({
          method: "card_to_card",
          accountHolderName: "Seller Example",
          cardNumber: "6037999309248265"
        });

      expect(response.status).toBe(200);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.body).toEqual({
        status: "saved",
        version: "1",
        method: "card_to_card",
        cardLastFour: "8265",
        ibanLastFour: null
      });
      expect(JSON.stringify(response.body)).not.toContain("6037999309248265");
      const save = statements.find(item => item.sql.includes("INSERT INTO public.rinovyx_seller_receiving_details"));
      expect(save).toBeDefined();
      expect(save!.values?.[2]).toMatch(/^v1\./u);
      expect(save!.values?.[3]).toMatch(/^v1\./u);
      expect(save!.values).not.toContain("Seller Example");
      expect(save!.values).not.toContain("6037999309248265");
      expect(decryptSellerBankField(String(save!.values?.[2]), "accountHolderName")).toBe("Seller Example");
      expect(decryptSellerBankField(String(save!.values?.[3]), "cardNumber")).toBe("6037999309248265");
      const audit = statements.find(item => item.sql.includes("INSERT INTO public.rinovyx_seller_receiving_detail_events"));
      expect(audit?.values).toEqual(expect.arrayContaining(["created", "card_to_card", "1"]));
      expect(releaseCount).toBe(1);
    } finally {
      if (previousKey === undefined) delete process.env.RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY;
      else process.env.RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY = previousKey;
    }
  });

  it("fails closed when seller receiving encryption is not configured", async () => {
    const previousKey = process.env.RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY;
    delete process.env.RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY;
    const statements: string[] = [];
    let releaseCount = 0;
    const client = {
      async query(sql: string) {
        statements.push(sql);
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return { rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010",
            role: "owner",
            generation: 1,
            version: "1"
          }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release() { releaseCount += 1; }
    };
    const pool = { connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) };
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-receiving-key-failure-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxStoreRouter(pool as never));

    try {
      const response = await request(app).patch("/store/receiving-details")
        .query({ tenantId: "tenant-a" })
        .send({ method: "card_to_card", accountHolderName: "Seller Example", cardNumber: "6037999309248265" });

      expect(response.status).toBe(503);
      expect(response.body).toEqual({ error: "receiving_details_encryption_unavailable" });
      expect(statements.some(sql => sql.includes("INSERT INTO public.rinovyx_seller_receiving_details"))).toBe(false);
      expect(statements).toContain("ROLLBACK");
      expect(releaseCount).toBe(1);
    } finally {
      if (previousKey === undefined) delete process.env.RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY;
      else process.env.RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY = previousKey;
    }
  });

  it("rejects malformed seller receiving-detail payloads before database access", async () => {
    const app = await authenticatedApp();
    const unknownField = await request(app).patch("/store/receiving-details")
      .query({ tenantId: "tenant-a" }).send({ method: "cash_on_handoff", accountNumber: "123" });
    const missingMethod = await request(app).patch("/store/receiving-details")
      .query({ tenantId: "tenant-a" }).send({ accountHolderName: "Seller" });

    expect(unknownField.status).toBe(400);
    expect(unknownField.body).toEqual({ error: "invalid_receiving_details" });
    expect(missingMethod.status).toBe(400);
    expect(missingMethod.body).toEqual({ error: "invalid_receiving_details" });
  });

  it("rejects unauthenticated profile and product requests", async () => {
    const app = express();
    app.use(express.json());
    app.use(createRinovyxStoreRouter(unusedPool as never));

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



  it("delegates the profile read to the Core capability only after tenant authorization", async () => {
    const order: string[] = [];
    let releaseCount = 0;
    const profile = {
      id: "tenant-a",
      name: "Pilot Store",
      business_description: "Home-made goods",
      business_city: "Tehran",
      business_delivery_address_ciphertext: null,
      public_business_email: null,
      public_business_phone: null,
      website_url: null,
      timezone: "Asia/Tehran",
      currency_code: "IRR",
      currency_minor_unit_exponent: 0
    };
    const client = {
      async query(sql: string) {
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          order.push("membership-verified");
          return { rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010",
            role: "owner",
            generation: 1,
            version: "1"
          }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release() { releaseCount += 1; }
    };
    const pool = {
      connect: async () => client,
      query: async () => ({ rows: [], rowCount: 0 })
    };
    const sellerStoreCapability = {
      readProfile: vi.fn(async () => {
        order.push("core-profile-read");
        return profile;
      })
    } as unknown as RinovyxSellerStoreCapabilityPort;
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
    app.use(createRinovyxStoreRouter(pool as never, sellerStoreCapability));

    const response = await request(app).get("/store/profile").query({ tenantId: "tenant-a" });

    expect(response.status).toBe(200);
    expect(response.body.store).toMatchObject({ id: "tenant-a", name: "Pilot Store", businessCity: "Tehran" });
    expect(sellerStoreCapability.readProfile).toHaveBeenCalledOnce();
    expect(order).toEqual(["membership-verified", "core-profile-read"]);
    expect(releaseCount).toBe(1);
  });


  it("delegates seller profile and storefront lifecycle writes to Core after authorization", async () => {
    const order: string[] = [];
    let releaseCount = 0;
    const client = {
      async query(sql: string) {
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          order.push("membership-verified");
          return { rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010",
            role: "owner",
            status: "active",
            generation: 1,
            version: "1"
          }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO public.rinovyx_seller_activity_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000098" }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
          order.push("security-audit-written");
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000099" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release() { releaseCount += 1; }
    };
    const pool = {
      connect: async () => client,
      query: async () => ({ rows: [], rowCount: 0 })
    };
    const sellerStoreCapability = {
      readProfile: vi.fn(async () => ({
        id: "tenant-a",
        name: "Updated Pilot Store",
        business_description: "Home-made goods",
        business_city: "Tehran",
        business_delivery_address_ciphertext: "v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.YWJj",
        public_business_email: null,
        public_business_phone: "+989121234567",
        website_url: null,
        timezone: "Asia/Tehran",
        currency_code: "IRR",
        currency_minor_unit_exponent: 0
      })),
      updateProfile: vi.fn(async (_transaction: unknown, _principal: unknown, updates: unknown) => {
        order.push("core-profile-updated");
        expect(updates).toEqual(expect.arrayContaining([
          { field: "name", value: "Updated Pilot Store" },
          { field: "businessCity", value: "Tehran" }
        ]));
        const addressUpdate = (updates as Array<{ field: string; value: string | null }>)
          .find(update => update.field === "businessDeliveryAddressCiphertext");
        expect(addressUpdate?.value).toMatch(/^v1\./u);
        expect(decryptBuyerContactField(addressUpdate!.value, "sellerDeliveryAddress")).toBe("تهران، خیابان نمونه، پلاک ۱۲");
        return true;
      }),
      readStorefront: vi.fn(async () => ({
        storefront_slug: "pilot-store",
        storefront_status: "draft",
        storefront_published_at: null
      })),
      configureStorefront: vi.fn(async () => {
        order.push("core-storefront-configured");
        return "updated" as const;
      }),
      publishStorefront: vi.fn(async () => {
        order.push("core-storefront-published");
        return { outcome: "published" as const, slug: "pilot-store" };
      }),
      unpublishStorefront: vi.fn(async () => {
        order.push("core-storefront-unpublished");
        return { updated: true, slug: "pilot-store" };
      })
    } as unknown as RinovyxSellerStoreCapabilityPort;
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-store-lifecycle-api-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const previousDomain = process.env.RINOVYX_BASE_DOMAIN;
    const previousContactKey = process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY;
    process.env.RINOVYX_BASE_DOMAIN = "rinovyx.ir";
    process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = Buffer.alloc(32, 0x5a).toString("base64");
    try {
      const app = express();
      app.use((_request, response, next) => {
        response.locals.authenticatedPrincipal = principal;
        next();
      });
      app.use(express.json());
      app.use(createRinovyxStoreRouter(pool as never, sellerStoreCapability));

      const profile = await request(app).patch("/store/profile")
        .query({ tenantId: "tenant-a" }).send({ name: "Updated Pilot Store", businessCity: "Tehran", businessDeliveryAddress: "تهران، خیابان نمونه، پلاک ۱۲" });
      const readStorefront = await request(app).get("/store/storefront")
        .query({ tenantId: "tenant-a" });
      const configureStorefront = await request(app).patch("/store/storefront")
        .query({ tenantId: "tenant-a" }).send({ slug: "pilot-store" });
      const publishStorefront = await request(app).post("/store/storefront/publish")
        .query({ tenantId: "tenant-a" }).send({});
      const unpublishStorefront = await request(app).post("/store/storefront/unpublish")
        .query({ tenantId: "tenant-a" }).send({});

      expect(profile.status).toBe(200);
      expect(readStorefront.status).toBe(200);
      expect(configureStorefront.status).toBe(200);
      expect(publishStorefront.status).toBe(200);
      expect(unpublishStorefront.status).toBe(200);
      expect(sellerStoreCapability.updateProfile).toHaveBeenCalledOnce();
      expect(sellerStoreCapability.readStorefront).toHaveBeenCalledOnce();
      expect(sellerStoreCapability.configureStorefront).toHaveBeenCalledOnce();
      expect(sellerStoreCapability.publishStorefront).toHaveBeenCalledOnce();
      expect(sellerStoreCapability.unpublishStorefront).toHaveBeenCalledOnce();
      expect(order).toContain("security-audit-written");
      expect(order.filter(value => value === "security-audit-written")).toHaveLength(4);
      expect(releaseCount).toBe(5);
    } finally {
      if (previousDomain === undefined) delete process.env.RINOVYX_BASE_DOMAIN;
      else process.env.RINOVYX_BASE_DOMAIN = previousDomain;
      if (previousContactKey === undefined) delete process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY;
      else process.env.RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY = previousContactKey;
    }
  });

  it("delegates the product catalogue read to Core only after product.read authorization", async () => {
    const order: string[] = [];
    let releaseCount = 0;
    const product = {
      product_id: "00000000-0000-4000-8000-000000000101",
      name: "Handmade item",
      description: "Pilot catalogue item",
      sku: "HM-001",
      category_code: "home_kitchen_decor",
      price_minor_units: "125000",
      stock_quantity: 4,
      availability_status: "active",
      archived_at: null,
      created_at: new Date("2026-12-16T08:00:00.000Z"),
      updated_at: new Date("2026-12-16T08:00:00.000Z"),
      currency_code: "IRR",
      currency_minor_unit_exponent: 0
    };
    const client = {
      async query(sql: string) {
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          order.push("membership-verified");
          return { rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010",
            role: "owner",
            generation: 1,
            version: "1"
          }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release() { releaseCount += 1; }
    };
    const pool = {
      connect: async () => client,
      query: async () => ({ rows: [], rowCount: 0 })
    };
    const sellerStoreCapability = {
      readProfile: vi.fn(async () => null),
      readProducts: vi.fn(async (_transaction: unknown, _principal: unknown, includeArchived: boolean) => {
        order.push("core-catalogue-read");
        expect(includeArchived).toBe(false);
        return [product];
      })
    } as unknown as RinovyxSellerStoreCapabilityPort;
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-catalogue-api-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxStoreRouter(pool as never, sellerStoreCapability));

    const response = await request(app).get("/store/products")
      .query({ tenantId: "tenant-a", includeArchived: "false" });

    expect(response.status).toBe(200);
    expect(response.body.products).toHaveLength(1);
    expect(response.body.products[0]).toMatchObject({
      productId: product.product_id,
      name: "Handmade item",
      price: "125000",
      currencyCode: "IRR"
    });
    expect(sellerStoreCapability.readProducts).toHaveBeenCalledOnce();
    expect(order).toEqual(["membership-verified", "core-catalogue-read"]);
    expect(releaseCount).toBe(1);
  });

  it("delegates product creation to Core after tenant, capacity, and currency checks", async () => {
    const order: string[] = [];
    let releaseCount = 0;
    const client = {
      async query(sql: string) {
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          order.push("membership-verified");
          return { rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010",
            role: "owner",
            generation: 1,
            version: "1"
          }], rowCount: 1 };
        }
        if (sql.includes("infinyx_get_active_merchant_suspension")) {
          order.push("suspension-checked");
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes("FROM tenants WHERE id = $1 FOR UPDATE")) {
          order.push("store-locked");
          return { rows: [{
            id: "tenant-a",
            currency_code: "IRR",
            currency_minor_unit_exponent: 0
          }], rowCount: 1 };
        }
        if (sql.includes("SELECT count(*)::int AS active_count")) {
          order.push("capacity-checked");
          return { rows: [{ active_count: 0 }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO public.rinovyx_seller_activity_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000098" }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
          order.push("audit-written");
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000099" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release() { releaseCount += 1; }
    };
    const pool = {
      connect: async () => client,
      query: async () => ({ rows: [], rowCount: 0 })
    };
    const sellerStoreCapability = {
      readProfile: vi.fn(async () => null),
      readProducts: vi.fn(async () => []),
      createProduct: vi.fn(async (_transaction: unknown, _principal: unknown, productId: string, product: {
        name: string; description: string | null; sku: string | null;
        categoryCode: string | null; priceMinorUnits: string; stockQuantity: number | null;
      }) => {
        order.push("core-product-created");
        expect(productId).toMatch(/^[0-9a-f-]{36}$/iu);
        expect(product).toEqual({
          name: "Handmade item",
          description: "Pilot listing",
          sku: "HM-001",
          categoryCode: "home_kitchen_decor",
          priceMinorUnits: "125000",
          stockQuantity: 2
        });
      })
    } as unknown as RinovyxSellerStoreCapabilityPort;
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-product-create-api-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxStoreRouter(pool as never, sellerStoreCapability));

    const response = await request(app)
      .post("/store/products")
      .query({ tenantId: "tenant-a" })
      .send({
        name: "Handmade item",
        description: "Pilot listing",
        sku: "HM-001",
        price: "125000",
        categoryCode: "home_kitchen_decor",
        stockQuantity: 2
      });

    expect(response.status).toBe(201);
    expect(response.body.productId).toMatch(/^[0-9a-f-]{36}$/iu);
    expect(sellerStoreCapability.createProduct).toHaveBeenCalledOnce();
    expect(order).toEqual([
      "membership-verified",
      "suspension-checked",
      "store-locked",
      "capacity-checked",
      "core-product-created",
      "audit-written"
    ]);
    expect(releaseCount).toBe(1);
  });

  it("delegates product archiving to Core after authorization and product locking", async () => {
    const order: string[] = [];
    let releaseCount = 0;
    const client = {
      async query(sql: string) {
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          order.push("membership-verified");
          return { rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010",
            role: "owner",
            generation: 1,
            version: "1"
          }], rowCount: 1 };
        }
        if (sql.includes("infinyx_get_active_merchant_suspension")) {
          order.push("suspension-checked");
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes("SELECT id FROM tenants WHERE id = $1 FOR UPDATE")) {
          order.push("store-locked");
          return { rows: [{ id: "tenant-a" }], rowCount: 1 };
        }
        if (sql.includes("SELECT archived_at FROM products")) {
          order.push("product-locked");
          return { rows: [{ archived_at: null }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO public.rinovyx_seller_activity_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000098" }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
          order.push("audit-written");
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000099" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release() { releaseCount += 1; }
    };
    const pool = {
      connect: async () => client,
      query: async () => ({ rows: [], rowCount: 0 })
    };
    const sellerStoreCapability = {
      readProfile: vi.fn(async () => null),
      readProducts: vi.fn(async () => []),
      archiveProduct: vi.fn(async (_transaction: unknown, _principal: unknown, productId: string, archived: boolean) => {
        order.push("core-product-archive");
        expect(productId).toBe("00000000-0000-4000-8000-000000000101");
        expect(archived).toBe(true);
        return true;
      })
    } as unknown as RinovyxSellerStoreCapabilityPort;
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-product-archive-api-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxStoreRouter(pool as never, sellerStoreCapability));

    const response = await request(app)
      .patch("/store/products/00000000-0000-4000-8000-000000000101/archive")
      .query({ tenantId: "tenant-a" })
      .send({ archived: true });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "archived" });
    expect(sellerStoreCapability.archiveProduct).toHaveBeenCalledOnce();
    expect(order).toEqual([
      "membership-verified",
      "suspension-checked",
      "store-locked",
      "product-locked",
      "core-product-archive",
      "audit-written"
    ]);
    expect(releaseCount).toBe(1);
  });

  it("delegates product updates to Core only after product.update authorization", async () => {
    const order: string[] = [];
    let releaseCount = 0;
    const client = {
      async query(sql: string) {
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          order.push("membership-verified");
          return { rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010",
            role: "owner",
            generation: 1,
            version: "1"
          }], rowCount: 1 };
        }
        if (sql.includes("infinyx_get_active_merchant_suspension")) {
          order.push("suspension-checked");
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes("INSERT INTO public.rinovyx_seller_activity_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000098" }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
          order.push("audit-written");
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000099" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release() { releaseCount += 1; }
    };
    const pool = {
      connect: async () => client,
      query: async () => ({ rows: [], rowCount: 0 })
    };
    const sellerStoreCapability = {
      readProfile: vi.fn(async () => null),
      readProducts: vi.fn(async () => []),
      updateProduct: vi.fn(async (_transaction: unknown, _principal: unknown, productId: string, updates: readonly { field: string; value: string | null }[]) => {
        order.push("core-product-update");
        expect(productId).toBe("00000000-0000-4000-8000-000000000101");
        expect(updates).toEqual([{ field: "name", value: "Updated handmade item" }]);
        return true;
      })
    } as unknown as RinovyxSellerStoreCapabilityPort;
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-product-update-api-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxStoreRouter(pool as never, sellerStoreCapability));

    const response = await request(app)
      .patch("/store/products/00000000-0000-4000-8000-000000000101")
      .query({ tenantId: "tenant-a" })
      .send({ name: "Updated handmade item" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "updated" });
    expect(sellerStoreCapability.updateProduct).toHaveBeenCalledOnce();
    expect(order.indexOf("membership-verified")).toBeLessThan(order.indexOf("core-product-update"));
    expect(order).toEqual(["membership-verified", "suspension-checked", "core-product-update", "audit-written"]);
    expect(releaseCount).toBe(1);
  });

  it("does not delegate product updates for a viewer without product.update permission", async () => {
    let releaseCount = 0;
    const client = {
      async query(sql: string) {
        if (sql.includes("infinyx_get_current_tenant_membership")) {
          return { rows: [{
            membership_id: "00000000-0000-4000-8000-000000000010",
            role: "viewer",
            generation: 1,
            version: "1"
          }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO public.rinovyx_seller_activity_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000098" }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000099" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      release() { releaseCount += 1; }
    };
    const pool = {
      connect: async () => client,
      query: async () => ({ rows: [], rowCount: 0 })
    };
    const sellerStoreCapability = {
      readProfile: vi.fn(async () => null),
      readProducts: vi.fn(async () => []),
      updateProduct: vi.fn(async () => true)
    } as unknown as RinovyxSellerStoreCapabilityPort;
    const principal = await createTestPrincipal({
      issuer: "https://issuer.infinyx.test",
      audience: "infinyx-test",
      subject: "rinovyx-viewer-product-update-test",
      userId: "00000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use(express.json());
    app.use(createRinovyxStoreRouter(pool as never, sellerStoreCapability));

    const response = await request(app)
      .patch("/store/products/00000000-0000-4000-8000-000000000101")
      .query({ tenantId: "tenant-a" })
      .send({ name: "Unauthorized update" });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "tenant_not_found" });
    expect(sellerStoreCapability.updateProduct).not.toHaveBeenCalled();
    expect(releaseCount).toBe(1);
  });

  it("never invokes the Core capability when tenant membership is missing", async () => {
    let connectCount = 0;
    const tenantStatements: string[] = [];
    const auditStatements: string[] = [];
    const sellerStoreCapability = {
      readProfile: vi.fn(async () => null)
    } as unknown as RinovyxSellerStoreCapabilityPort;
    const pool = {
      async connect() {
        connectCount += 1;
        if (connectCount === 1) {
          return {
            async query(sql: string) {
              tenantStatements.push(sql);
              if (sql.includes("infinyx_get_current_tenant_membership")) {
                return { rows: [], rowCount: 0 };
              }
              return { rows: [], rowCount: 1 };
            },
            release() {}
          };
        }
        return {
          async query(sql: string) {
            auditStatements.push(sql);
            if (sql.includes("INSERT INTO public.rinovyx_seller_activity_events")) {
          return { rows: [{ event_id: "00000000-0000-4000-8000-000000000098" }], rowCount: 1 };
        }
        if (sql.includes("INSERT INTO security_audit_events")) {
              return { rows: [{ event_id: "00000000-0000-4000-8000-000000000099" }], rowCount: 1 };
            }
            return { rows: [], rowCount: 1 };
          },
          release() {}
        };
      },
      async query() { return { rows: [], rowCount: 0 }; }
    };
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
    app.use(createRinovyxStoreRouter(pool as never, sellerStoreCapability));

    const response = await request(app).get("/store/profile").query({ tenantId: "tenant-a" });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "tenant_not_found" });
    expect(sellerStoreCapability.readProfile).not.toHaveBeenCalled();
    expect(tenantStatements.at(-1)).toBe("ROLLBACK");
    expect(auditStatements.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(true);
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
    const jpeg = await request(app)
      .post("/store/products/00000000-0000-4000-8000-000000000002/image")
      .query({ tenantId: "tenant-a" })
      .set("Content-Type", "image/jpeg")
      .send(Buffer.from([0xff,0xd8,0xff,0xd9]));
    expect(jpeg.status).toBe(415);
  });



  it("normalizes valid PNG bytes before requiring an attested private object store", async () => {
    const previousStorage = process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED;
    delete process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED;
    try {
      const app = await authenticatedApp();
      const response = await request(app)
        .post("/store/products/00000000-0000-4000-8000-000000000002/image")
        .query({ tenantId: "tenant-a" })
        .set("Content-Type", "image/png")
        .send(validPngWithMetadata());
      expect(response.status).toBe(503);
      expect(response.body).toEqual({ error: "private_object_storage_unavailable" });
    } finally {
      if (previousStorage === undefined) delete process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED;
      else process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED = previousStorage;
    }
  });

  it("rejects unsupported PNG decoding modes before reaching object storage", async () => {
    const source = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==",
      "base64"
    );
    const interlaced = rewritePngHeader(source, header => { header[12] = 1; });
    const app = await authenticatedApp();
    const response = await request(app)
      .post("/store/products/00000000-0000-4000-8000-000000000002/image")
      .query({ tenantId: "tenant-a" })
      .set("Content-Type", "image/png")
      .send(interlaced);
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "unsafe_or_unsupported_product_image" });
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

  it("accepts a structurally valid PNG larger than five MiB without a separate per-image cap", async () => {
    const previousStorage = process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED;
    delete process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED;
    try {
      const source = validPngWithMetadata();
      const largeMetadata = pngChunk("tEXt", Buffer.concat([
        Buffer.from("Note\\0", "latin1"), Buffer.alloc(6 * 1024 * 1024, 65)
      ]));
      const expanded = Buffer.concat([
        source.subarray(0, source.length - 12),
        largeMetadata,
        source.subarray(source.length - 12)
      ]);
      const app = await authenticatedApp();
      const response = await request(app)
        .post("/store/products/00000000-0000-4000-8000-000000000002/image")
        .query({ tenantId: "tenant-a" })
        .set("Content-Type", "image/png")
        .send(expanded);
      // The request parser and PNG normalizer accept the >5 MiB source;
      // the expected 503 is the separate, intentional private-storage gate.
      expect(response.status).toBe(503);
      expect(response.body).toEqual({ error: "private_object_storage_unavailable" });
    } finally {
      if (previousStorage === undefined) delete process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED;
      else process.env.RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED = previousStorage;
    }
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
    app.use(createRinovyxStoreRouter(unusedPool as never));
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

  it("rejects all Store currency changes until the approved currency-selection flow exists", async () => {
    const app = await authenticatedApp();
    const validCurrencyChange = await request(app)
      .patch("/store/profile")
      .query({ tenantId: "tenant-a" })
      .send({ currencyCode: "EUR" });
    expect(validCurrencyChange.status).toBe(400);
    expect(validCurrencyChange.body).toEqual({ error: "invalid_store_profile_fields" });

    const precisionChange = await request(app)
      .patch("/store/profile")
      .query({ tenantId: "tenant-a" })
      .send({ currencyMinorUnitExponent: 2 });
    expect(precisionChange.status).toBe(400);
    expect(precisionChange.body).toEqual({ error: "invalid_store_profile_fields" });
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
      .send({ name: "Item", price: "10.00", categoryCode: "apparel_bags_shoes", stockQuantity: 1.5 });
    const negative = await request(app).post("/store/products").query({ tenantId: "tenant-a" })
      .send({ name: "Item", price: "10.00", categoryCode: "apparel_bags_shoes", stockQuantity: -1 });
    const oversized = await request(app).post("/store/products").query({ tenantId: "tenant-a" })
      .send({ name: "Item", price: "10.00", categoryCode: "apparel_bags_shoes", stockQuantity: 2147483648 });
    expect(fractional.status).toBe(400);
    expect(negative.status).toBe(400);
    expect(oversized.status).toBe(400);
  });

  it("accepts the combined apparel, bags and shoes V1 category", async () => {
    const app = await authenticatedApp();
    const apparel = await request(app).post("/store/products")
      .query({ tenantId: "tenant-a" })
      .send({ name: "Shirt", price: "10.00", categoryCode: "apparel_bags_shoes" });
    const bagsShoes = await request(app).post("/store/products")
      .query({ tenantId: "tenant-a" })
      .send({ name: "Shoes", price: "10.00", categoryCode: "apparel_bags_shoes" });
    const updateApparel = await request(app)
      .patch("/store/products/00000000-0000-4000-8000-000000000002")
      .query({ tenantId: "tenant-a" }).send({ categoryCode: "apparel_bags_shoes" });
    const updateBagsShoes = await request(app)
      .patch("/store/products/00000000-0000-4000-8000-000000000003")
      .query({ tenantId: "tenant-a" }).send({ categoryCode: "apparel_bags_shoes" });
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
});
