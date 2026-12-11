export class MetaInstagramTokenExchangeError extends Error {
  constructor() {
    super("Meta Instagram token exchange failed.");
    this.name = "MetaInstagramTokenExchangeError";
  }
}

export interface MetaInstagramTokenExchangeResult {
  readonly providerAccountId: string;
  readonly accessToken: string;
  readonly grantedScopes: readonly string[];
  readonly tokenExpiresAt: Date;
}

interface ShortTokenResponse {
  readonly access_token: string;
  readonly user_id: string;
  readonly permissions: string;
}

interface LongTokenResponse {
  readonly access_token: string;
  readonly token_type: string;
  readonly expires_in: number;
}

const MAX_RESPONSE_BYTES = 64 * 1024;
const MAX_TOKEN_BYTES = 8163;
const MAX_TOKEN_LIFETIME_SECONDS = 90 * 24 * 60 * 60;
const REQUIRED_PERMISSION = "instagram_business_basic";
const ALLOWED_PERMISSIONS = new Set([
  "instagram_business_basic",
  "instagram_business_content_publish",
  "instagram_business_manage_comments",
  "instagram_business_manage_messages"
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readShortToken(value: unknown): ShortTokenResponse {
  let candidate: unknown = value;
  if (isRecord(value) && Array.isArray(value.data)) {
    if (value.data.length !== 1) throw new MetaInstagramTokenExchangeError();
    candidate = value.data[0];
  }
  if (!isRecord(candidate) ||
      typeof candidate.access_token !== "string" ||
      candidate.access_token.length < 1 ||
      Buffer.byteLength(candidate.access_token, "utf8") > MAX_TOKEN_BYTES ||
      typeof candidate.user_id !== "string" ||
      !/^[0-9]{1,256}$/u.test(candidate.user_id) ||
      typeof candidate.permissions !== "string" ||
      candidate.permissions.length > 4096) {
    throw new MetaInstagramTokenExchangeError();
  }
  return candidate as unknown as ShortTokenResponse;
}

function readLongToken(value: unknown): LongTokenResponse {
  if (!isRecord(value) ||
      typeof value.access_token !== "string" ||
      value.access_token.length < 1 ||
      Buffer.byteLength(value.access_token, "utf8") > MAX_TOKEN_BYTES ||
      value.token_type !== "bearer" ||
      typeof value.expires_in !== "number" ||
      !Number.isSafeInteger(value.expires_in) ||
      value.expires_in < 60 ||
      value.expires_in > MAX_TOKEN_LIFETIME_SECONDS) {
    throw new MetaInstagramTokenExchangeError();
  }
  return value as unknown as LongTokenResponse;
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.ok || response.redirected ||
      (response.url && !response.url.startsWith("https://"))) {
    throw new MetaInstagramTokenExchangeError();
  }
  const declaredLength = Number(response.headers.get("content-length") ?? "0");
  if (declaredLength > MAX_RESPONSE_BYTES) throw new MetaInstagramTokenExchangeError();
  const body = await response.text();
  if (Buffer.byteLength(body, "utf8") > MAX_RESPONSE_BYTES) {
    throw new MetaInstagramTokenExchangeError();
  }
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new MetaInstagramTokenExchangeError();
  }
}

/**
 * Exchanges the one-time Instagram Business Login code server-side, then
 * upgrades the short-lived token to Meta's long-lived token. Secrets never
 * leave this function's server-side caller and errors never include provider
 * response bodies or credentials.
 */
export async function exchangeMetaInstagramAuthorizationCode(input: {
  readonly code: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly redirectUri: string;
  readonly fetcher?: typeof fetch;
  readonly now?: Date;
}): Promise<MetaInstagramTokenExchangeResult> {
  if (!input || typeof input.code !== "string" ||
      input.code.length < 1 || input.code.length > 4096 ||
      typeof input.clientId !== "string" || !/^[0-9]{1,64}$/u.test(input.clientId) ||
      typeof input.clientSecret !== "string" ||
      input.clientSecret.length < 1 || input.clientSecret.length > 4096 ||
      typeof input.redirectUri !== "string" || input.redirectUri.length > 2048) {
    throw new MetaInstagramTokenExchangeError();
  }

  let redirect: URL;
  try { redirect = new URL(input.redirectUri); } catch {
    throw new MetaInstagramTokenExchangeError();
  }
  if (redirect.protocol !== "https:" || redirect.username || redirect.password ||
      redirect.hash || redirect.search) {
    throw new MetaInstagramTokenExchangeError();
  }

  const fetcher = input.fetcher ?? fetch;
  const now = input.now ?? new Date();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new MetaInstagramTokenExchangeError();
  }

  try {
    const form = new FormData();
    form.set("client_id", input.clientId);
    form.set("client_secret", input.clientSecret);
    form.set("grant_type", "authorization_code");
    form.set("redirect_uri", redirect.href);
    form.set("code", input.code);

    const shortResponse = await fetcher("https://api.instagram.com/oauth/access_token", {
      method: "POST",
      body: form,
      redirect: "error",
      signal: AbortSignal.timeout(10_000)
    });
    const shortToken = readShortToken(await readJson(shortResponse));
    const scopes = shortToken.permissions.split(",").map(scope => scope.trim()).filter(Boolean);
    if (!scopes.includes(REQUIRED_PERMISSION) ||
        new Set(scopes).size !== scopes.length ||
        scopes.some(scope => !ALLOWED_PERMISSIONS.has(scope))) {
      throw new MetaInstagramTokenExchangeError();
    }

    const longUrl = new URL("https://graph.instagram.com/access_token");
    longUrl.searchParams.set("grant_type", "ig_exchange_token");
    longUrl.searchParams.set("client_secret", input.clientSecret);
    longUrl.searchParams.set("access_token", shortToken.access_token);
    const longResponse = await fetcher(longUrl, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(10_000)
    });
    const longToken = readLongToken(await readJson(longResponse));
    const tokenExpiresAt = new Date(now.getTime() + longToken.expires_in * 1000);
    if (!Number.isFinite(tokenExpiresAt.getTime())) {
      throw new MetaInstagramTokenExchangeError();
    }
    return Object.freeze({
      providerAccountId: shortToken.user_id,
      accessToken: longToken.access_token,
      grantedScopes: Object.freeze([...scopes]),
      tokenExpiresAt
    });
  } catch {
    throw new MetaInstagramTokenExchangeError();
  }
}
