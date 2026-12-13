import { describe, expect, it, vi } from "vitest";
import { createBankReconciliationPool } from "../../src/persistence/bank-reconciliation-pool.js";
import { buildPostgresPoolConfig } from "../../src/persistence/postgres-pool-config.js";

vi.mock("pg", () => ({
  Pool: class {
    readonly config: unknown;
    constructor(config: unknown) { this.config = config; }
  }
}));
vi.mock("../../src/persistence/postgres-pool-config.js", () => ({
  buildPostgresPoolConfig: vi.fn(() => ({
    connectionString: "postgresql://bank-worker@db.example.test/infinyx",
    max: 5,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 10000,
    statement_timeout: 10000,
    application_name: "infinyx-api",
    ssl: { rejectUnauthorized: true, ca: "test-ca", servername: "db.example.test" }
  }))
}));

describe("dedicated bank reconciliation database pool", () => {
  it("requires a separate credential and strict TLS configuration", () => {
    expect(() => createBankReconciliationPool({})).toThrow(/credentials and strict TLS/);
  });

  it("uses a single-connection TLS pool and a separate service identity URL", () => {
    const pool = createBankReconciliationPool({
      NODE_ENV: "staging",
      BANK_RECONCILIATION_DATABASE_URL: "postgresql://bank_worker:secret@db.example.test:5432/infinyx",
      BANK_RECONCILIATION_DATABASE_SSL_CA: "test-ca",
      BANK_RECONCILIATION_DATABASE_SSL_SERVERNAME: "db.example.test"
    }) as unknown as { config: Record<string, unknown> };
    expect(buildPostgresPoolConfig).toHaveBeenCalledWith(expect.objectContaining({
      DATABASE_URL: "postgresql://bank_worker:secret@db.example.test:5432/infinyx",
      DATABASE_SSL: "require",
      DATABASE_SSL_CA: "test-ca",
      DATABASE_SSL_SERVERNAME: "db.example.test",
      DATABASE_POOL_MAX: "1"
    }));
    expect(pool.config.application_name).toBe("rinovyx-bank-reconciliation");
    expect(pool.config.max).toBe(1);
    expect(pool.config.ssl).toMatchObject({ rejectUnauthorized: true, servername: "db.example.test" });
  });
});
