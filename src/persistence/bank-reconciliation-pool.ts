import { Pool } from "pg";
import {
  buildPostgresPoolConfig,
  type PostgresEnvironment
} from "./postgres-pool-config.js";

export function createBankReconciliationPool(
  environment: PostgresEnvironment = process.env
): Pool {
  const databaseUrl = environment.BANK_RECONCILIATION_DATABASE_URL;
  const ca = environment.BANK_RECONCILIATION_DATABASE_SSL_CA;
  const servername = environment.BANK_RECONCILIATION_DATABASE_SSL_SERVERNAME;
  if (!databaseUrl || !ca || !servername) {
    throw new Error("Dedicated bank reconciliation database credentials and strict TLS are required.");
  }

  const config = buildPostgresPoolConfig({
    NODE_ENV: environment.NODE_ENV,
    DATABASE_URL: databaseUrl,
    DATABASE_SSL: "require",
    DATABASE_SSL_CA: ca,
    DATABASE_SSL_SERVERNAME: servername,
    DATABASE_POOL_MAX: "1",
    DATABASE_CONNECTION_TIMEOUT_MS: environment.BANK_RECONCILIATION_CONNECTION_TIMEOUT_MS ?? "5000",
    DATABASE_IDLE_TIMEOUT_MS: environment.BANK_RECONCILIATION_IDLE_TIMEOUT_MS ?? "10000",
    DATABASE_STATEMENT_TIMEOUT_MS: "10000"
  });

  return new Pool({
    ...config,
    application_name: "rinovyx-bank-reconciliation",
    max: 1
  });
}
