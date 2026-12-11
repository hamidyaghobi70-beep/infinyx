import type { RinovyxMetaOAuthAttempt, RinovyxMetaOAuthProvider } from "./meta-oauth-transaction.js";

export interface MetaOAuthTransactionRecord {
  readonly stateHash: Buffer;
  readonly provider: RinovyxMetaOAuthProvider;
  readonly tenantId: string;
  readonly initiatingUserId: string;
  readonly encryptedCodeVerifier: Buffer;
  readonly redirectUri: string;
  readonly expiresAt: Date;
}

export interface ConsumedMetaOAuthTransaction {
  readonly provider: RinovyxMetaOAuthProvider;
  readonly tenantId: string;
  readonly initiatingUserId: string;
  readonly encryptedCodeVerifier: Buffer;
  readonly redirectUri: string;
  readonly expiresAt: Date;
}

/**
 * Persistence boundary for short-lived OAuth transactions.
 * consume() MUST be implemented as one atomic conditional UPDATE/DELETE in
 * the caller's tenant-scoped transaction. A read followed by a write is not
 * an acceptable implementation because two callbacks could both win.
 */
export interface MetaOAuthTransactionRepository {
  insert(record: MetaOAuthTransactionRecord): Promise<void>;
  consume(input: {
    readonly stateHash: Buffer;
    readonly provider: RinovyxMetaOAuthProvider;
    readonly tenantId: string;
    readonly initiatingUserId: string;
    readonly now: Date;
  }): Promise<ConsumedMetaOAuthTransaction | null>;
}

export interface MetaOAuthTransactionBinding {
  readonly tenantId: string;
  readonly initiatingUserId: string;
}

export class MetaOAuthTransactionStoreError extends Error {
  constructor() {
    super("Meta OAuth transaction storage failed.");
    this.name = "MetaOAuthTransactionStoreError";
  }
}

function validText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 &&
    value.length <= 256 && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
}

/**
 * Stores only the SHA-256 state digest and an encrypted PKCE verifier.
 * The raw state and verifier must never be persisted or logged.
 */
export async function persistMetaOAuthAttempt(
  repository: MetaOAuthTransactionRepository,
  attempt: RinovyxMetaOAuthAttempt,
  encryptedCodeVerifier: Buffer,
  redirectUri: string
): Promise<void> {
  if (!repository || typeof repository.insert !== "function" ||
      !attempt || !Buffer.isBuffer(attempt.stateHash) || attempt.stateHash.length !== 32 ||
      !Buffer.isBuffer(encryptedCodeVerifier) || encryptedCodeVerifier.length < 1 ||
      encryptedCodeVerifier.length > 4096 ||
      !validText(attempt.tenantId) || !validText(attempt.initiatingUserId) ||
      typeof redirectUri !== "string" || redirectUri.length > 2048) {
    throw new TypeError("Invalid Meta OAuth transaction record.");
  }
  let parsed: URL;
  try { parsed = new URL(redirectUri); } catch { throw new TypeError("Invalid Meta OAuth redirect URI."); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.hash) {
    throw new TypeError("Invalid Meta OAuth redirect URI.");
  }
  try {
    await repository.insert(Object.freeze({
      stateHash: Buffer.from(attempt.stateHash),
      provider: attempt.provider,
      tenantId: attempt.tenantId,
      initiatingUserId: attempt.initiatingUserId,
      encryptedCodeVerifier: Buffer.from(encryptedCodeVerifier),
      redirectUri: parsed.toString(),
      expiresAt: new Date(attempt.expiresAt)
    }));
  } catch {
    throw new MetaOAuthTransactionStoreError();
  }
}

/**
 * Consumes an OAuth state exactly once, bound to the tenant, initiating user,
 * and provider established before redirect. The callback query must not supply
 * tenant/user IDs. The repository must atomically reject expired/consumed rows.
 */
export async function consumeMetaOAuthAttempt(
  repository: MetaOAuthTransactionRepository,
  input: {
    readonly stateHash: Buffer;
    readonly provider: RinovyxMetaOAuthProvider;
    readonly binding: MetaOAuthTransactionBinding;
    readonly now?: Date;
  }
): Promise<ConsumedMetaOAuthTransaction | null> {
  const now = input?.now ?? new Date();
  if (!repository || typeof repository.consume !== "function" ||
      !input || !Buffer.isBuffer(input.stateHash) || input.stateHash.length !== 32 ||
      !["instagram_login", "messenger_api"].includes(input.provider) ||
      !validText(input.binding?.tenantId) ||
      !validText(input.binding?.initiatingUserId) ||
      !(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new TypeError("Invalid Meta OAuth consume request.");
  }
  try {
    const result = await repository.consume({
      stateHash: Buffer.from(input.stateHash),
      provider: input.provider,
      tenantId: input.binding.tenantId,
      initiatingUserId: input.binding.initiatingUserId,
      now: new Date(now)
    });
    if (result === null) return null;
    if (result.provider !== input.provider ||
        result.tenantId !== input.binding.tenantId ||
        result.initiatingUserId !== input.binding.initiatingUserId ||
        !Buffer.isBuffer(result.encryptedCodeVerifier) ||
        !(result.expiresAt instanceof Date) || result.expiresAt.getTime() <= now.getTime()) {
      throw new MetaOAuthTransactionStoreError();
    }
    return Object.freeze({
      provider: result.provider,
      tenantId: result.tenantId,
      initiatingUserId: result.initiatingUserId,
      encryptedCodeVerifier: Buffer.from(result.encryptedCodeVerifier),
      redirectUri: result.redirectUri,
      expiresAt: new Date(result.expiresAt)
    });
  } catch (error) {
    if (error instanceof MetaOAuthTransactionStoreError) throw error;
    throw new MetaOAuthTransactionStoreError();
  }
}
