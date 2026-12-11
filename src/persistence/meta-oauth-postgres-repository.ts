import {
  getTenantTransactionContext,
  type TenantTransaction
} from "./tenant-transaction.js";
import type {
  ConsumedMetaOAuthTransaction,
  MetaOAuthTransactionRecord,
  MetaOAuthTransactionRepository
} from "../security/meta-oauth-transaction-store.js";

interface StoredOAuthRow {
  readonly provider: "instagram_login" | "messenger_api";
  readonly tenant_id: string;
  readonly initiating_user_id: string;
  readonly encrypted_code_verifier: Buffer;
  readonly redirect_uri: string;
  readonly expires_at: Date | string;
}

function isProvider(value: unknown): value is StoredOAuthRow["provider"] {
  return value === "instagram_login" || value === "messenger_api";
}

/**
 * Builds a repository that can only operate inside a live, authenticated
 * tenant transaction. Tenant/user identifiers always come from the trusted
 * transaction context, never from OAuth callback parameters.
 */
export function createPostgresMetaOAuthTransactionRepository(
  transaction: TenantTransaction
): MetaOAuthTransactionRepository {
  const context = getTenantTransactionContext(transaction);

  return Object.freeze({
    insert: async (record: MetaOAuthTransactionRecord): Promise<void> => {
      if (record.tenantId !== context.tenantId ||
          record.initiatingUserId !== context.userId) {
        throw new Error("Meta OAuth transaction binding mismatch.");
      }
      const rows = await transaction.query<{ state_hash: Buffer }>(
        `INSERT INTO rinovyx_meta_oauth_transactions
          (state_hash, provider, tenant_id, initiating_user_id,
           encrypted_code_verifier, redirect_uri, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING state_hash`,
        [
          record.stateHash,
          record.provider,
          context.tenantId,
          context.userId,
          record.encryptedCodeVerifier,
          record.redirectUri,
          record.expiresAt
        ]
      );
      if (rows.length !== 1) throw new Error("Meta OAuth transaction insert failed.");
    },

    consume: async (input: Parameters<MetaOAuthTransactionRepository["consume"]>[0]): Promise<ConsumedMetaOAuthTransaction | null> => {
      if (input.tenantId !== context.tenantId ||
          input.initiatingUserId !== context.userId) {
        throw new Error("Meta OAuth transaction binding mismatch.");
      }
      const rows = await transaction.query<StoredOAuthRow>(
        `UPDATE rinovyx_meta_oauth_transactions
            SET consumed_at = $5
          WHERE state_hash = $1
            AND provider = $2
            AND tenant_id = $3
            AND initiating_user_id = $4
            AND consumed_at IS NULL
            AND expires_at > $5
          RETURNING provider, tenant_id, initiating_user_id,
                    encrypted_code_verifier, redirect_uri, expires_at`,
        [
          input.stateHash,
          input.provider,
          context.tenantId,
          context.userId,
          input.now
        ]
      );
      const row = rows[0];
      if (!row) return null;
      if (!isProvider(row.provider) ||
          row.tenant_id !== context.tenantId ||
          row.initiating_user_id !== context.userId ||
          !Buffer.isBuffer(row.encrypted_code_verifier) ||
          typeof row.redirect_uri !== "string") {
        throw new Error("Invalid Meta OAuth transaction row.");
      }
      const expiresAt = row.expires_at instanceof Date
        ? new Date(row.expires_at.getTime())
        : new Date(row.expires_at);
      if (!Number.isFinite(expiresAt.getTime())) {
        throw new Error("Invalid Meta OAuth transaction expiry.");
      }
      return Object.freeze({
        provider: row.provider,
        tenantId: row.tenant_id,
        initiatingUserId: row.initiating_user_id,
        encryptedCodeVerifier: Buffer.from(row.encrypted_code_verifier),
        redirectUri: row.redirect_uri,
        expiresAt
      });
    }
  });
}
