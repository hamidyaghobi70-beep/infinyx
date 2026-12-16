import {
  AuthenticationError,
  isAuthenticatedPrincipal,
  type AuthenticatedPrincipal
} from "../core/authenticated-principal.js";
import {
  TenantPersistenceError,
  type TenantSqlClient,
  type TenantSqlPool
} from "./tenant-transaction.js";

export interface WorkspaceDirectoryEntry {
  readonly tenantId: string;
  readonly membershipId: string;
  readonly role: "owner" | "admin" | "manager" | "editor" | "viewer";
  readonly generation: number;
  readonly version: string;
  readonly name: string;
}

interface WorkspaceDirectoryRow {
  readonly tenant_id: string;
  readonly membership_id: string;
  readonly role: string;
  readonly generation: number;
  readonly version: string | number;
  readonly name: string;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const ROLES = new Set(["owner", "admin", "manager", "editor", "viewer"]);

/**
 * Lists only the verified user's active workspaces. The transaction is
 * read-only, uses transaction-local identity context, and exposes no generic
 * query callback that could be repurposed for writes.
 */
export async function listActiveUserWorkspaces(
  pool: TenantSqlPool,
  principal: AuthenticatedPrincipal
): Promise<readonly WorkspaceDirectoryEntry[]> {
  if (!isAuthenticatedPrincipal(principal)) throw new AuthenticationError();
  if (!UUID_PATTERN.test(principal.userId)) throw new AuthenticationError();

  let client: TenantSqlClient;
  try {
    client = await pool.connect();
  } catch {
    throw new TenantPersistenceError();
  }

  let transactionOpen = false;
  let destroyClient = false;
  try {
    try {
      try {
        await client.query("BEGIN READ ONLY");
        transactionOpen = true;
      } catch {
        destroyClient = true;
        throw new TenantPersistenceError();
      }
      await client.query("SELECT set_config('app.user_id', $1, true)", [principal.userId]);
      const result = await client.query<WorkspaceDirectoryRow>(
        `SELECT membership.tenant_id,
                membership.membership_id::text AS membership_id,
                membership.role,
                membership.generation,
                membership.version::text AS version,
                tenant.name
           FROM tenant_memberships AS membership
           JOIN tenants AS tenant ON tenant.id = membership.tenant_id
          WHERE membership.internal_user_id = $1::uuid
            AND membership.status = 'active'
            AND NOT EXISTS (
              SELECT 1
                FROM tenant_memberships AS newer
               WHERE newer.tenant_id = membership.tenant_id
                 AND newer.internal_user_id = membership.internal_user_id
                 AND newer.generation > membership.generation
            )
          ORDER BY lower(tenant.name), membership.tenant_id`,
        [principal.userId]
      );
      const entries = result.rows.map(row => {
        if (!ROLES.has(row.role) || !Number.isSafeInteger(row.generation) ||
            row.generation < 1 || !/^[1-9][0-9]*$/u.test(String(row.version)) ||
            typeof row.tenant_id !== "string" || typeof row.name !== "string") {
          throw new TenantPersistenceError();
        }
        return Object.freeze({
          tenantId: row.tenant_id,
          membershipId: row.membership_id,
          role: row.role as WorkspaceDirectoryEntry["role"],
          generation: row.generation,
          version: String(row.version),
          name: row.name
        });
      });
      await client.query("COMMIT");
      transactionOpen = false;
      return Object.freeze(entries);
    } catch (error) {
      if (transactionOpen) {
        try {
          await client.query("ROLLBACK");
        } catch {
          destroyClient = true;
        }
      }
      if (error instanceof AuthenticationError || error instanceof TenantPersistenceError) throw error;
      throw new TenantPersistenceError();
    }
  } finally {
    try {
      client.release(destroyClient);
    } catch {
      // Preserve the transaction result.
    }
  }
}
