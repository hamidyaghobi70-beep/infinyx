import { createHmac, randomUUID } from "node:crypto";
import {
  isAuthenticatedPrincipal,
  type AuthenticatedPrincipal
} from "../core/authenticated-principal.js";
import {
  isFreshPlatformFinanceMfa,
  validatePlatformFinanceMfaPolicy,
  type PlatformFinanceMfaPolicy
} from "./mfa-assurance.js";
import type { PlatformPermission } from "./platform-authorization.js";

const FINANCE_PERMISSIONS = new Set<PlatformPermission>([
  "platform.finance.settlement.read",
  "platform.finance.payment.read",
  "platform.finance.payment.verify",
  "platform.finance.payment.reject",
  "platform.finance.buyer.payment.read",
  "platform.finance.buyer.payment.verify",
  "platform.finance.buyer.payment.reject"
]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const KEY_ID = /^[A-Za-z0-9._-]{1,64}$/u;
const OPERATION = /^[a-z][a-z0-9_.:-]{0,127}$/u;
const XACT_ID = /^[1-9][0-9]{0,19}$/u;
const MAX_ASSERTION_LIFETIME_SECONDS = 30;

export interface PlatformFinanceMfaAssertion {
  /** Signed UTF-8 JSON payload. Treat payload and signature together as a bearer credential. */
  readonly payload: string;
  /** Base64url HMAC-SHA-256 signature over the exact payload bytes. */
  readonly signature: string;
}

export interface PlatformFinanceMfaAssertionIssuer {
  issue(input: IssuePlatformFinanceMfaAssertionInput): PlatformFinanceMfaAssertion;
}

export interface PlatformFinanceMfaAssertionIssuerOptions {
  readonly keyId: string;
  readonly signingKey: Buffer;
  readonly audience: string;
  readonly mfaPolicy: PlatformFinanceMfaPolicy;
  readonly maxLifetimeSeconds?: number;
  readonly now?: () => Date;
}

export interface IssuePlatformFinanceMfaAssertionInput {
  readonly principal: AuthenticatedPrincipal;
  readonly permission: PlatformPermission;
  /** Stable server-owned operation identifier; never copied from request input. */
  readonly operation: string;
  /** Exact UUID target for detail/review operations; null for list operations. */
  readonly resourceId: string | null;
  /** pg_current_xact_id()::text from the same checked-out connection. */
  readonly transactionId: string;
  /** pg_backend_pid() from the same checked-out connection. */
  readonly backendPid: number;
}

/**
 * Creates short-lived, transaction- and session-bound MFA assertions.
 * The API signing key must match a separately provisioned database verifier
 * key. No assertion is issued for bearer principals or caller-supplied scopes.
 */
export function createPlatformFinanceMfaAssertionIssuer(
  options: PlatformFinanceMfaAssertionIssuerOptions
): PlatformFinanceMfaAssertionIssuer {
  if (!options || typeof options.keyId !== "string" || !KEY_ID.test(options.keyId) ||
      !Buffer.isBuffer(options.signingKey) || options.signingKey.length !== 32 ||
      typeof options.audience !== "string" || options.audience.trim().length < 1 ||
      options.audience !== options.audience.trim() || options.audience.length > 128 ||
      /[\u0000-\u001f\u007f-\u009f]/u.test(options.audience)) {
    throw new TypeError("Invalid platform finance MFA assertion configuration.");
  }
  validatePlatformFinanceMfaPolicy(options.mfaPolicy);
  const maxLifetimeSeconds = options.maxLifetimeSeconds ?? 20;
  if (!Number.isSafeInteger(maxLifetimeSeconds) ||
      maxLifetimeSeconds < 5 || maxLifetimeSeconds > MAX_ASSERTION_LIFETIME_SECONDS) {
    throw new TypeError("Invalid platform finance MFA assertion lifetime.");
  }
  const now = options.now ?? (() => new Date());
  const key = Buffer.from(options.signingKey);

  return Object.freeze({
    issue(input: IssuePlatformFinanceMfaAssertionInput): PlatformFinanceMfaAssertion {
      if (!input || !isAuthenticatedPrincipal(input.principal) ||
          !FINANCE_PERMISSIONS.has(input.permission) ||
          typeof input.operation !== "string" || !OPERATION.test(input.operation) ||
          (input.resourceId !== null &&
            (typeof input.resourceId !== "string" || !UUID.test(input.resourceId))) ||
          typeof input.transactionId !== "string" || !XACT_ID.test(input.transactionId) ||
          !Number.isSafeInteger(input.backendPid) || input.backendPid < 1 ||
          input.backendPid > 2_147_483_647) {
        throw new TypeError("Invalid platform finance MFA assertion request.");
      }
      const principal = input.principal;
      const assurance = principal.mfaAssurance;
      const currentTime = now();
      if (!(currentTime instanceof Date) || !Number.isFinite(currentTime.getTime()) ||
          !Number.isSafeInteger(principal.expiresAt) ||
          principal.expiresAt <= Math.floor(currentTime.getTime() / 1000) ||
          typeof principal.sessionBindingDigest !== "string" ||
          !/^[a-f0-9]{64}$/u.test(principal.sessionBindingDigest) ||
          !assurance ||
          !isFreshPlatformFinanceMfa(assurance, options.mfaPolicy, currentTime) ||
          typeof principal.issuer !== "string" || principal.issuer.length < 1 ||
          typeof principal.subject !== "string" || principal.subject.length < 1 ||
          principal.audience.length < 1) {
        throw new TypeError("Fresh session-bound MFA assurance is required.");
      }

      const issuedAt = Math.floor(currentTime.getTime() / 1000);
      const expiresAt = Math.min(
        issuedAt + maxLifetimeSeconds,
        principal.expiresAt,
        assurance.authTime + options.mfaPolicy.maxAgeSeconds
      );
      if (expiresAt <= issuedAt) {
        throw new TypeError("Platform finance MFA assertion is already expired.");
      }

      // Property order is fixed. PostgreSQL verifies the HMAC over these exact
      // UTF-8 bytes before interpreting the JSON claims.
      const payload = JSON.stringify({
        v: 1,
        kid: options.keyId,
        iss: "infinyx-platform-finance-api",
        aud: options.audience,
        user_id: principal.userId.toLowerCase(),
        oidc_issuer: principal.issuer,
        oidc_subject: principal.subject,
        api_audience: [...principal.audience],
        session_binding: principal.sessionBindingDigest,
        permission: input.permission,
        operation: input.operation,
        resource_id: input.resourceId?.toLowerCase() ?? null,
        auth_time: assurance.authTime,
        acr: assurance.acr,
        amr: [...assurance.amr],
        iat: issuedAt,
        exp: expiresAt,
        xid: input.transactionId,
        pid: input.backendPid,
        jti: randomUUID()
      });
      if (Buffer.byteLength(payload, "utf8") > 4096) {
        throw new TypeError("Platform finance MFA assertion is too large.");
      }
      const signature = createHmac("sha256", key).update(payload, "utf8").digest("base64url");
      return Object.freeze({ payload, signature });
    }
  });
}
