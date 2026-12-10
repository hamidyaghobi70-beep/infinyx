import { app as defaultApp } from "./api/app.js";
import { createRinovyxAuthenticatedApiApp } from "./api/rinovyx-app.js";
import { createPrivateAlphaCore } from "./core/private-alpha-core.js";
import { loadConfig } from "./core/config.js";
import { logger } from "./core/logger.js";
import { startServerRuntime } from "./core/server-runtime.js";
import { createPostgresPool } from "./persistence/postgres-pool.js";
import { assertRinovyxSchemaReady } from "./persistence/rinovyx-schema-readiness.js";
import { ClamAvInstreamScanner } from "./security/clamav-instream-scanner.js";
import { createPlatformFinanceMfaAssertionIssuer } from "./security/platform-finance-mfa-assertion.js";
import type { RinovyxMediaDependencies } from "./storage/rinovyx-media-dependencies.js";
import { FilesystemPrivateMediaStore } from "./storage/private-media-store.js";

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
    let financePool: ReturnType<typeof createPostgresPool> | undefined;
    let closePromise: Promise<void> | undefined;
    closePostgresPool = () => {
      closePromise ??= Promise.all([pool.end(), ...(financePool ? [financePool.end()] : [])]).then(() => undefined);
      return closePromise;
    };
    financePool = config.PLATFORM_FINANCE_DATABASE_URL
      ? createPostgresPool({ ...process.env, DATABASE_URL: config.PLATFORM_FINANCE_DATABASE_URL })
      : undefined;
    const platformFinanceMfaPolicy = {
      requiredAcr: requiredRuntimeValue(config.OIDC_MFA_REQUIRED_ACR, "OIDC_MFA_REQUIRED_ACR"),
      requiredAmr: requiredRuntimeValue(config.OIDC_MFA_REQUIRED_AMR, "OIDC_MFA_REQUIRED_AMR"),
      maxAgeSeconds: config.OIDC_MFA_MAX_AGE_SECONDS
    };
    const financeMfaAssertionIssuer = config.PLATFORM_FINANCE_MFA_KEY_ID &&
      config.PLATFORM_FINANCE_MFA_SIGNING_KEY_BASE64
      ? createPlatformFinanceMfaAssertionIssuer({
          keyId: config.PLATFORM_FINANCE_MFA_KEY_ID,
          signingKey: Buffer.from(config.PLATFORM_FINANCE_MFA_SIGNING_KEY_BASE64, "base64"),
          audience: "infinyx-platform-finance-db",
          mfaPolicy: platformFinanceMfaPolicy
        })
      : undefined;

    // Fail startup before accepting HTTP traffic if the private database is unavailable.
    await pool.query("SELECT 1");
    await assertRinovyxSchemaReady(pool);

    if (financePool) {
      const financeIdentity = await financePool.query<{
        finance_api_member: boolean;
        app_member: boolean;
        executor_member: boolean;
        can_login: boolean;
        bypass_rls: boolean;
        is_superuser: boolean;
        can_create_db: boolean;
        can_create_role: boolean;
        can_replicate: boolean;
      }>("SELECT pg_catalog.pg_has_role(session_user, 'infinyx_platform_finance_api', 'MEMBER') AS finance_api_member, pg_catalog.pg_has_role(session_user, 'infinyx_app', 'MEMBER') AS app_member, pg_catalog.pg_has_role(session_user, 'infinyx_platform_finance_executor', 'MEMBER') AS executor_member, role.rolcanlogin AS can_login, role.rolbypassrls AS bypass_rls, role.rolsuper AS is_superuser, role.rolcreatedb AS can_create_db, role.rolcreaterole AS can_create_role, role.rolreplication AS can_replicate FROM pg_catalog.pg_roles role WHERE role.rolname = session_user");
      const identity = financeIdentity.rows[0];
      if (!identity || identity.finance_api_member !== true || identity.app_member !== false ||
          identity.executor_member !== false || identity.can_login !== true ||
          identity.bypass_rls !== false || identity.is_superuser !== false ||
          identity.can_create_db !== false || identity.can_create_role !== false ||
          identity.can_replicate !== false) {
        throw new Error("Platform finance database login does not satisfy the isolated least-privilege role boundary.");
      }
      await financePool.query("SELECT public.platform_check_permission($1::uuid, 'platform.finance.payment.read')", ["00000000-0000-4000-8000-000000000000"]);
    }

    let productMedia: RinovyxMediaDependencies | undefined;
    if (config.RINOVYX_MEDIA_ROOT) {
      const mediaStore = await FilesystemPrivateMediaStore.create(
        config.RINOVYX_MEDIA_ROOT,
        config.RINOVYX_MEDIA_DURABLE_VOLUME_CONFIRMED
      );
      const scanner = new ClamAvInstreamScanner({
        host: requiredRuntimeValue(config.RINOVYX_CLAMAV_HOST, "RINOVYX_CLAMAV_HOST"),
        port: config.RINOVYX_CLAMAV_PORT!
      });
      const scannerHealth = await scanner.scan((async function* () { /* zero-byte INSTREAM health probe */ })());
      if (scannerHealth.status !== "clean") {
        throw new Error("RINOVYX product media scanner is not healthy; refusing to enable uploads.");
      }
      productMedia = { store: mediaStore, scanner };
    }

    apiApp = await createRinovyxAuthenticatedApiApp({
      pool,
      oidc: {
        issuer: requiredRuntimeValue(config.OIDC_ISSUER, "OIDC_ISSUER"),
        clientId: requiredRuntimeValue(config.OIDC_CLIENT_ID, "OIDC_CLIENT_ID"),
        clientSecret: requiredRuntimeValue(config.OIDC_CLIENT_SECRET, "OIDC_CLIENT_SECRET"),
        redirectUri: requiredRuntimeValue(config.OIDC_REDIRECT_URI, "OIDC_REDIRECT_URI"),
        publicOrigin: requiredRuntimeValue(config.PUBLIC_ORIGIN, "PUBLIC_ORIGIN"),
        platformFinanceMfaPolicy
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
      ...(productMedia === undefined ? {} : { productMedia }),
      ...(financePool === undefined ? {} : { platformFinancePool: financePool }),
      ...(financeMfaAssertionIssuer === undefined ? {} : { financeMfaAssertionIssuer })
    });

    // Core shutdown runs only after the HTTP server has drained. Register the
    // pool as a lifecycle resource so it is closed after requests have stopped.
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
