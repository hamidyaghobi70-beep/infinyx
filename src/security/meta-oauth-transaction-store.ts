import type { RinovyxMetaOAuthAttempt, RinovyxMetaOAuthProvider } from "./meta-oauth-transaction.js";

export interface MetaOAuthTransactionRecord {
  readonly stateHash: Buffer;
  readonly encryptedCodeVerifier: Buffer;
  readonly provider: RinovyxMetaOAuthProvider;
  readonly tenantId: string;
  readonly initiatingUserId: string;
  readonly redirectUri: string;
  readonly expiresAt: Date;
}
export interface ConsumedMetaOAuthTransaction {
  readonly provider: RinovyxMetaOAuthProvider;
  readonly tenantId: string;
  readonly initiatingUserId: string;
  readonly redirectUri: string;
  readonly expiresAt: Date;
  readonly encryptedCodeVerifier: Buffer;
}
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
  return typeof value === "string" && value.length > 0 && value.length <= 256 &&
    !/[\\u0000-\\u001f\\u007f-\\u009f]/u.test(value);
}

/** Persist only the SHA-256 state digest and encrypted verifier; raw state is never stored. */
export async function persistMetaOAuthAttempt(
  repository: MetaOAuthTransactionRepository,
  attempt: RinovyxMetaOAuthAttempt,
  encryptedCodeVerifier: Buffer,
  redirectUri: string
): Promise<void> {
  if (!repository || typeof repository.insert !== "function" || !attempt ||
      !Buffer.isBuffer(attempt.stateHash) || attempt.stateHash.length !== 32 ||
      !Buffer.isBuffer(encryptedCodeVerifier) || encryptedCodeVerifier.length < 29 ||
      encryptedCodeVerifier.length > 4125 ||
      !validText(attempt.tenantId) || !validText(attempt.initiatingUserId) ||
      !(attempt.expiresAt instanceof Date) || !Number.isFinite(attempt.expiresAt.getTime()) ||
      typeof redirectUri !== "string" || redirectUri.length > 2048) {
    throw new TypeError("Invalid Meta OAuth transaction record.");
  }
  let parsed: URL;
  try { parsed = new URL(redirectUri); } catch {
    throw new TypeError("Invalid Meta OAuth redirect URI.");
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.hash || parsed.search) {
    throw new TypeError("Invalid Meta OAuth redirect URI.");
  }
  try {
    await repository.insert(Object.freeze({
      stateHash: Buffer.from(attempt.stateHash),
      encryptedCodeVerifier: Buffer.from(encryptedCodeVerifier),
      provider: attempt.provider,
      tenantId: attempt.tenantId,
      initiatingUserId: attempt.initiatingUserId,
      redirectUri: parsed.toString(),
      expiresAt: new Date(attempt.expiresAt)
    }));
  } catch {
    throw new MetaOAuthTransactionStoreError();
  }
}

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
  if (!repository || typeof repository.consume !== "function" || !input ||
      !Buffer.isBuffer(input.stateHash) || input.stateHash.length !== 32 ||
      !["instagram_login", "messenger_api"].includes(input.provider) ||
      !validText(input.binding?.tenantId) || !validText(input.binding?.initiatingUserId) ||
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
        typeof result.redirectUri !== "string" ||
        !Buffer.isBuffer(result.encryptedCodeVerifier) ||
        result.encryptedCodeVerifier.length < 29 ||
        result.encryptedCodeVerifier.length > 4125 ||
        !(result.expiresAt instanceof Date) ||
        result.expiresAt.getTime() <= now.getTime()) {
      throw new MetaOAuthTransactionStoreError();
    }
    return Object.freeze({
      ...result,
      encryptedCodeVerifier: Buffer.from(result.encryptedCodeVerifier),
      expiresAt: new Date(result.expiresAt)
    });
  } catch (error) {
    if (error instanceof MetaOAuthTransactionStoreError) throw error;
    throw new MetaOAuthTransactionStoreError();
  }
}
