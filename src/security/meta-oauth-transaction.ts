import { createHash, randomBytes } from "node:crypto";

export type RinovyxMetaOAuthProvider = "instagram_login" | "messenger_api";

export interface RinovyxMetaOAuthAttempt {
  readonly provider: RinovyxMetaOAuthProvider;
  /** Raw state is returned once for the authorization URL; persist only stateHash. */
  readonly state: string;
  readonly stateHash: Buffer;
  /** Encrypt this verifier at rest; never expose it to the browser. */
  readonly codeVerifier: string;
  readonly codeChallenge: string;
  readonly codeChallengeMethod: "S256";
  readonly tenantId: string;
  readonly initiatingUserId: string;
  readonly expiresAt: Date;
}

const OAUTH_STATE_BYTES = 32;
const PKCE_VERIFIER_BYTES = 32;
const STATE_TTL_MS = 10 * 60 * 1000;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

function validBinding(value: string): boolean {
  return typeof value === "string" && value.length >= 1 &&
    value.length <= 256 && !CONTROL.test(value);
}

/**
 * Create a short-lived, tenant/user-bound OAuth transaction.
 * The caller must persist stateHash, encrypted codeVerifier, provider,
 * tenant/user IDs and expiry with single-use semantics before redirecting.
 */
export function createRinovyxMetaOAuthAttempt(input: {
  readonly provider: RinovyxMetaOAuthProvider;
  readonly tenantId: string;
  readonly initiatingUserId: string;
  readonly now?: Date;
}): RinovyxMetaOAuthAttempt {
  if (!input || (input.provider !== "instagram_login" &&
      input.provider !== "messenger_api") ||
      !validBinding(input.tenantId) ||
      !validBinding(input.initiatingUserId)) {
    throw new TypeError("Invalid Meta OAuth transaction binding.");
  }
  const now = input.now ?? new Date();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new TypeError("Invalid Meta OAuth transaction time.");
  }

  const state = randomBytes(OAUTH_STATE_BYTES).toString("base64url");
  const codeVerifier = randomBytes(PKCE_VERIFIER_BYTES).toString("base64url");
  const codeChallenge = createHash("sha256")
    .update(codeVerifier, "ascii")
    .digest("base64url");

  return Object.freeze({
    provider: input.provider,
    state,
    stateHash: createHash("sha256").update(state, "ascii").digest(),
    codeVerifier,
    codeChallenge,
    codeChallengeMethod: "S256",
    tenantId: input.tenantId,
    initiatingUserId: input.initiatingUserId,
    expiresAt: new Date(now.getTime() + STATE_TTL_MS)
  });
}
