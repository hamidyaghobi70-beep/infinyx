import {
  TenantAuthorizationError,
  TenantPersistenceError,
  type TenantSqlClient,
  type TenantSqlPool,
  type TenantTransaction
} from "./tenant-transaction.js";
import type { RinovyxAgenticApiKeyScope } from "../security/rinovyx-agentic-api-keys.js";

export interface RinovyxApiKeyTenantContext {
  readonly tenantId: string;
  readonly keyId: string;
  readonly scopes: readonly RinovyxAgenticApiKeyScope[];
}

const KEY_ID = /^[a-f0-9]{24}$/u;

/**
 * Opens an RLS-scoped transaction for a verified service credential.
 *
 * This deliberately does not create, cast, or impersonate an AuthenticatedPrincipal.
 * The service subject is namespaced in app.user_id solely to satisfy the existing
 * agent-ledger SQL guard; it is not a user UUID and must never be used for user audit.
 * The credential must come directly from authenticateRinovyxAgenticApiKey.
 */
export async function withRinovyxApiKeyTenantTransaction<Result>(
  pool: TenantSqlPool,
  credential: RinovyxApiKeyTenantContext,
  requiredScope: RinovyxAgenticApiKeyScope,
  work: (transaction: TenantTransaction) => Promise<Result>
): Promise<Result> {
  if (!pool || typeof pool.connect !== "function" ||
      !credential || typeof credential.tenantId !== "string" ||
      credential.tenantId.trim().length === 0 || credential.tenantId.length > 256 ||
      /[\u0000-\u001f\u007f-\u009f]/u.test(credential.tenantId) ||
      typeof credential.keyId !== "string" || !KEY_ID.test(credential.keyId) ||
      !Array.isArray(credential.scopes) ||
      !credential.scopes.includes(requiredScope) ||
      typeof work !== "function") {
    throw new TenantAuthorizationError();
  }

  let client: TenantSqlClient;
  try {
    client = await pool.connect();
  } catch {
    throw new TenantPersistenceError();
  }

  let transactionOpen = false;
  let active = false;
  let failed = false;
  let destroyClient = false;
  const control = async (sql: string, values?: readonly unknown[]) => {
    try {
      await client.query(sql, values);
    } catch {
      failed = true;
      if (sql === "BEGIN") destroyClient = true;
      throw new TenantPersistenceError();
    }
  };

  try {
    await control("BEGIN");
    transactionOpen = true;
    await control("SELECT set_config('app.tenant_id', $1, true)", [credential.tenantId]);
    await control("SELECT set_config('app.user_id', $1, true)", ["api-key:" + credential.keyId]);
    active = true;
    const transaction: TenantTransaction = Object.freeze({
      query: async <Row = Record<string, unknown>>(
        sql: string,
        values: readonly unknown[] = []
      ): Promise<readonly Row[]> => {
        if (!active) throw new TenantPersistenceError();
        try {
          const result = await client.query<Row>(sql, values);
          return result.rows;
        } catch (error) {
          failed = true;
          const databaseCode = error && typeof error === "object" &&
            "code" in error && (error as { code?: unknown }).code === "23505"
            ? "23505" : null;
          throw new TenantPersistenceError(databaseCode);
        }
      }
    });
    const result = await work(transaction);
    active = false;
    if (failed) throw new TenantPersistenceError();
    await control("COMMIT");
    transactionOpen = false;
    return result;
  } catch (error) {
    active = false;
    if (transactionOpen) {
      try {
        await client.query("ROLLBACK");
      } catch {
        destroyClient = true;
      }
    }
    throw error;
  } finally {
    active = false;
    try {
      client.release(destroyClient);
    } catch {
      // Preserve the transaction result.
    }
  }
}
