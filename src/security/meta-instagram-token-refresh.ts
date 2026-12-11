export class MetaInstagramTokenRefreshError extends Error {
  constructor() {
    super("Meta Instagram token refresh failed.");
    this.name = "MetaInstagramTokenRefreshError";
  }
}

export interface MetaInstagramTokenRefreshResult {
  readonly accessToken: string;
  readonly tokenExpiresAt: Date;
}

const MAX_RESPONSE_BYTES = 64 * 1024;
const MAX_TOKEN_BYTES = 8163;
const MAX_TOKEN_LIFETIME_SECONDS = 90 * 24 * 60 * 60;
const MIN_TOKEN_AGE_MS = 24 * 60 * 60 * 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Refreshes an existing Instagram long-lived user token. The caller must
 * schedule this only after the token is at least 24 hours old and before its
 * recorded expiry; Meta rejects premature or expired refresh attempts.
 */
export async function refreshMetaInstagramLongLivedToken(input: {
  readonly accessToken: string;
  readonly tokenIssuedAt: Date;
  readonly tokenExpiresAt: Date;
  readonly fetcher?: typeof fetch;
  readonly now?: Date;
}): Promise<MetaInstagramTokenRefreshResult> {
  if (!input || typeof input.accessToken !== "string" ||
      input.accessToken.length < 1 ||
      Buffer.byteLength(input.accessToken, "utf8") > MAX_TOKEN_BYTES ||
      !(input.tokenIssuedAt instanceof Date) ||
      !Number.isFinite(input.tokenIssuedAt.getTime()) ||
      !(input.tokenExpiresAt instanceof Date) ||
      !Number.isFinite(input.tokenExpiresAt.getTime())) {
    throw new MetaInstagramTokenRefreshError();
  }
  const now = input.now ?? new Date();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) ||
      input.tokenExpiresAt.getTime() <= now.getTime() ||
      now.getTime() - input.tokenIssuedAt.getTime() < MIN_TOKEN_AGE_MS ||
      input.tokenIssuedAt.getTime() >= now.getTime()) {
    throw new MetaInstagramTokenRefreshError();
  }

  try {
    const url = new URL("https://graph.instagram.com/refresh_access_token");
    url.searchParams.set("grant_type", "ig_refresh_token");
    url.searchParams.set("access_token", input.accessToken);
    const response = await (input.fetcher ?? fetch)(url, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(10_000)
    });
    if (!response.ok || response.redirected ||
        (response.url && !response.url.startsWith("https://")) ||
        Number(response.headers.get("content-length") ?? "0") > MAX_RESPONSE_BYTES) {
      throw new MetaInstagramTokenRefreshError();
    }
    const body = await response.text();
    if (Buffer.byteLength(body, "utf8") > MAX_RESPONSE_BYTES) {
      throw new MetaInstagramTokenRefreshError();
    }
    let value: unknown;
    try { value = JSON.parse(body) as unknown; } catch {
      throw new MetaInstagramTokenRefreshError();
    }
    if (!isRecord(value) ||
        typeof value.access_token !== "string" ||
        value.access_token.length < 1 ||
        Buffer.byteLength(value.access_token, "utf8") > MAX_TOKEN_BYTES ||
        typeof value.token_type !== "string" ||
        value.token_type.toLowerCase() !== "bearer" ||
        typeof value.expires_in !== "number" ||
        !Number.isSafeInteger(value.expires_in) ||
        value.expires_in < 60 ||
        value.expires_in > MAX_TOKEN_LIFETIME_SECONDS) {
      throw new MetaInstagramTokenRefreshError();
    }
    const tokenExpiresAt = new Date(now.getTime() + value.expires_in * 1000);
    if (!Number.isFinite(tokenExpiresAt.getTime()) ||
        tokenExpiresAt.getTime() <= input.tokenExpiresAt.getTime()) {
      throw new MetaInstagramTokenRefreshError();
    }
    return Object.freeze({
      accessToken: value.access_token,
      tokenExpiresAt
    });
  } catch {
    throw new MetaInstagramTokenRefreshError();
  }
}
