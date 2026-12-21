import express from "express";
import request from "supertest";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { createRinovyxAgenticApiKeyAuthMiddleware, requireRinovyxAgenticApiKeyScope } from "../../src/api/rinovyx-agentic-api-key-auth.js";

const token = "rvx_live_0123456789abcdef01234567." + Buffer.alloc(32, 7).toString("base64url");
const digest = createHash("sha256").update(token).digest();

function makeApp(options: { fail?: boolean; scopes?: string[] } = {}) {
  const calls: string[] = [];
  const query = vi.fn(async (sql: string) => {
    calls.push(sql);
    if (options.fail) throw new Error("database unavailable");
    if (sql.includes("api_key_lookup")) return {
      rows: [{
        tenant_id: "tenant-1",
        key_hash: digest,
        scopes: options.scopes ?? ["marketing.draft"],
        expires_at: new Date(Date.now() + 60_000),
        revoked_at: null
      }]
    };
    return { rows: [{ touched: true }] };
  });
  const app = express();
  app.use(createRinovyxAgenticApiKeyAuthMiddleware({ query } as unknown as Pool));
  app.get("/draft", requireRinovyxAgenticApiKeyScope("marketing.draft"), (_req, res) => {
    res.json({ credential: res.locals.rinovyxAgenticApiKey });
  });
  return { app, calls, query };
}

describe("RINOVYX public API-key authentication middleware", () => {
  it("authenticates a bearer key into a narrow service credential", async () => {
    const { app, calls } = makeApp();
    const response = await request(app).get("/draft").set("Authorization", "Bearer " + token);
    expect(response.status).toBe(200);
    expect(response.body.credential).toEqual({
      tenantId: "tenant-1",
      keyId: "0123456789abcdef01234567",
      scopes: ["marketing.draft"]
    });
    expect(response.body.credential).not.toHaveProperty("token");
    expect(calls).toHaveLength(2);
  });

  it("rejects missing credentials without querying the database", async () => {
    const { app, calls } = makeApp();
    const response = await request(app).get("/draft");
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("unauthorized");
    expect(calls).toHaveLength(0);
  });

  it("does not accept credentials in query parameters", async () => {
    const { app, calls } = makeApp();
    const response = await request(app).get("/draft").query({ access_token: token });
    expect(response.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("returns a generic authentication error when a key is invalid", async () => {
    const { app } = makeApp();
    const response = await request(app).get("/draft").set("Authorization", "Bearer rvx_live_invalid");
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("unauthorized");
    expect(JSON.stringify(response.body)).not.toContain("rvx_live");
  });

  it("fails closed when the credential registry is unavailable", async () => {
    const { app } = makeApp({ fail: true });
    const response = await request(app).get("/draft").set("Authorization", "Bearer " + token);
    expect(response.status).toBe(503);
    expect(response.body.error).toMatchObject({
      code: "temporarily_unavailable",
      retryable: true
    });
  });

  it("enforces scopes independently from successful authentication", async () => {
    const { app } = makeApp({ scopes: ["marketing.performance.read"] });
    const response = await request(app).get("/draft").set("Authorization", "Bearer " + token);
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("insufficient_scope");
  });
});
