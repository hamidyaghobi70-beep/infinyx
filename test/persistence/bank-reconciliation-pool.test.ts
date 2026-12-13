import { describe, expect, it, vi } from "vitest";
import { createBankReconciliationPool } from "../../src/persistence/bank-reconciliation-pool.js";

vi.mock("pg", () => ({ Pool: vi.fn(function (this: unknown, config: unknown) {
  return { config, end: vi.fn() };
}) }));

describe("dedicated bank reconciliation database pool", () => {
  it("requires a separate credential and strict TLS configuration", () => {
    expect(() => createBankReconciliationPool({})).toThrow(/credentials and strict TLS/);
  });

  it("uses a single-connection TLS pool for the non-human reconciliation login", () => {
    const pool = createBankReconciliationPool({
      NODE_ENV: "staging",
      BANK_RECONCILIATION_DATABASE_URL: "postgresql://bank_worker:secret@db.example.test:5432/infinyx",
      BANK_RECONCILIATION_DATABASE_SSL_CA: "-----BEGIN CERTIFICATE-----\\nMIIBfake\\n-----END CERTIFICATE-----",
      BANK_RECONCILIATION_DATABASE_SSL_SERVERNAME: "db.example.test"
    }) as unknown as { config: Record<string, unknown> };
    expect(pool.config.application_name).toBe("rinovyx-bank-reconciliation");
    expect(pool.config.max).toBe(1);
    expect(pool.config.ssl).toMatchObject({ rejectUnauthorized: true, servername: "db.example.test" });
  });
});
