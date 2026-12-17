import { app as defaultApp } from "./api/app.js";
import { createRinovyxAuthenticatedApiApp } from "./api/rinovyx-app.js";
import { createPrivateAlphaCore } from "./core/private-alpha-core.js";
import { createRinovyxSellerStoreCapability } from "./core/rinovyx-seller-store-capability.js";
import { createRinovyxCustomerReadCapability } from "./core/rinovyx-customer-read-capability.js";
import { createRinovyxCustomerWriteCapability } from "./core/rinovyx-customer-write-capability.js";
import { createRinovyxFollowUpCapability } from "./core/rinovyx-follow-up-capability.js";
import { createRinovyxGrowthReadCapability } from "./core/rinovyx-growth-read-capability.js";
import { createRinovyxDashboardReadCapability } from "./core/rinovyx-dashboard-read-capability.js";
import { createRinovyxOrderReadCapability } from "./core/rinovyx-order-read-capability.js";
import { createRinovyxOrderDraftCapability } from "./core/rinovyx-order-draft-capability.js";
import { createRinovyxOrderFulfillmentCapability } from "./core/rinovyx-order-fulfillment-capability.js";
import { createRinovyxOrderInventoryCapability } from "./core/rinovyx-order-inventory-capability.js";
import { createRinovyxOrderPaymentReceiptCapability } from "./core/rinovyx-order-payment-receipt-capability.js";
import { createRinovyxOrderStateTransitionCapability } from "./core/rinovyx-order-state-transition-capability.js";
import { createRinovyxOrderCaseCapability } from "./core/rinovyx-order-case-capability.js";
import { createRinovyxMarketingAgentCapability } from "./core/rinovyx-marketing-agent-capability.js";
import { createRinovyxMarketingAnalyticsCapability } from "./core/rinovyx-marketing-analytics-capability.js";
import { createRinovyxMarketingRecoveryCapability } from "./core/rinovyx-marketing-recovery-capability.js";
import { RINOVYX_OPENAI_COMPATIBLE_MARKETING_PROVIDER } from "./core/rinovyx-marketing-language-model.js";
import type { CoreModule } from "./core/contracts.js";
import { createRinovyxBusinessReadinessModules } from "./core/rinovyx-business-readiness-modules.js";
import { loadConfig } from "./core/config.js";
import { logger } from "./core/logger.js";
import { startServerRuntime } from "./core/server-runtime.js";
import { createPostgresPool } from "./persistence/postgres-pool.js";
import { assertRinovyxSchemaReady } from "./persistence/rinovyx-schema-readiness.js";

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
let rinovyxCoreModules: readonly CoreModule[] = [];

try {
  if (config.RINOVYX_AUTHENTICATED_API_ENABLED) {
    const pool = createPostgresPool();
    let closePromise: Promise<void> | undefined;
    closePostgresPool = () => {
      closePromise ??= pool.end();
      return closePromise;
    };

    // Fail startup before accepting HTTP traffic if the private database is unavailable.
    await pool.query("SELECT 1");
    await assertRinovyxSchemaReady(pool);

    const sellerStoreCapability = createRinovyxSellerStoreCapability();
    const customerReadCapability = createRinovyxCustomerReadCapability();
    const customerWriteCapability = createRinovyxCustomerWriteCapability();
    const followUpCapability = createRinovyxFollowUpCapability();
    const growthReadCapability = createRinovyxGrowthReadCapability();
    const dashboardReadCapability = createRinovyxDashboardReadCapability();
    const orderReadCapability = createRinovyxOrderReadCapability();
    const orderDraftCapability = createRinovyxOrderDraftCapability();
    const orderInventoryCapability = createRinovyxOrderInventoryCapability();
    const orderStateTransitionCapability = createRinovyxOrderStateTransitionCapability();
    const orderFulfillmentCapability = createRinovyxOrderFulfillmentCapability(orderStateTransitionCapability.port);
    const orderPaymentReceiptCapability = createRinovyxOrderPaymentReceiptCapability();
    const orderCaseCapability = createRinovyxOrderCaseCapability();
    const marketingAgentCapability = createRinovyxMarketingAgentCapability(
      RINOVYX_OPENAI_COMPATIBLE_MARKETING_PROVIDER
    );
    const marketingAnalyticsCapability = createRinovyxMarketingAnalyticsCapability();
    const marketingRecoveryCapability = createRinovyxMarketingRecoveryCapability();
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
      sellerStoreCapability: sellerStoreCapability.port,
      customerReadCapability: customerReadCapability.port,
      customerWriteCapability: customerWriteCapability.port,
      followUpCapability: followUpCapability.port,
      growthReadCapability: growthReadCapability.port,
      dashboardReadCapability: dashboardReadCapability.port,
      orderReadCapability: orderReadCapability.port,
      orderDraftCapability: orderDraftCapability.port,
      orderFulfillmentCapability: orderFulfillmentCapability.port,
      orderInventoryCapability: orderInventoryCapability.port,
      orderPaymentReceiptCapability: orderPaymentReceiptCapability.port,
      orderStateTransitionCapability: orderStateTransitionCapability.port,
      orderCaseCapability: orderCaseCapability.port,
      marketingAgentCapability: marketingAgentCapability.port,
      marketingAnalyticsCapability: marketingAnalyticsCapability.port,
      marketingRecoveryCapability: marketingRecoveryCapability.port
    });

    // Core shutdown runs only after the HTTP server has drained. Register the
    // pool as a lifecycle resource so it is closed after requests have stopped.
    core.register({
      id: "rinovyx-postgres-pool",
      version: "1.0.0",
      dependencies: ["audit-persistence"],
      stop: () => closePostgresPool!()
    });
    rinovyxCoreModules = [
      ...createRinovyxBusinessReadinessModules(pool),
      sellerStoreCapability.module,
      customerReadCapability.module,
      customerWriteCapability.module,
      followUpCapability.module,
      growthReadCapability.module,
      dashboardReadCapability.module,
      orderReadCapability.module,
      orderDraftCapability.module,
      orderFulfillmentCapability.module,
      orderInventoryCapability.module,
      orderPaymentReceiptCapability.module,
      orderStateTransitionCapability.module,
      orderCaseCapability.module,
      marketingAgentCapability.module,
      marketingAnalyticsCapability.module,
      marketingRecoveryCapability.module
    ];
    for (const module of rinovyxCoreModules) {
      core.register(module);
    }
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
    shutdownBudgetMs: 30_000,
    ...(config.RINOVYX_AUTHENTICATED_API_ENABLED ? {
      onCoreStarted: async () => {
        for (const module of rinovyxCoreModules) {
          await core.events.publish("rinovyx.core.capability.ready", {
            moduleId: module.id,
            version: module.version
          });
        }
      }
    } : {})
  });
} catch (error) {
  // Covers configuration/discovery/startup failures before the lifecycle
  // controller can complete its normal Core shutdown path.
  if (closePostgresPool) {
    try {
      await closePostgresPool();
    } catch {
      // Preserve the original startup failure; the pool's shutdown error is not
      // allowed to mask the configuration or initialization cause.
    }
  }
  throw error;
}
