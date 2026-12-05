import { app } from "./api/app.js";
import { createRinovyxAuthenticatedApiApp } from "./api/rinovyx-app.js";
import { loadConfig } from "./core/config.js";
import { assertRinovyxPrivatePilotHost, loadRinovyxRuntimeConfig } from "./core/rinovyx-runtime-config.js";
import { createPrivateAlphaCore } from "./core/private-alpha-core.js";
import type { CoreEngine } from "./core/core-engine.js";
import { logger } from "./core/logger.js";
import { startServerRuntime } from "./core/server-runtime.js";
import { createPostgresPool } from "./persistence/postgres-pool.js";
import { assertRinovyxSchemaReady } from "./persistence/rinovyx-schema-readiness.js";
import type { Express } from "express";

const config = loadConfig();
const runtimeConfig = loadRinovyxRuntimeConfig(process.env);
let application: Express = app;
let core: CoreEngine;

if (runtimeConfig.mode === "private-pilot") {
  assertRinovyxPrivatePilotHost(config.HOST);
  const pool = createPostgresPool(process.env);
  try {
    // Fail before opening the HTTP listener if the configured database is not reachable.
    await pool.query("SELECT 1");
    await assertRinovyxSchemaReady(pool);
    application = await createRinovyxAuthenticatedApiApp({
      pool,
      oidc: runtimeConfig.oidc,
      apiAudience: runtimeConfig.apiAudience,
      sessionEncryptionKey: runtimeConfig.sessionEncryptionKey,
      transactionEncryptionKey: runtimeConfig.transactionEncryptionKey,
      rateLimitHashKey: runtimeConfig.rateLimitHashKey
    });
  } catch (error) {
    await pool.end().catch(() => undefined);
    throw error;
  }

  try {
    core = createPrivateAlphaCore(config.AUDIT_DB_PATH);
    // The database pool is host-owned and closes through the Core shutdown lifecycle.
    // It depends on the audit module so reverse-order cleanup closes the pool first.
    core.register({
      id: "rinovyx-postgres-pool",
      version: "1.0.0",
      dependencies: ["audit-persistence"],
      stop: () => pool.end()
    });
  } catch (error) {
    await pool.end().catch(() => undefined);
    throw error;
  }
} else {
  // Default behavior remains the existing private Core/API runtime.
  core = createPrivateAlphaCore(config.AUDIT_DB_PATH);
}

await startServerRuntime({
  app: application,
  core,
  process,
  exit: (code) => process.exit(code),
  logger,
  host: config.HOST,
  port: config.PORT,
  environment: config.NODE_ENV,
  shutdownBudgetMs: 30_000
});
