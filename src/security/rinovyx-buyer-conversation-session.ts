import { createHash, randomBytes } from "node:crypto";

export const RINOVYX_BUYER_SESSION_COOKIE = "__Host-rinovyx_buyer_session";
export const RINOVYX_BUYER_SESSION_TTL_SECONDS = 24 * 60 * 60;

const TOKEN_BYTES = 32;
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/u;
const DIGEST_SHAPE = /^[a-f0-9]{64}$/u;

export interface IssuedRinovyxBuyerSession {
  /** Return to the browser once; never persist this value. */
  readonly token: string;
  /** Persist only this SHA-256 digest. */
  readonly tokenDigest: string;
  readonly expiresAt: Date;
}

export function digestRinovyxBuyerSessionToken(token: unknown): string | null {
  if (typeof token !== "string" || !TOKEN_SHAPE.test(token)) return null;
  try {
    const bytes = Buffer.from(token, "base64url");
    if (bytes.length !== TOKEN_BYTES || bytes.toString("base64url") !== token) return null;
    return createHash("sha256").update(bytes).digest("hex");
  } catch {
    return null;
  }
}

export function issueRinovyxBuyerSession(now: Date = new Date()): IssuedRinovyxBuyerSession {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new TypeError("A valid session issuance time is required.");
  }
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  const tokenDigest = digestRinovyxBuyerSessionToken(token);
  if (!tokenDigest) throw new Error("Unable to create a valid buyer session token.");
  return Object.freeze({
    token,
    tokenDigest,
    expiresAt: new Date(now.getTime() + RINOVYX_BUYER_SESSION_TTL_SECONDS * 1000)
  });
}

/** __Host- cookies must be Secure, Path=/, and must not specify Domain. */
export function buildRinovyxBuyerSessionCookie(token: string): string {
  if (!digestRinovyxBuyerSessionToken(token)) {
    throw new TypeError("A valid buyer session token is required.");
  }
  return [
    `${RINOVYX_BUYER_SESSION_COOKIE}=${token}`,
    "Path=/",
    `Max-Age=${RINOVYX_BUYER_SESSION_TTL_SECONDS}`,
    "HttpOnly",
    "Secure",
    "SameSite=Lax"
  ].join("; ");
}

export function clearRinovyxBuyerSessionCookie(): string {
  return [
    `${RINOVYX_BUYER_SESSION_COOKIE}=`,
    "Path=/",
    "Max-Age=0",
    "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    "HttpOnly",
    "Secure",
    "SameSite=Lax"
  ].join("; ");
}

export function isRinovyxBuyerSessionDigest(value: unknown): value is string {
  return typeof value === "string" && DIGEST_SHAPE.test(value);
}
