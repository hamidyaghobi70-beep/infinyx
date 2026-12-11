import { getTenantTransactionContext, type TenantTransaction } from "./tenant-transaction.js";

export interface MetaProviderConnectionInput {
  readonly provider: "instagram_login";
  readonly providerAccountId: string;
  readonly accountUsername: string | null;
  readonly encryptedAccessToken: Buffer;
  readonly grantedScopes: readonly string[];
  readonly tokenIssuedAt: Date;
  readonly tokenExpiresAt: Date;
  readonly connectedByUserId: string;
}

export interface MetaProviderConnectionRecord extends MetaProviderConnectionInput {
  readonly tenantId: string;
}

/**
 * Tenant-bound persistence for provider credentials. Call only inside a live
 * authorized tenant transaction; encryption must happen before this boundary.
 */
export function createPostgresMetaProviderConnectionRepository(transaction: TenantTransaction) {
  const context = getTenantTransactionContext(transaction);

  return Object.freeze({
    upsert: async (input: MetaProviderConnectionInput): Promise<void> => {
      if (input.provider !== "instagram_login" ||
          typeof input.providerAccountId !== "string" ||
          input.providerAccountId.length < 1 || input.providerAccountId.length > 256 ||
          (input.accountUsername !== null &&
            (typeof input.accountUsername !== "string" ||
             input.accountUsername.length < 1 || input.accountUsername.length > 128)) ||
          !Buffer.isBuffer(input.encryptedAccessToken) ||
          input.encryptedAccessToken.length < 1 || input.encryptedAccessToken.length > 8192 ||
          !Array.isArray(input.grantedScopes) || input.grantedScopes.length > 32 ||
          input.grantedScopes.some(scope => typeof scope !== "string" ||
            scope.length < 1 || scope.length > 128) ||
          !(input.tokenIssuedAt instanceof Date) ||
          !Number.isFinite(input.tokenIssuedAt.getTime()) ||
          !(input.tokenExpiresAt instanceof Date) ||
          !Number.isFinite(input.tokenExpiresAt.getTime()) ||
          input.tokenExpiresAt.getTime() <= input.tokenIssuedAt.getTime() ||
          input.connectedByUserId !== context.userId) {
        throw new TypeError("Invalid Meta provider connection.");
      }

      await transaction.query(
        `INSERT INTO rinovyx_meta_provider_connections
           (tenant_id, provider, provider_account_id, account_username,
            encrypted_access_token, granted_scopes, token_issued_at, token_expires_at,
            connected_by_user_id, connected_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now(), now())
         ON CONFLICT (tenant_id, provider, provider_account_id)
         DO UPDATE SET account_username = EXCLUDED.account_username,
                       encrypted_access_token = EXCLUDED.encrypted_access_token,
                       granted_scopes = EXCLUDED.granted_scopes,
                       token_issued_at = EXCLUDED.token_issued_at,
                       token_expires_at = EXCLUDED.token_expires_at,
                       connected_by_user_id = EXCLUDED.connected_by_user_id,
                       updated_at = now()`,
        [context.tenantId, input.provider, input.providerAccountId,
         input.accountUsername, input.encryptedAccessToken,
         [...input.grantedScopes], input.tokenIssuedAt, input.tokenExpiresAt, context.userId]
      );
    },

    /**
     * Compare-and-swap token rotation. A stale worker cannot overwrite a
     * newer credential: the tenant, account, old ciphertext, issuance time,
     * and expiry must all still match in the same UPDATE statement.
     */
    rotateAccessToken: async (input: {
      readonly providerAccountId: string;
      readonly expectedEncryptedAccessToken: Buffer;
      readonly expectedTokenIssuedAt: Date;
      readonly expectedTokenExpiresAt: Date;
      readonly encryptedAccessToken: Buffer;
      readonly tokenIssuedAt: Date;
      readonly tokenExpiresAt: Date;
    }): Promise<boolean> => {
      if (!input || typeof input.providerAccountId !== "string" ||
          input.providerAccountId.length < 1 || input.providerAccountId.length > 256 ||
          !Buffer.isBuffer(input.expectedEncryptedAccessToken) ||
          input.expectedEncryptedAccessToken.length < 1 ||
          input.expectedEncryptedAccessToken.length > 8192 ||
          !Buffer.isBuffer(input.encryptedAccessToken) ||
          input.encryptedAccessToken.length < 1 || input.encryptedAccessToken.length > 8192 ||
          !(input.expectedTokenIssuedAt instanceof Date) ||
          !Number.isFinite(input.expectedTokenIssuedAt.getTime()) ||
          !(input.expectedTokenExpiresAt instanceof Date) ||
          !Number.isFinite(input.expectedTokenExpiresAt.getTime()) ||
          input.expectedTokenExpiresAt.getTime() <= input.expectedTokenIssuedAt.getTime() ||
          !(input.tokenIssuedAt instanceof Date) ||
          !Number.isFinite(input.tokenIssuedAt.getTime()) ||
          !(input.tokenExpiresAt instanceof Date) ||
          !Number.isFinite(input.tokenExpiresAt.getTime()) ||
          input.tokenIssuedAt.getTime() <= input.expectedTokenIssuedAt.getTime() ||
          input.tokenExpiresAt.getTime() <= input.tokenIssuedAt.getTime()) {
        throw new TypeError("Invalid Meta provider token rotation.");
      }

      const rows = await transaction.query<{ provider_account_id: string }>(
        `UPDATE rinovyx_meta_provider_connections
            SET encrypted_access_token = $7,
                token_issued_at = $8,
                token_expires_at = $9,
                updated_at = now()
          WHERE tenant_id = $1
            AND provider = 'instagram_login'
            AND provider_account_id = $2
            AND encrypted_access_token = $3
            AND token_issued_at = $4
            AND token_expires_at = $5
            AND token_expires_at > now()
          RETURNING provider_account_id`,
        [context.tenantId, input.providerAccountId,
         input.expectedEncryptedAccessToken, input.expectedTokenIssuedAt,
         input.expectedTokenExpiresAt, context.userId,
         input.encryptedAccessToken, input.tokenIssuedAt, input.tokenExpiresAt]
      );
      return rows.length === 1 && rows[0]?.provider_account_id === input.providerAccountId;
    },

    list: async (): Promise<readonly MetaProviderConnectionRecord[]> => {
      const rows = await transaction.query<{
        provider: "instagram_login";
        provider_account_id: string;
        account_username: string | null;
        encrypted_access_token: Buffer;
        granted_scopes: string[];
        token_issued_at: Date | string;
        token_expires_at: Date | string;
        connected_by_user_id: string;
      }>(
        `SELECT provider, provider_account_id, account_username,
                encrypted_access_token, granted_scopes, token_issued_at, token_expires_at,
                connected_by_user_id
           FROM rinovyx_meta_provider_connections
          WHERE tenant_id = $1
          ORDER BY connected_at DESC, provider_account_id`,
        [context.tenantId]
      );
      return Object.freeze(rows.map(row => {
        const issuedAt = row.token_issued_at instanceof Date
          ? new Date(row.token_issued_at) : new Date(row.token_issued_at);
        const expiresAt = row.token_expires_at instanceof Date
          ? new Date(row.token_expires_at) : new Date(row.token_expires_at);
        if (!Buffer.isBuffer(row.encrypted_access_token) ||
            !Number.isFinite(issuedAt.getTime()) ||
            !Number.isFinite(expiresAt.getTime()) ||
            expiresAt.getTime() <= issuedAt.getTime() ||
            row.provider !== "instagram_login") {
          throw new Error("Invalid Meta provider connection row.");
        }
        return Object.freeze({
          tenantId: context.tenantId,
          provider: row.provider,
          providerAccountId: row.provider_account_id,
          accountUsername: row.account_username,
          encryptedAccessToken: Buffer.from(row.encrypted_access_token),
          grantedScopes: Object.freeze([...row.granted_scopes]),
          tokenIssuedAt: issuedAt,
          tokenExpiresAt: expiresAt,
          connectedByUserId: row.connected_by_user_id
        });
      }));
    }
  });
}
