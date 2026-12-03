import type { Request, RequestHandler } from "express";
import { createLocalJWKSet, jwtVerify } from "jose";

export interface AuthenticatedPrincipal {
  readonly issuer: string;
  readonly subject: string;
  readonly scopes: readonly string[];
}

interface OidcMetadata {
  readonly issuer?: unknown;
  readonly jwks_uri?: unknown;
}

interface JwkSet {
  readonly keys?: unknown;
}

interface JwtHeader {
  readonly alg?: unknown;
  readonly kid?: unknown;
  readonly typ?: unknown;
}

interface JwtClaims {
  readonly iss?: unknown;
  readonly sub?: unknown;
  readonly aud?: unknown;
  readonly exp?: unknown;
  readonly nbf?: unknown;
  readonly iat?: unknown;
  readonly scope?: unknown;
}

interface CachedDocument<T> {
  readonly value: T;
  readonly expiresAt: number;
}

const MAX_TOKEN_BYTES = 16 * 1024;
const MAX_METADATA_RESPONSE_BYTES = 32 * 1024;
const MAX_JWKS_RESPONSE_BYTES = 256 * 1024;
const MAX_JWKS_KEYS = 100;
const CACHE_TTL_MS = 5 * 60 * 1000;
const CLOCK_TOLERANCE_SECONDS = 5;
const JWKS_SIGNATURE_REFRESH_COOLDOWN_MS = 5_000;

function decodeBase64UrlSegment(segment: string): Buffer {
  if (!segment || !/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new Error("Malformed base64url JWT segment.");
  }
  const decoded = Buffer.from(segment, "base64url");
  if (decoded.toString("base64url") !== segment) {
    throw new Error("Non-canonical base64url JWT segment.");
  }
  return decoded;
}

function assertNoDuplicateJsonKeys(source: string): void {
  let index = 0;
  const skipWhitespace = (): void => {
    while (index < source.length && /\s/.test(source[index]!)) index += 1;
  };
  const parseString = (): string => {
    const start = index;
    if (source[index] !== '"') throw new Error("Invalid JSON string.");
    index += 1;
    while (index < source.length) {
      const character = source[index]!;
      if (character === '"') {
        index += 1;
        return JSON.parse(source.slice(start, index)) as string;
      }
      if (character === "\\") {
        index += 2;
      } else {
        index += 1;
      }
    }
    throw new Error("Unterminated JSON string.");
  };
  const parseValue = (depth: number): void => {
    if (depth > 64) throw new Error("JWT JSON nesting is too deep.");
    skipWhitespace();
    const character = source[index];
    if (character === "{") {
      index += 1;
      skipWhitespace();
      const keys = new Set<string>();
      if (source[index] === "}") { index += 1; return; }
      while (index < source.length) {
        skipWhitespace();
        const key = parseString();
        if (keys.has(key)) throw new Error("Duplicate JSON object key.");
        keys.add(key);
        skipWhitespace();
        if (source[index] !== ":") throw new Error("Invalid JSON object.");
        index += 1;
        parseValue(depth + 1);
        skipWhitespace();
        if (source[index] === "}") { index += 1; return; }
        if (source[index] !== ",") throw new Error("Invalid JSON object.");
        index += 1;
      }
      throw new Error("Unterminated JSON object.");
    }
    if (character === "[") {
      index += 1;
      skipWhitespace();
      if (source[index] === "]") { index += 1; return; }
      while (index < source.length) {
        parseValue(depth + 1);
        skipWhitespace();
        if (source[index] === "]") { index += 1; return; }
        if (source[index] !== ",") throw new Error("Invalid JSON array.");
        index += 1;
      }
      throw new Error("Unterminated JSON array.");
    }
    if (character === '"') { parseString(); return; }
    const start = index;
    while (index < source.length && !/[\s,}\]]/.test(source[index]!)) index += 1;
    if (index === start) throw new Error("Invalid JSON value.");
  };

  parseValue(0);
  skipWhitespace();
  if (index !== source.length) throw new Error("Unexpected trailing JSON content.");
}

function decodeJsonSegment<T>(segment: string): T {
  const decoded = decodeBase64UrlSegment(segment).toString("utf8");
  assertNoDuplicateJsonKeys(decoded);
  return JSON.parse(decoded) as T;
}

async function readBoundedJson(
  response: Response,
  maximumBytes: number,
  documentName: string
): Promise<unknown> {
  const contentLength = response.headers.get("content-length");
  if (contentLength !== null && Number(contentLength) > maximumBytes) {
    // Reject from the header without consuming an oversized body, but explicitly
    // cancel it so the underlying connection/stream is not left draining.
    const body = response.body;
    if (body) await body.cancel().catch(() => undefined);
    throw new Error(`${documentName} response is too large.`);
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error(`Invalid ${documentName} response body.`);
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      totalBytes += result.value.byteLength;
      if (totalBytes > maximumBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`${documentName} response is too large.`);
      }
      chunks.push(result.value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch {
    throw new Error(`Invalid ${documentName} JSON response.`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function secureUrl(value: unknown, name: string): string {
  if (typeof value !== "string") throw new Error(`Invalid OIDC ${name}.`);
  const url = new URL(value);
  if (url.protocol !== "https:") throw new Error(`OIDC ${name} must use HTTPS.`);
  return url.toString();
}

function bearerToken(request: Request): string | undefined {
  const authorization = request.headers.authorization;
  if (typeof authorization !== "string") return undefined;
  const match = /^Bearer ([A-Za-z0-9._~-]+)$/i.exec(authorization);
  return match?.[1];
}

export class KeycloakAccessTokenVerifier {
  private metadataCache: CachedDocument<OidcMetadata> | undefined;
  private jwksCache: CachedDocument<JwkSet> | undefined;
  private jwksFetchInFlight: Promise<JwkSet> | undefined;
  private lastForcedJwksRefreshAt = 0;

  constructor(
    private readonly issuer: string,
    private readonly audience: string,
    private readonly fetcher: typeof fetch = fetch
  ) {
    const normalized = secureUrl(issuer, "issuer");
    if (normalized.replace(/\/$/, "") !== issuer.replace(/\/$/, "")) {
      throw new Error("OIDC issuer URL must be a canonical HTTPS URL.");
    }
    if (!audience.trim()) throw new Error("OIDC audience must not be empty.");
  }

  async verify(token: string): Promise<AuthenticatedPrincipal> {
    if (Buffer.byteLength(token, "utf8") > MAX_TOKEN_BYTES) throw new Error("Token is too large.");
    const parts = token.split(".");
    if (parts.length !== 3 || parts.some((part) => !part)) throw new Error("Malformed JWT.");

    const header = decodeJsonSegment<JwtHeader>(parts[0]!);
    const claims = decodeJsonSegment<JwtClaims>(parts[1]!);
    if (!isRecord(header) || header.alg !== "RS256" ||
        typeof header.kid !== "string" || header.kid.length < 1 ||
        (header.typ !== undefined && header.typ !== "JWT") ||
        header.crit !== undefined || header.jku !== undefined || header.x5u !== undefined) {
      throw new Error("Unsupported JWT header.");
    }

    if (claims.iss !== this.issuer || typeof claims.sub !== "string" || !claims.sub.trim()) {
      throw new Error("Invalid token issuer or subject.");
    }
    const audiences = typeof claims.aud === "string" ? [claims.aud] :
      Array.isArray(claims.aud) ? claims.aud : [];
    if (audiences.length === 0 ||
        audiences.some((value) => typeof value !== "string" || !value.trim()) ||
        new Set(audiences).size !== audiences.length ||
        !audiences.includes(this.audience)) {
      throw new Error("Invalid token audience.");
    }

    const now = Math.floor(Date.now() / 1000);
    if (typeof claims.exp !== "number" || !Number.isFinite(claims.exp) ||
        claims.exp <= now - CLOCK_TOLERANCE_SECONDS) throw new Error("Token expired or missing expiry.");
    if (claims.nbf !== undefined &&
        (typeof claims.nbf !== "number" || !Number.isFinite(claims.nbf) ||
         claims.nbf > now + CLOCK_TOLERANCE_SECONDS)) throw new Error("Token is not active.");
    if (claims.iat !== undefined &&
        (typeof claims.iat !== "number" || !Number.isFinite(claims.iat) ||
         claims.iat > now + CLOCK_TOLERANCE_SECONDS)) throw new Error("Invalid token issued-at time.");

    const jwk = await this.findSigningKey(header.kid);
    try {
      await this.verifyWithSigningKey(token, jwk);
    } catch (error) {
      if (!this.isSignatureVerificationError(error)) throw error;

      // A provider may replace key material without changing kid. Refresh once,
      // with a cooldown, before rejecting the token; never accept on refresh alone.
      const refreshedKeys = await this.refreshJwksAfterSignatureFailure();
      const refreshedJwk = this.selectKey(refreshedKeys, header.kid);
      if (!refreshedJwk ||
          (refreshedJwk.n === jwk.n && refreshedJwk.e === jwk.e)) {
        throw new Error("Invalid token signature.");
      }
      try {
        await this.verifyWithSigningKey(token, refreshedJwk);
      } catch (retryError) {
        if (this.isSignatureVerificationError(retryError)) {
          throw new Error("Invalid token signature.");
        }
        throw retryError;
      }
    }

    const scopes = typeof claims.scope === "string"
      ? Object.freeze([...new Set(claims.scope.split(/\s+/).filter(Boolean))])
      : Object.freeze([] as string[]);
    return Object.freeze({ issuer: this.issuer, subject: claims.sub, scopes });
  }

  private async verifyWithSigningKey(
    token: string,
    jwk: Record<string, unknown>
  ): Promise<void> {
    const localJwks = createLocalJWKSet(
      { keys: [jwk] } as Parameters<typeof createLocalJWKSet>[0]
    );
    await jwtVerify(token, localJwks, {
      algorithms: ["RS256"],
      issuer: this.issuer,
      audience: this.audience,
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
      requiredClaims: ["exp", "sub"]
    });
  }

  private isSignatureVerificationError(error: unknown): boolean {
    return error instanceof Error && /signature/i.test(error.message);
  }

  private async refreshJwksAfterSignatureFailure(): Promise<JwkSet> {
    // Every JWKS network path shares the same in-flight request. In particular,
    // an unknown-kid lookup or an expired-cache lookup joins an active rotation refresh.
    if (this.jwksFetchInFlight) return this.jwksFetchInFlight;

    const now = Date.now();
    if (now - this.lastForcedJwksRefreshAt < JWKS_SIGNATURE_REFRESH_COOLDOWN_MS) {
      if (this.jwksCache && this.jwksCache.expiresAt > now) return this.jwksCache.value;
      return this.getJwks();
    }

    this.lastForcedJwksRefreshAt = now;
    return this.fetchJwks();
  }

  private async findSigningKey(kid: string): Promise<Record<string, unknown>> {
    let keys = await this.getJwks();
    let match = this.selectKey(keys, kid);
    if (!match) {
      // Fetch into a new document without discarding the last known-good cache.
      // fetchJwks replaces the cache only after the response is fully bounded and valid.
      keys = await this.fetchJwks();
      match = this.selectKey(keys, kid);
    }
    if (!match) throw new Error("Signing key not found.");
    return match;
  }

  private selectKey(jwks: JwkSet, kid: string): Record<string, unknown> | undefined {
    if (!Array.isArray(jwks.keys)) throw new Error("Invalid JWKS document.");
    const matchingIds = jwks.keys.filter((candidate) =>
      isRecord(candidate) && candidate.kid === kid
    );
    // A duplicated key ID is ambiguous and must never be resolved by array order.
    if (matchingIds.length > 1) throw new Error("Duplicate signing key ID.");
    const candidate = matchingIds[0];
    if (!isRecord(candidate) || candidate.kty !== "RSA" ||
        candidate.use !== "sig" || candidate.alg !== "RS256" ||
        typeof candidate.n !== "string" || typeof candidate.e !== "string" ||
        !this.hasStrongRsaKey(candidate.n, candidate.e)) return undefined;
    return candidate;
  }

  private hasStrongRsaKey(modulus: string, exponent: string): boolean {
    try {
      const n = decodeBase64UrlSegment(modulus);
      const e = decodeBase64UrlSegment(exponent);
      // JWK RSA moduli are unsigned integers. Reject non-minimal leading-zero
      // encodings and calculate the actual significant bit length, not byte length.
      if (n.length === 0 || n[0] === 0) return false;
      let mostSignificantByte = n[0]!;
      let significantBitsInFirstByte = 0;
      while (mostSignificantByte > 0) {
        significantBitsInFirstByte += 1;
        mostSignificantByte >>>= 1;
      }
      const modulusBitLength = (n.length - 1) * 8 + significantBitsInFirstByte;
      return modulusBitLength >= 2048 && e.length === 3 &&
        e[0] === 0x01 && e[1] === 0x00 && e[2] === 0x01;
    } catch {
      return false;
    }
  }

  private async getMetadata(): Promise<OidcMetadata> {
    if (this.metadataCache && this.metadataCache.expiresAt > Date.now()) return this.metadataCache.value;
    const discoveryUrl = `${this.issuer.replace(/\/$/, "")}/.well-known/openid-configuration`;
    const response = await this.fetcher(discoveryUrl, { signal: AbortSignal.timeout(5_000) });
    if (!response.ok) throw new Error("OIDC discovery request failed.");
    const metadata = await readBoundedJson(
      response,
      MAX_METADATA_RESPONSE_BYTES,
      "OIDC discovery"
    );
    if (!isRecord(metadata) || metadata.issuer !== this.issuer) throw new Error("OIDC discovery issuer mismatch.");
    secureUrl(metadata.jwks_uri, "JWKS URL");
    this.metadataCache = { value: metadata as OidcMetadata, expiresAt: Date.now() + CACHE_TTL_MS };
    return this.metadataCache.value;
  }

  private async getJwks(): Promise<JwkSet> {
    if (this.jwksCache && this.jwksCache.expiresAt > Date.now()) return this.jwksCache.value;
    return this.fetchJwks();
  }

  private async fetchJwks(): Promise<JwkSet> {
    if (this.jwksFetchInFlight) return this.jwksFetchInFlight;

    // Build and validate the replacement off to the side. The current cache is
    // never cleared; a failed refresh therefore cannot create a cache-miss window.
    const refresh = this.fetchAndCacheJwks();
    this.jwksFetchInFlight = refresh;
    try {
      return await refresh;
    } finally {
      if (this.jwksFetchInFlight === refresh) this.jwksFetchInFlight = undefined;
    }
  }

  private async fetchAndCacheJwks(): Promise<JwkSet> {
    const metadata = await this.getMetadata();
    const jwksUrl = secureUrl(metadata.jwks_uri, "JWKS URL");
    const response = await this.fetcher(jwksUrl, { signal: AbortSignal.timeout(5_000) });
    if (!response.ok) throw new Error("JWKS request failed.");
    const jwks = await readBoundedJson(
      response,
      MAX_JWKS_RESPONSE_BYTES,
      "JWKS"
    );
    if (!isRecord(jwks) || !Array.isArray(jwks.keys) ||
        jwks.keys.length === 0 || jwks.keys.length > MAX_JWKS_KEYS) {
      throw new Error("Invalid or oversized JWKS document.");
    }

    // Validate the entire document before replacing the last known-good cache.
    // Key IDs must be unique across the set, not merely among keys selected later.
    const keyIds = new Set<string>();
    let hasSupportedSigningKey = false;
    for (const candidate of jwks.keys) {
      if (!isRecord(candidate) || typeof candidate.kid !== "string" ||
          candidate.kid.length === 0) {
        throw new Error("Invalid JWKS key identifier.");
      }
      if (keyIds.has(candidate.kid)) {
        throw new Error("Duplicate signing key ID.");
      }
      keyIds.add(candidate.kid);

      // Other key types/algorithms may legitimately coexist in a provider's JWKS.
      // Fully validate every key advertised for this verifier's RS256 use.
      if (candidate.use === "sig" && candidate.alg === "RS256") {
        if (candidate.kty !== "RSA" ||
            typeof candidate.n !== "string" ||
            typeof candidate.e !== "string" ||
            !this.hasStrongRsaKey(candidate.n, candidate.e)) {
          throw new Error("Invalid RS256 signing key in JWKS.");
        }
        hasSupportedSigningKey = true;
      }
    }
    if (!hasSupportedSigningKey) {
      throw new Error("JWKS contains no supported RS256 signing key.");
    }

    const cached = { value: jwks as JwkSet, expiresAt: Date.now() + CACHE_TTL_MS };
    this.jwksCache = cached;
    return cached.value;
  }
}

export function createKeycloakBearerAuth(verifier: KeycloakAccessTokenVerifier): RequestHandler {
  return async (request, response, next) => {
    const token = bearerToken(request);
    if (!token) {
      response.status(401).json({ error: "Unauthorized" });
      return;
    }
    try {
      const principal = await verifier.verify(token);
      Object.defineProperty(request, "auth", {
        configurable: false,
        enumerable: false,
        writable: false,
        value: principal
      });
      next();
    } catch {
      response.status(401).json({ error: "Unauthorized" });
    }
  };
}

declare module "express-serve-static-core" {
  interface Request {
    auth?: AuthenticatedPrincipal;
  }
}
