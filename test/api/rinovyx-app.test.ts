import { describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { createRinovyxAuthenticatedApiApp } from "../../src/api/rinovyx-app.js";
import type { OidcBffConfiguration } from "../../src/web/oidc-bff.js";

const base = {
  pool: { connect() {}, query() {} } as unknown as Pool,
  oidc: {} as OidcBffConfiguration,
  sessionEncryptionKey: Buffer.alloc(32),
  transactionEncryptionKey: Buffer.alloc(32),
  rateLimitHashKey: Buffer.alloc(32, 17),
  apiAudience: "infinyx-api"
};

describe("RINOVYX authenticated app composition", () => {
  it("rejects an invalid database pool before attempting OIDC discovery", async () => {
    await expect(createRinovyxAuthenticatedApiApp({
      ...base,
      pool: null as never
    })).rejects.toThrow("A PostgreSQL pool is required.");
  });

  it("validates the API audience before attempting OIDC discovery", async () => {
    await expect(createRinovyxAuthenticatedApiApp({
      ...base,
      apiAudience: " "
    })).rejects.toThrow("Invalid API audience configuration.");
  });
});
