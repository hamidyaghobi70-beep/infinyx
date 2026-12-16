import { createHash } from "node:crypto";
import { Router } from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApiApp } from "../../src/api/app.js";
import {
  createRinovyxPublicAgenticApi,
  parseRinovyxPublicMarketingDraftInput
} from "../../src/api/rinovyx-public-agentic-api-router.js";

const valid = {
  product: {
    name: "مانتو کتان",
    description: "مانتو کتان سبک با آستین بلند",
    category: "apparel",
    attributes: [
      { name: "جنس", value: "کتان" },
      { name: "رنگ", value: "سبز زیتونی" }
    ]
  },
  channel: "instagram",
  goal: "consideration",
  persona: "hana",
  language: "fa",
  variants: 3
};

const apiToken = "rvx_live_0123456789abcdef01234567." + Buffer.alloc(32, 7).toString("base64url");
const apiDigest = createHash("sha256").update(apiToken).digest();

function fakeAgenticApiPool() {
  const operations = new Map<string, {
    reservationId: string;
    fingerprint: string;
    operationId: string;
    state: "RESERVED" | "DISPATCHED" | "COMPLETED" | "UNKNOWN_OUTCOME";
    result?: unknown;
  }>();
  const counters = new Map<string, number>();
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK" ||
          sql.startsWith("SELECT set_config")) return { rows: [], rowCount: 0 };
      if (sql.includes("rinovyx_agentic_engine_reserve_with_quota")) {
        const [tenantId, operationId, idempotencyKey, _operation, fingerprint, reservationId] = values as string[];
        const existing = operations.get(idempotencyKey!);
        if (existing) {
          if (existing.fingerprint !== fingerprint || existing.operationId !== operationId) {
            throw Object.assign(new Error("unique conflict"), { code: "23505" });
          }
          return { rows: [{ reservation_id: existing.reservationId, replay: true }], rowCount: 1 };
        }
        operations.set(idempotencyKey!, {
          reservationId: reservationId!,
          fingerprint: fingerprint!,
          operationId: operationId!,
          state: "RESERVED"
        });
        return { rows: [{ reservation_id: reservationId, replay: false }], rowCount: 1 };
      }
      if (sql.includes("rinovyx_agentic_engine_mark_dispatched")) {
        const reservationId = String(values[1]);
        const operation = [...operations.values()].find(item => item.reservationId === reservationId);
        if (operation) operation.state = "DISPATCHED";
        return { rows: [{ dispatched: true }], rowCount: 1 };
      }
      if (sql.includes("rinovyx_agentic_engine_complete")) {
        const reservationId = String(values[1]);
        const operation = [...operations.values()].find(item => item.reservationId === reservationId);
        if (operation) {
          operation.state = "COMPLETED";
          operation.result = JSON.parse(String(values[6]));
        }
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("rinovyx_agentic_engine_get_completed")) {
        const operationId = String(values[1]);
        const operation = [...operations.values()].find(item => item.operationId === operationId);
        return {
          rows: operation?.state === "COMPLETED"
            ? [{ result: operation.result, usage_quantity: "1", usage_unit: "operation" }]
            : [],
          rowCount: operation?.state === "COMPLETED" ? 1 : 0
        };
      }
      if (sql.includes("rinovyx_agentic_engine_get_status")) {
        const operation = [...operations.values()].find(item => item.operationId === values[1]);
        return {
          rows: operation
            ? [{ operation_id: operation.operationId, state: operation.state, updated_at: new Date() }]
            : [],
          rowCount: operation ? 1 : 0
        };
      }
      if (sql.includes("rinovyx_agentic_engine_mark_unknown")) {
        const operation = [...operations.values()].find(item => item.reservationId === values[1]);
        if (operation) operation.state = "UNKNOWN_OUTCOME";
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release: (_error?: Error) => undefined
  };
  const pool = {
    connect: async () => client,
    query: async (sql: string, values: unknown[] = []) => {
      if (sql.includes("rinovyx_agentic_api_key_lookup")) {
        return {
          rows: [{
            tenant_id: "tenant-1",
            key_hash: apiDigest,
            scopes: ["marketing.draft"],
            expires_at: new Date(Date.now() + 60_000),
            revoked_at: null
          }],
          rowCount: 1
        };
      }
      if (sql.includes("rinovyx_agentic_api_key_touch")) {
        return { rows: [{ touched: true }], rowCount: 1 };
      }
      if (sql.includes("WITH expired AS")) return { rows: [], rowCount: 0 };
      if (sql.includes("INSERT INTO api_rate_limit_counters")) {
        const key = String(values[0]);
        const total = (counters.get(key) ?? 0) + 1;
        counters.set(key, total);
        return { rows: [{ total_hits: total, reset_at: new Date(Date.now() + 60_000) }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }
  };
  return pool;
}

describe("RINOVYX public marketing API request contract", () => {
  it("accepts a bounded Persian product draft request", () => {
    expect(parseRinovyxPublicMarketingDraftInput(valid)).toMatchObject({
      product: { name: "مانتو کتان", category: "apparel", priceProvided: false },
      channel: "instagram",
      goal: "consideration",
      persona: "hana",
      variants: 3
    });
  });

  it("records but does not promote caller-supplied price to trusted context", () => {
    const parsed = parseRinovyxPublicMarketingDraftInput({
      ...valid,
      product: {
        ...valid.product,
        price: { amount: 1250000, currency: "IRR" }
      }
    });
    expect(parsed?.product.priceProvided).toBe(true);
    expect(parsed?.product).not.toHaveProperty("price");
  });

  it("rejects tenant IDs, product IDs, and unknown fields from callers", () => {
    expect(parseRinovyxPublicMarketingDraftInput({ ...valid, tenantId: "other-tenant" })).toBeNull();
    expect(parseRinovyxPublicMarketingDraftInput({ ...valid, productId: "00000000-0000-4000-8000-000000000001" })).toBeNull();
    expect(parseRinovyxPublicMarketingDraftInput({
      ...valid,
      product: { ...valid.product, verified: true }
    })).toBeNull();
  });

  it("rejects unsupported language, channel, persona and goal", () => {
    expect(parseRinovyxPublicMarketingDraftInput({ ...valid, language: "en" })).toBeNull();
    expect(parseRinovyxPublicMarketingDraftInput({ ...valid, channel: "tiktok" })).toBeNull();
    expect(parseRinovyxPublicMarketingDraftInput({ ...valid, persona: "system" })).toBeNull();
    expect(parseRinovyxPublicMarketingDraftInput({ ...valid, goal: "guaranteed_sales" })).toBeNull();
  });

  it("bounds and validates product attributes", () => {
    expect(parseRinovyxPublicMarketingDraftInput({
      ...valid,
      product: { ...valid.product, attributes: Array.from({ length: 41 }, () => ({ name: "جنس", value: "کتان" })) }
    })).toBeNull();
    expect(parseRinovyxPublicMarketingDraftInput({
      ...valid,
      product: { ...valid.product, attributes: [{ name: "جنس", value: 42 }] }
    })).toBeNull();
  });

  it("rejects malformed or ambiguous price data even though price is not used", () => {
    expect(parseRinovyxPublicMarketingDraftInput({
      ...valid,
      product: { ...valid.product, price: { amount: -1, currency: "IRR" } }
    })).toBeNull();
    expect(parseRinovyxPublicMarketingDraftInput({
      ...valid,
      product: { ...valid.product, price: { amount: 100, currency: "usd", extra: true } }
    })).toBeNull();
  });

  it("authenticates before parsing the bounded public API request body", async () => {
    const middleware = Router();
    middleware.use((req, res, next) => {
      if (req.get("authorization") !== "Bearer test-key") {
        res.status(401).json({ error: "unauthorized" });
        return;
      }
      next();
    });
    const router = Router();
    router.post("/marketing/drafts", (_req, res) => res.status(200).json({ ok: true }));
    const app = createApiApp({ agenticPublicApi: { middleware, router } });

    const unauthenticated = await request(app)
      .post("/v1/marketing/drafts")
      .set("Content-Type", "application/json")
      .send("{" + "x".repeat(40_000) + "}");
    expect(unauthenticated.status).toBe(401);

    const oversized = await request(app)
      .post("/v1/marketing/drafts")
      .set("Authorization", "Bearer test-key")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ value: "x".repeat(40_000) }));
    expect(oversized.status).toBe(413);
  });

  it("creates, replays, conflicts and reports a tenant-scoped draft operation", async () => {
    const pool = fakeAgenticApiPool();
    const api = createRinovyxPublicAgenticApi(pool as never, Buffer.alloc(32, 9));
    const app = createApiApp({ agenticPublicApi: api });
    const body = {
      product: {
        name: "مانتو کتان",
        description: "مانتو کتان سبک با آستین بلند",
        category: "apparel",
        attributes: [{ name: "جنس", value: "کتان" }, { name: "رنگ", value: "سبز زیتونی" }]
      },
      channel: "instagram",
      goal: "consideration",
      persona: "hana",
      language: "fa",
      variants: 3
    };

    const first = await request(app).post("/v1/marketing/drafts")
      .set("Authorization", "Bearer " + apiToken)
      .set("Idempotency-Key", "integration-draft-1")
      .send(body);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      status: "completed",
      engine_version: "1.1.0",
      policy_version: "rinovyx-public-marketing-v1",
      replayed: false
    });
    expect(first.body.variants).toHaveLength(3);
    expect(first.body.warnings).toContain("تمام اطلاعات محصول از درخواست مشتری دریافت شده و تأیید مستقل پلتفرم محسوب نمی‌شود.");

    const replay = await request(app).post("/v1/marketing/drafts")
      .set("Authorization", "Bearer " + apiToken)
      .set("Idempotency-Key", "integration-draft-1")
      .send(body);
    expect(replay.status).toBe(200);
    expect(replay.body.replayed).toBe(true);

    const conflict = await request(app).post("/v1/marketing/drafts")
      .set("Authorization", "Bearer " + apiToken)
      .set("Idempotency-Key", "integration-draft-1")
      .send({ ...body, product: { ...body.product, name: "کیف چرمی" } });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe("idempotency_conflict");

    const status = await request(app).get("/v1/operations/" + first.body.operation_id)
      .set("Authorization", "Bearer " + apiToken);
    expect(status.status).toBe(200);
    expect(status.body).toMatchObject({ operation_id: first.body.operation_id, status: "completed" });
  });

  it("defaults persona and variants without inventing product facts", () => {
    const parsed = parseRinovyxPublicMarketingDraftInput({
      product: { name: "محصول آزمایشی" },
      channel: "website",
      goal: "awareness"
    });
    expect(parsed).toMatchObject({ persona: "hana", variants: 3, product: { description: null, category: null, attributes: [] } });
  });
});
