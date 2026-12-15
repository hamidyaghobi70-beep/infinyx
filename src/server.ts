import { app as defaultApp } from "./api/app.js";
import { createRinovyxAuthenticatedApiApp } from "./api/rinovyx-app.js";
import { createPrivateAlphaCore } from "./core/private-alpha-core.js";
import { loadConfig } from "./core/config.js";
import { logger } from "./core/logger.js";
import { startServerRuntime } from "./core/server-runtime.js";
import { createPostgresPool } from "./persistence/postgres-pool.js";
import { assertRinovyxSchemaReady } from "./persistence/rinovyx-schema-readiness.js";
import { RinovyxCompanionConversation } from "./core/rinovyx-companion/conversation.js";
import { createOpenAiCompatibleCompanionProviderFromEnvironment } from "./core/rinovyx-companion/openai-compatible-provider.js";
import { PostgresRinovyxCompanionUsageLedger } from "./agent/rinovyx-companion-usage-ledger.js";

function requiredRuntimeValue(value: string | undefined, name: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Missing required private runtime configuration: ${name}`);
  }
  return value;
}

const config = loadConfig();
const core = createPrivateAlphaCore(config.AUDIT_DB_PATH);
let apiApp = defaultApp;
let closePostgresPool: (() => Promise<void>) | undefined;

try {
  if (config.RINOVYX_AUTHENTICATED_API_ENABLED) {
    const pool = createPostgresPool();
    let closePromise: Promise<void> | undefined;
    closePostgresPool = () => {
      closePromise ??= pool.end();
      return closePromise;
    };

    await pool.query("SELECT 1");
    await assertRinovyxSchemaReady(pool);

    let companionConversation: RinovyxCompanionConversation | undefined;
    if (config.RINOVYX_LLM_ENABLED) {
      const provider = createOpenAiCompatibleCompanionProviderFromEnvironment(process.env);
      if (!provider) throw new Error("Companion model provider configuration is incomplete.");
      const inputRate = config.RINOVYX_LLM_INPUT_COST_PER_MILLION_MICROUSD!;
      const outputRate = config.RINOVYX_LLM_OUTPUT_COST_PER_MILLION_MICROUSD!;
      const maxTurnCost = config.RINOVYX_LLM_MAX_TURN_COST_MICROUSD!;
      companionConversation = new RinovyxCompanionConversation({
        provider,
        usageLedger: new PostgresRinovyxCompanionUsageLedger(pool),
        budget: {
          maxEstimatedTurnCost: maxTurnCost,
          estimateCost: ({ estimatedInputTokens, maxOutputTokens }) => Math.ceil(
            (estimatedInputTokens * inputRate + maxOutputTokens * outputRate) / 1_000_000
          )
        }
      });
    }

    apiApp = await createRinovyxAuthenticatedApiApp({
      pool,
      oidc: {
        issuer: requiredRuntimeValue(config.OIDC_ISSUER, "OIDC_ISSUER"),
        clientId: requiredRuntimeValue(config.OIDC_CLIENT_ID, "OIDC_CLIENT_ID"),
        clientSecret: requiredRuntimeValue(config.OIDC_CLIENT_SECRET, "OIDC_CLIENT_SECRET"),
        redirectUri: requiredRuntimeValue(config.OIDC_REDIRECT_URI, "OIDC_REDIRECT_URI"),
        publicOrigin: requiredRuntimeValue(config.PUBLIC_ORIGIN, "PUBLIC_ORIGIN"),
        platformFinanceMfaPolicy: {
          requiredAcr: requiredRuntimeValue(config.OIDC_MFA_REQUIRED_ACR, "OIDC_MFA_REQUIRED_ACR"),
          requiredAmr: requiredRuntimeValue(config.OIDC_MFA_REQUIRED_AMR, "OIDC_MFA_REQUIRED_AMR"),
          maxAgeSeconds: config.OIDC_MFA_MAX_AGE_SECONDS
        }
      },
      sessionEncryptionKey: Buffer.from(
        requiredRuntimeValue(config.SESSION_ENCRYPTION_KEY_BASE64, "SESSION_ENCRYPTION_KEY_BASE64"),
        "base64"
      ),
      transactionEncryptionKey: Buffer.from(
        requiredRuntimeValue(config.TRANSACTION_ENCRYPTION_KEY_BASE64, "TRANSACTION_ENCRYPTION_KEY_BASE64"),
        "base64"
      ),
      rateLimitHashKey: Buffer.from(
        requiredRuntimeValue(config.RATE_LIMIT_HASH_KEY_BASE64, "RATE_LIMIT_HASH_KEY_BASE64"),
        "base64"
      ),
      apiAudience: requiredRuntimeValue(config.API_AUDIENCE, "API_AUDIENCE"),
      ...(companionConversation ? { companionConversation } : {})
    });

    core.register({
      id: "rinovyx-postgres-pool",
      version: "1.0.0",
      stop: () => closePostgresPool!()
    });
  }

  await startServerRuntime({
    app: apiApp,
    core,
    process,
    exit: (code) => process.exit(code),
    logger,
    host: config.HOST,
    port: config.PORT,
    environment: config.RINOVYX_DEPLOYMENT_ENV === "private-staging"
      ? "private-staging"
      : config.NODE_ENV,
    shutdownBudgetMs: 30_000
  });
} catch (error) {
  if (closePostgresPool) {
    try {
      await closePostgresPool();
    } catch {
      // Preserve the original startup failure.
    }
  }
  throw error;
}
