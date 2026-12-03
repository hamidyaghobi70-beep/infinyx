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
const CACHE_TTL_MS = 5 * 60 * 1000;
const CLOCK_TOLERANCE_SECONDS = 5;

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
    const localJwks = createLocalJWKSet(
      { keys: [jwk] } as Parameters<typeof createLocalJWKSet>[0]
    );
    try {
      await jwtVerify(token, localJwks, {
        algorithms: ["RS256"],
        issuer: this.issuer,
        audience: this.audience,
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        requiredClaims: ["exp", "sub"]
      });
    } catch (error) {
      if (error instanceof Error && /signature/i.test(error.message)) {
        throw new Error("Invalid token signature.");
      }
      throw error;
    }

    const scopes = typeof claims.scope === "string"
      ? Object.freeze([...new Set(claims.scope.split(/\s+/).filter(Boolean))])
      : Object.freeze([] as string[]);
    return Object.freeze({ issuer: this.issuer, subject: claims.sub, scopes });
  }

  private async findSigningKey(kid: string): Promise<Record<string, unknown>> {
    let keys = await this.getJwks();
    let match = this.selectKey(keys, kid);
    if (!match) {
      this.jwksCache = undefined;
      keys = await this.getJwks();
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
      // Require at least a 2048-bit RSA modulus and the conventional 65537 exponent.
      return n.length >= 256 && e.length === 3 &&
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
    const metadata: unknown = await response.json();
    if (!isRecord(metadata) || metadata.issuer !== this.issuer) throw new Error("OIDC discovery issuer mismatch.");
    secureUrl(metadata.jwks_uri, "JWKS URL");
    this.metadataCache = { value: metadata as OidcMetadata, expiresAt: Date.now() + CACHE_TTL_MS };
    return this.metadataCache.value;
  }

  private async getJwks(): Promise<JwkSet> {
    if (this.jwksCache && this.jwksCache.expiresAt > Date.now()) return this.jwksCache.value;
    const metadata = await this.getMetadata();
    const jwksUrl = secureUrl(metadata.jwks_uri, "JWKS URL");
    const response = await this.fetcher(jwksUrl, { signal: AbortSignal.timeout(5_000) });
    if (!response.ok) throw new Error("JWKS request failed.");
    const jwks: unknown = await response.json();
    if (!isRecord(jwks) || !Array.isArray(jwks.keys)) throw new Error("Invalid JWKS document.");
    this.jwksCache = { value: jwks as JwkSet, expiresAt: Date.now() + CACHE_TTL_MS };
    return this.jwksCache.value;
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
