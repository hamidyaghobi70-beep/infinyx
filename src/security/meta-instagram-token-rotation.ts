import type { MetaProviderConnectionRecord } from "../persistence/meta-provider-connection-repository.js";
import { decryptMetaProviderAccessToken, encryptMetaProviderAccessToken } from "./meta-provider-token-crypto.js";
import { refreshMetaInstagramLongLivedToken } from "./meta-instagram-token-refresh.js";

export interface MetaInstagramTokenRotationPersistenceInput {
  readonly providerAccountId: string;
  readonly expectedEncryptedAccessToken: Buffer;
  readonly expectedTokenIssuedAt: Date;
  readonly expectedTokenExpiresAt: Date;
  readonly encryptedAccessToken: Buffer;
  readonly tokenIssuedAt: Date;
  readonly tokenExpiresAt: Date;
}

export type MetaInstagramTokenRotationOutcome = "rotated" | "conflict";

/**
 * Refresh one previously loaded connection without holding a database
 * transaction during the provider network request. The caller must load the
 * record and persist this compare-and-swap input in separate authorized
 * tenant transactions. A conflict means another worker changed the record;
 * the newer credential is left untouched.
 */
export async function refreshAndRotateMetaInstagramConnection(input: {
  readonly connection: MetaProviderConnectionRecord;
  readonly encryptionKey: Buffer;
  readonly persist: (rotation: MetaInstagramTokenRotationPersistenceInput) => Promise<boolean>;
  readonly fetcher?: typeof fetch;
  readonly now?: Date;
}): Promise<MetaInstagramTokenRotationOutcome> {
  if (!input || !input.connection ||
      input.connection.provider !== "instagram_login" ||
      typeof input.connection.providerAccountId !== "string" ||
      input.connection.providerAccountId.length < 1 ||
      !Buffer.isBuffer(input.encryptionKey) || input.encryptionKey.length !== 32 ||
      !Buffer.isBuffer(input.connection.encryptedAccessToken) ||
      !(input.connection.tokenIssuedAt instanceof Date) ||
      !Number.isFinite(input.connection.tokenIssuedAt.getTime()) ||
      !(input.connection.tokenExpiresAt instanceof Date) ||
      !Number.isFinite(input.connection.tokenExpiresAt.getTime()) ||
      typeof input.persist !== "function") {
    throw new TypeError("Invalid Meta Instagram token rotation request.");
  }
  const now = input.now ?? new Date();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new TypeError("Invalid Meta Instagram token rotation time.");
  }

  const plaintextToken = decryptMetaProviderAccessToken(
    input.connection.encryptedAccessToken,
    input.encryptionKey
  );
  const refreshed = await refreshMetaInstagramLongLivedToken({
    accessToken: plaintextToken,
    tokenIssuedAt: input.connection.tokenIssuedAt,
    tokenExpiresAt: input.connection.tokenExpiresAt,
    ...(input.fetcher === undefined ? {} : { fetcher: input.fetcher }),
    now
  });
  const encryptedAccessToken = encryptMetaProviderAccessToken(
    refreshed.accessToken,
    input.encryptionKey
  );
  const persisted = await input.persist({
    providerAccountId: input.connection.providerAccountId,
    expectedEncryptedAccessToken: Buffer.from(input.connection.encryptedAccessToken),
    expectedTokenIssuedAt: new Date(input.connection.tokenIssuedAt),
    expectedTokenExpiresAt: new Date(input.connection.tokenExpiresAt),
    encryptedAccessToken,
    tokenIssuedAt: new Date(now),
    tokenExpiresAt: refreshed.tokenExpiresAt
  });
  return persisted ? "rotated" : "conflict";
}
