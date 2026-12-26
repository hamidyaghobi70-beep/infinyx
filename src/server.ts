import { app as defaultApp } from "./api/app.js";
import { createRinovyxAuthenticatedApiApp } from "./api/rinovyx-app.js";
import { createPrivateAlphaCore } from "./core/private-alpha-core.js";
import { PostgresAuditPersistence } from "./core/postgres-audit-persistence.js";
import { createRinovyxSellerStoreCapability } from "./core/rinovyx-seller-store-capability.js";
import { createRinovyxOrderReadCapability } from "./core/rinovyx-order-read-capability.js";
import { createRinovyxOrderDraftCapability } from "./core/rinovyx-order-draft-capability.js";
import { createRinovyxOrderFulfillmentCapability } from "./core/rinovyx-order-fulfillment-capability.js";
import { createRinovyxDeliveryDeadlineWorkerModule } from "./core/rinovyx-delivery-deadline-worker.js";
import { createRinovyxRefundEvidenceCleanupWorkerModule } from "./core/rinovyx-refund-evidence-cleanup-worker.js";
import { createRinovyxProductImageCleanupWorkerModule } from "./core/rinovyx-product-image-cleanup-worker.js";
import { isRinovyxProductImageStorageConfigured } from "./storage/rinovyx-product-image-storage.js";
import { createRinovyxWalletReservationExpiryWorkerModule } from "./core/rinovyx-wallet-reservation-expiry-worker.js";
import { createSessionRevocationWorkerModule } from "./core/session-revocation-worker.js";
import { isRinovyxRefundEvidenceStorageConfigured } from "./storage/rinovyx-refund-evidence-storage.js";
import { createRinovyxOrderInventoryCapability } from "./core/rinovyx-order-inventory-capability.js";
import { createRinovyxOrderStateTransitionCapability } from "./core/rinovyx-order-state-transition-capability.js";
import { createRinovyxMarketingAgentCapability } from "./core/rinovyx-marketing-agent-capability.js";
import { createRinovyxRinaConversationCapability } from "./core/rinovyx-rina-conversation-capability.js";
import { createRinovyxOpenAiCompatibleRinaProvider } from "./core/rinovyx-rina-conversation-runtime.js";
import { RINOVYX_OPENAI_COMPATIBLE_MARKETING_PROVIDER } from "./core/rinovyx-marketing-language-model.js";
import type { CoreModule } from "./core/contracts.js";
import type { CoreEngine } from "./core/core-engine.js";
import { createRinovyxBusinessReadinessModules } from "./core/rinovyx-business-readiness-modules.js";
import { loadConfig } from "./core/config.js";
import { logger } from "./core/logger.js";
import { startServerRuntime } from "./core/server-runtime.js";
import { createPostgresPool } from "./persistence/postgres-pool.js";
import { createRinovyxRinaProspectWorkerModule } from "./core/rinovyx-rina-prospect-worker.js";
import { createPostgresRinovyxRinaProspectWorkerPorts } from "./persistence/postgres-rinovyx-rina-prospect-worker-ports.js";
import { assertRinovyxSchemaReady } from "./persistence/rinovyx-schema-readiness.js";

function requiredRuntimeValue(value: string | undefined, name: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Missing required runtime configuration: ${name}`);
  }
  return value;
}

const config = loadConfig();
let core: CoreEngine;
let apiApp = defaultApp;
let closePostgresPool: (() => Promise<void>) | undefined;
let closeFinancialWorkerPool: (() => Promise<void>) | undefined;
let closeSessionRevocationWorkerPool: (() => Promise<void>) | undefined;
let closeRinaProspectWorkerPool: (() => Promise<void>) | undefined;
let rinovyxCoreModules: readonly CoreModule[] = [];
let sessionRevocationWorkerModule: CoreModule | undefined;

try {
  if (config.RINOVYX_AUTHENTICATED_API_ENABLED) {
    const pool = createPostgresPool();
    let closePromise: Promise<void> | undefined;
    closePostgresPool = () => {
      closePromise ??= pool.end();
      return closePromise;
    };
    const postgresAudit = config.RINOVYX_AUDIT_STORAGE === "postgres"
      ? new PostgresAuditPersistence(pool)
      : undefined;
    core = createPrivateAlphaCore(
      postgresAudit ?? requiredRuntimeValue(config.AUDIT_DB_PATH, "AUDIT_DB_PATH")
    );

    // Fail startup before accepting HTTP traffic if the database or the exact
    // least-privilege Audit identity is unavailable.
    await pool.query("SELECT 1");
    if (postgresAudit) await postgresAudit.assertReady();
    await assertRinovyxSchemaReady(pool);

    const sellerStoreCapability = createRinovyxSellerStoreCapability();
    const orderReadCapability = createRinovyxOrderReadCapability();
    const orderDraftCapability = createRinovyxOrderDraftCapability();
    const orderInventoryCapability = createRinovyxOrderInventoryCapability();
    const orderStateTransitionCapability = createRinovyxOrderStateTransitionCapability();
    const orderFulfillmentCapability = createRinovyxOrderFulfillmentCapability(orderStateTransitionCapability.port);
    const marketingAgentCapability = createRinovyxMarketingAgentCapability(
      RINOVYX_OPENAI_COMPATIBLE_MARKETING_PROVIDER
    );
    const rinaProvider = config.RINOVYX_RINA_CONVERSATION_ENABLED
      ? createRinovyxOpenAiCompatibleRinaProvider({
          baseUrl: requiredRuntimeValue(config.RINOVYX_RINA_PROVIDER_BASE_URL, "RINOVYX_RINA_PROVIDER_BASE_URL"),
          apiKey: requiredRuntimeValue(config.RINOVYX_RINA_PROVIDER_API_KEY, "RINOVYX_RINA_PROVIDER_API_KEY"),
          model: requiredRuntimeValue(config.RINOVYX_RINA_PROVIDER_MODEL, "RINOVYX_RINA_PROVIDER_MODEL"),
          timeoutMs: config.RINOVYX_RINA_PROVIDER_TIMEOUT_MS
        })
      : undefined;
    const rinaConversationCapability = rinaProvider
      ? createRinovyxRinaConversationCapability(rinaProvider)
      : undefined;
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
      ...(config.RINOVYX_PHONE_OTP_CHALLENGE_HMAC_KEY_BASE64 &&
          config.RINOVYX_PHONE_OTP_PHONE_FINGERPRINT_HMAC_KEY_BASE64
        ? {
            phoneOtpSecrets: {
              challengeHmacKey: Buffer.from(config.RINOVYX_PHONE_OTP_CHALLENGE_HMAC_KEY_BASE64, "base64"),
              phoneFingerprintHmacKey: Buffer.from(config.RINOVYX_PHONE_OTP_PHONE_FINGERPRINT_HMAC_KEY_BASE64, "base64")
            }
          }
        : {}),
      sellerStoreCapability: sellerStoreCapability.port,
      orderReadCapability: orderReadCapability.port,
      orderDraftCapability: orderDraftCapability.port,
      orderFulfillmentCapability: orderFulfillmentCapability.port,
      orderInventoryCapability: orderInventoryCapability.port,
      orderStateTransitionCapability: orderStateTransitionCapability.port,
      marketingAgentCapability: marketingAgentCapability.port,
      ...(rinaConversationCapability ? { rinaConversationCapability: rinaConversationCapability.port } : {}),
    });

    // Core shutdown runs only after the HTTP server has drained. Register the
    // pool as a lifecycle resource so it is closed after requests have stopped.
    core.register({
      id: "rinovyx-postgres-pool",
      version: "1.0.0",
      dependencies: ["audit-persistence"],
      stop: () => closePostgresPool!()
    });

    let financialWorkerPool: ReturnType<typeof createPostgresPool> | undefined;
    if (config.RINOVYX_FINANCIAL_WORKER_DATABASE_URL) {
      financialWorkerPool = createPostgresPool({
        ...process.env,
        DATABASE_URL: config.RINOVYX_FINANCIAL_WORKER_DATABASE_URL,
        DATABASE_POOL_MAX: "2"
      });
      let closeFinancialWorkerPromise: Promise<void> | undefined;
      closeFinancialWorkerPool = () => {
        closeFinancialWorkerPromise ??= financialWorkerPool!.end();
        return closeFinancialWorkerPromise;
      };
      // The recovery worker uses a distinct login identity. Startup fails closed
      // if the dedicated connection cannot reach PostgreSQL or lacks its role grant.
      await financialWorkerPool.query("SELECT 1");
      core.register({
        id: "rinovyx-financial-worker-postgres-pool",
        version: "1.0.0",
        dependencies: ["rinovyx-postgres-pool"],
        stop: () => closeFinancialWorkerPool!()
      });
    }

    if (config.RINOVYX_SESSION_REVOCATION_WORKER_DATABASE_URL) {
      const sessionRevocationWorkerPool = createPostgresPool({
        ...process.env,
        DATABASE_URL: config.RINOVYX_SESSION_REVOCATION_WORKER_DATABASE_URL,
        DATABASE_POOL_MAX: "2"
      });
      let closeSessionRevocationPromise: Promise<void> | undefined;
      closeSessionRevocationWorkerPool = () => {
        closeSessionRevocationPromise ??= sessionRevocationWorkerPool.end();
        return closeSessionRevocationPromise;
      };
      await sessionRevocationWorkerPool.query("SELECT 1");
      core.register({
        id: "rinovyx-session-revocation-worker-postgres-pool",
        version: "1.0.0",
        dependencies: ["rinovyx-postgres-pool"],
        stop: () => closeSessionRevocationWorkerPool!()
      });
      sessionRevocationWorkerModule = createSessionRevocationWorkerModule(sessionRevocationWorkerPool, logger);
    }

    let rinaProspectWorkerPool: ReturnType<typeof createPostgresPool> | undefined;
    let rinaProspectWorkerModule: CoreModule | undefined;
    if (config.RINOVYX_RINA_PROSPECT_WORKER_ENABLED) {
      rinaProspectWorkerPool = createPostgresPool({
        ...process.env,
        DATABASE_URL: config.RINOVYX_RINA_PROSPECT_WORKER_DATABASE_URL!,
        DATABASE_POOL_MAX: "2"
      });
      let closeRinaProspectWorkerPromise: Promise<void> | undefined;
      closeRinaProspectWorkerPool = () => {
        closeRinaProspectWorkerPromise ??= rinaProspectWorkerPool!.end();
        return closeRinaProspectWorkerPromise;
      };

      const workerReadiness = await rinaProspectWorkerPool.query<{
        role_name: string;
        can_connect: boolean;
        worker_role_safe: boolean;
        worker_no_schema_create: boolean;
        worker_no_role_memberships: boolean;
        worker_no_table_privileges: boolean;
        worker_no_unexpected_column_privileges: boolean;
        worker_no_sequence_privileges: boolean;
        worker_source_registry_columns: boolean;
        executor_role_safe: boolean;
        executor_no_schema_create: boolean;
        executor_no_role_memberships: boolean;
        function_owners_safe: boolean;
        has_target_function: boolean;
        has_ingest_function: boolean;
        has_base_reserve_function: boolean;
        has_base_outcome_function: boolean;
        has_reserve_function: boolean;
        has_outcome_function: boolean;
        can_execute_target: boolean;
        can_execute_ingest: boolean;
        can_execute_reserve: boolean;
        can_execute_outcome: boolean;
        cannot_execute_base_reserve: boolean;
        cannot_execute_base_outcome: boolean;
        no_unexpected_security_definer_execute: boolean;
      }>(`
        SELECT current_user AS role_name,
          pg_catalog.has_database_privilege(current_user, pg_catalog.current_database(), 'CONNECT') AS can_connect,
          EXISTS (
            SELECT 1 FROM pg_catalog.pg_roles r
             WHERE r.rolname = current_user AND r.rolcanlogin
               AND NOT r.rolinherit AND NOT r.rolsuper AND NOT r.rolcreatedb
               AND NOT r.rolcreaterole AND NOT r.rolreplication
               AND NOT r.rolbypassrls AND r.rolconnlimit = 2
          ) AS worker_role_safe,
          NOT pg_catalog.has_schema_privilege(current_user, 'public', 'CREATE') AS worker_no_schema_create,
          NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_auth_members m
             WHERE m.member = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = current_user)
                OR m.roleid = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = current_user)
          ) AS worker_no_role_memberships,
          NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_class c
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f')
               AND (pg_catalog.has_table_privilege(current_user, c.oid, 'SELECT')
                 OR pg_catalog.has_table_privilege(current_user, c.oid, 'INSERT')
                 OR pg_catalog.has_table_privilege(current_user, c.oid, 'UPDATE')
                 OR pg_catalog.has_table_privilege(current_user, c.oid, 'DELETE')
                 OR pg_catalog.has_table_privilege(current_user, c.oid, 'TRUNCATE')
                 OR pg_catalog.has_table_privilege(current_user, c.oid, 'REFERENCES')
                 OR pg_catalog.has_table_privilege(current_user, c.oid, 'TRIGGER'))
          ) AS worker_no_table_privileges,
          NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_class c
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
             WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f')
               AND a.attnum > 0 AND NOT a.attisdropped
               AND (
                 (pg_catalog.has_column_privilege(current_user, c.oid, a.attnum, 'SELECT')
                   AND NOT (c.relname = 'rinovyx_rina_prospect_sources'
                     AND a.attname IN ('source_key','enabled','health_state','allowed_modes',
                       'approval_reference','approval_expires_at','secret_reference_name',
                       'max_results_per_request','global_daily_request_limit',
                       'tenant_daily_request_limit','config_revision')))
                 OR pg_catalog.has_column_privilege(current_user, c.oid, a.attnum, 'INSERT')
                 OR pg_catalog.has_column_privilege(current_user, c.oid, a.attnum, 'UPDATE')
                 OR pg_catalog.has_column_privilege(current_user, c.oid, a.attnum, 'REFERENCES')
               )
          ) AS worker_no_unexpected_column_privileges,
          NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_class c
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relkind = 'S'
               AND (pg_catalog.has_sequence_privilege(current_user, c.oid, 'USAGE')
                 OR pg_catalog.has_sequence_privilege(current_user, c.oid, 'SELECT')
                 OR pg_catalog.has_sequence_privilege(current_user, c.oid, 'UPDATE'))
          ) AS worker_no_sequence_privileges,
          (
            pg_catalog.has_column_privilege(current_user, 'public.rinovyx_rina_prospect_sources', 'source_key', 'SELECT')
            AND pg_catalog.has_column_privilege(current_user, 'public.rinovyx_rina_prospect_sources', 'enabled', 'SELECT')
            AND pg_catalog.has_column_privilege(current_user, 'public.rinovyx_rina_prospect_sources', 'health_state', 'SELECT')
            AND pg_catalog.has_column_privilege(current_user, 'public.rinovyx_rina_prospect_sources', 'allowed_modes', 'SELECT')
            AND pg_catalog.has_column_privilege(current_user, 'public.rinovyx_rina_prospect_sources', 'approval_reference', 'SELECT')
            AND pg_catalog.has_column_privilege(current_user, 'public.rinovyx_rina_prospect_sources', 'approval_expires_at', 'SELECT')
            AND pg_catalog.has_column_privilege(current_user, 'public.rinovyx_rina_prospect_sources', 'secret_reference_name', 'SELECT')
            AND pg_catalog.has_column_privilege(current_user, 'public.rinovyx_rina_prospect_sources', 'max_results_per_request', 'SELECT')
            AND pg_catalog.has_column_privilege(current_user, 'public.rinovyx_rina_prospect_sources', 'global_daily_request_limit', 'SELECT')
            AND pg_catalog.has_column_privilege(current_user, 'public.rinovyx_rina_prospect_sources', 'tenant_daily_request_limit', 'SELECT')
            AND pg_catalog.has_column_privilege(current_user, 'public.rinovyx_rina_prospect_sources', 'config_revision', 'SELECT')
          ) AS worker_source_registry_columns,
          EXISTS (
            SELECT 1 FROM pg_catalog.pg_roles r
             WHERE r.rolname = 'infinyx_rina_worker_executor'
               AND NOT r.rolcanlogin AND NOT r.rolinherit AND NOT r.rolsuper
               AND NOT r.rolcreatedb AND NOT r.rolcreaterole
               AND NOT r.rolreplication AND NOT r.rolbypassrls
          ) AS executor_role_safe,
          NOT pg_catalog.has_schema_privilege('infinyx_rina_worker_executor', 'public', 'CREATE') AS executor_no_schema_create,
          NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_auth_members m
             WHERE m.member = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_rina_worker_executor')
                OR m.roleid = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_rina_worker_executor')
          ) AS executor_no_role_memberships,
          NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_proc p
             WHERE p.oid IN (
               'public.rinovyx_rina_worker_list_targets(integer)'::regprocedure,
               'public.rinovyx_rina_worker_ingest_prospects(text,uuid,jsonb)'::regprocedure,
               'public.reserve_rinovyx_rina_prospect_source_usage(varchar,text,varchar,uuid)'::regprocedure,
               'public.record_rinovyx_rina_prospect_source_result(varchar,text,varchar,uuid,varchar,smallint)'::regprocedure,
               'public.reserve_rinovyx_rina_prospect_source_usage_with_retry(varchar,text,uuid,varchar,uuid)'::regprocedure,
               'public.record_rinovyx_rina_prospect_source_result_with_retry(varchar,text,uuid,varchar,uuid,varchar,smallint)'::regprocedure
             )
               AND (pg_catalog.pg_get_userbyid(p.proowner) <> 'infinyx_rina_worker_executor'
                 OR p.prosecdef IS DISTINCT FROM true
                 OR NOT (COALESCE(p.proconfig, ARRAY[]::text[]) @>
                   ARRAY['search_path=pg_catalog, public','row_security=on']::text[]))
          )) AS function_owners_safe,
          pg_catalog.to_regprocedure('public.rinovyx_rina_worker_list_targets(integer)') IS NOT NULL AS has_target_function,
          pg_catalog.to_regprocedure('public.rinovyx_rina_worker_ingest_prospects(text,uuid,jsonb)') IS NOT NULL AS has_ingest_function,
          pg_catalog.to_regprocedure('public.reserve_rinovyx_rina_prospect_source_usage(varchar,text,varchar,uuid)') IS NOT NULL AS has_base_reserve_function,
          pg_catalog.to_regprocedure('public.record_rinovyx_rina_prospect_source_result(varchar,text,varchar,uuid,varchar,smallint)') IS NOT NULL AS has_base_outcome_function,
          pg_catalog.to_regprocedure('public.reserve_rinovyx_rina_prospect_source_usage_with_retry(varchar,text,uuid,varchar,uuid)') IS NOT NULL AS has_reserve_function,
          pg_catalog.to_regprocedure('public.record_rinovyx_rina_prospect_source_result_with_retry(varchar,text,uuid,varchar,uuid,varchar,smallint)') IS NOT NULL AS has_outcome_function,
          pg_catalog.has_function_privilege(current_user, 'public.rinovyx_rina_worker_list_targets(integer)', 'EXECUTE') AS can_execute_target,
          pg_catalog.has_function_privilege(current_user, 'public.rinovyx_rina_worker_ingest_prospects(text,uuid,jsonb)', 'EXECUTE') AS can_execute_ingest,
          pg_catalog.has_function_privilege(current_user, 'public.reserve_rinovyx_rina_prospect_source_usage_with_retry(varchar,text,uuid,varchar,uuid)', 'EXECUTE') AS can_execute_reserve,
          pg_catalog.has_function_privilege(current_user, 'public.record_rinovyx_rina_prospect_source_result_with_retry(varchar,text,uuid,varchar,uuid,varchar,smallint)', 'EXECUTE') AS can_execute_outcome,
          NOT pg_catalog.has_function_privilege(current_user, 'public.reserve_rinovyx_rina_prospect_source_usage(varchar,text,varchar,uuid)', 'EXECUTE') AS cannot_execute_base_reserve,
          NOT pg_catalog.has_function_privilege(current_user, 'public.record_rinovyx_rina_prospect_source_result(varchar,text,varchar,uuid,varchar,smallint)', 'EXECUTE') AS cannot_execute_base_outcome,
          NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_proc p
            JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = 'public' AND p.prosecdef
               AND pg_catalog.has_function_privilege(current_user, p.oid, 'EXECUTE')
               AND p.oid NOT IN (
                 'public.rinovyx_rina_worker_list_targets(integer)'::regprocedure,
                 'public.rinovyx_rina_worker_ingest_prospects(text,uuid,jsonb)'::regprocedure,
                 'public.reserve_rinovyx_rina_prospect_source_usage_with_retry(varchar,text,uuid,varchar,uuid)'::regprocedure,
                 'public.record_rinovyx_rina_prospect_source_result_with_retry(varchar,text,uuid,varchar,uuid,varchar,smallint)'::regprocedure
               )
          ) AS no_unexpected_security_definer_execute
      `);
      const readiness = workerReadiness.rows[0];
      if (!readiness || readiness.role_name !== "rinovyx_rina_worker" ||
          readiness.can_connect !== true || readiness.worker_role_safe !== true ||
          readiness.worker_no_schema_create !== true || readiness.worker_no_role_memberships !== true ||
          readiness.worker_no_table_privileges !== true || readiness.worker_no_unexpected_column_privileges !== true ||
          readiness.worker_no_sequence_privileges !== true || readiness.worker_source_registry_columns !== true ||
          readiness.executor_role_safe !== true || readiness.executor_no_schema_create !== true ||
          readiness.executor_no_role_memberships !== true || readiness.function_owners_safe !== true ||
          readiness.has_target_function !== true || readiness.has_ingest_function !== true ||
          readiness.has_base_reserve_function !== true || readiness.has_base_outcome_function !== true ||
          readiness.has_reserve_function !== true || readiness.has_outcome_function !== true ||
          readiness.can_execute_target !== true || readiness.can_execute_ingest !== true ||
          readiness.can_execute_reserve !== true || readiness.can_execute_outcome !== true ||
          readiness.cannot_execute_base_reserve !== true || readiness.cannot_execute_base_outcome !== true ||
          readiness.no_unexpected_security_definer_execute !== true) {
        throw new Error("Rina prospect worker database identity or least-privilege boundary is not ready.");
      }
      // Prove the worker has its intended read-only registry grant before Core starts.
      await rinaProspectWorkerPool.query(
        "SELECT source_key, enabled, health_state, allowed_modes, approval_reference, approval_expires_at, secret_reference_name, max_results_per_request, global_daily_request_limit, tenant_daily_request_limit, config_revision FROM public.rinovyx_rina_prospect_sources LIMIT 0"
      );
      core.register({
        id: "rinovyx-rina-prospect-worker-postgres-pool",
        version: "1.0.0",
        dependencies: ["rinovyx-postgres-pool"],
        stop: () => closeRinaProspectWorkerPool!()
      });

      const ports = createPostgresRinovyxRinaProspectWorkerPorts({
        pool: rinaProspectWorkerPool,
        expectedDatabaseRole: "rinovyx_rina_worker",
        secretResolver: {
          resolve: async referenceName => /^RINOVYX_RINA_SECRET_[A-Z0-9_]{1,140}$/u.test(referenceName)
            ? process.env[referenceName] ?? null
            : null
        },
        // No provider factory is enabled until its official API contract,
        // commercial-use approval and adapter tests are supplied.
        providerFactories: {}
      });
      const worker = createRinovyxRinaProspectWorkerModule(ports, logger);
      rinaProspectWorkerModule = Object.freeze({
        ...worker,
        dependencies: ["rinovyx-rina-prospect-worker-postgres-pool"]
      });
    }

    rinovyxCoreModules = [
      ...createRinovyxBusinessReadinessModules(pool),
      sellerStoreCapability.module,
      orderReadCapability.module,
      orderDraftCapability.module,
      orderFulfillmentCapability.module,
      orderInventoryCapability.module,
      orderStateTransitionCapability.module,
      marketingAgentCapability.module,
      ...(rinaConversationCapability ? [rinaConversationCapability.module] : []),
      ...(rinaProspectWorkerModule ? [rinaProspectWorkerModule] : []),
      ...(sessionRevocationWorkerModule ? [sessionRevocationWorkerModule] : []),
      ...(config.RINOVYX_DELIVERY_DEADLINE_WORKER_ENABLED
        ? [createRinovyxDeliveryDeadlineWorkerModule(pool, logger)]
        : []),
      ...(financialWorkerPool
        ? [
            createRinovyxWalletReservationExpiryWorkerModule(financialWorkerPool, logger),
            ...(isRinovyxRefundEvidenceStorageConfigured()
              ? [createRinovyxRefundEvidenceCleanupWorkerModule(financialWorkerPool, logger)]
              : []),
            ...(isRinovyxProductImageStorageConfigured()
              ? [createRinovyxProductImageCleanupWorkerModule(financialWorkerPool, logger)]
              : [])
          ]
        : [])
    ];
    for (const module of rinovyxCoreModules) {
      core.register(module);
    }
  } else {
    core = createPrivateAlphaCore(requiredRuntimeValue(config.AUDIT_DB_PATH, "AUDIT_DB_PATH"));
  }

  await startServerRuntime({
    app: apiApp,
    core,
    process,
    exit: (code) => process.exit(code),
    logger,
    host: config.HOST,
    port: config.PORT,
    environment: config.RINOVYX_DEPLOYMENT_ENV === "private-staging" || config.RINOVYX_DEPLOYMENT_ENV === "free-staging"
      ? config.RINOVYX_DEPLOYMENT_ENV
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
  if (closeRinaProspectWorkerPool) {
    try {
      await closeRinaProspectWorkerPool();
    } catch {
      // Preserve the original startup failure.
    }
  }
  if (closeFinancialWorkerPool) {
    try {
      await closeFinancialWorkerPool();
    } catch {
      // Preserve the original startup failure.
    }
  }
  if (closeSessionRevocationWorkerPool) {
    try {
      await closeSessionRevocationWorkerPool();
    } catch {
      // Preserve the original startup failure.
    }
  }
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
