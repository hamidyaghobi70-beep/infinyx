import express from "express";
import { describe, expect, it } from "vitest";
import { createAuthenticatedApiApp } from "../../src/api/authenticated-app.js";
import type { Pool } from "pg";
import type { OidcBffConfiguration } from "../../src/web/oidc-bff.js";

const base = {
  pool: {} as Pool,
  oidc: {} as OidcBffConfiguration,
  sessionEncryptionKey: Buffer.alloc(32),
  transactionEncryptionKey: Buffer.alloc(32),
  rateLimitHashKey: Buffer.alloc(32, 17),
  apiAudience: "infinyx-api",
  router: express.Router()
};

describe("authenticated API app composition", () => {
  it("rejects a missing API resource audience before initializing OIDC", async () => {
    await expect(createAuthenticatedApiApp({
      ...base,
      apiAudience: " "
    })).rejects.toThrow("Invalid API audience configuration.");
  });

  it("rejects control characters in the API audience", async () => {
    await expect(createAuthenticatedApiApp({
      ...base,
      apiAudience: "infinyx-api\u0000"
    })).rejects.toThrow("Invalid API audience configuration.");
  });

  it("requires an Express router before initializing OIDC", async () => {
    await expect(createAuthenticatedApiApp({
      ...base,
      router: null as never
    })).rejects.toThrow("An authenticated API router is required.");
  });
});
