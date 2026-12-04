import { app } from "./api/app.js";
import { createPrivateAlphaCore } from "./core/private-alpha-core.js";
import { loadConfig } from "./core/config.js";
import { logger } from "./core/logger.js";
import { startServerRuntime } from "./core/server-runtime.js";

const config = loadConfig();
const core = createPrivateAlphaCore(config.AUDIT_DB_PATH);

await startServerRuntime({
  app,
  core,
  process,
  exit: (code) => process.exit(code),
  logger,
  host: config.HOST,
  port: config.PORT,
  environment: config.NODE_ENV,
  shutdownBudgetMs: 30_000
});
