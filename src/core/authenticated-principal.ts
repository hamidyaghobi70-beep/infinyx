import type { Request, RequestHandler } from "express";
import { AuthenticationError } from "./authentication-error.js";
import { isVerifiedExternalIdentity, type VerifiedExternalIdentity } from "./oidc-jwks-verifier.js";
import { isVerifiedWebSession, type VerifiedWebSessionIdentity } from "./verified-web-session.js";
import type { MfaAssurance } from "../security/mfa-assurance.js";

export { AuthenticationError } from "./authentication-error.js";
export { createOidcJwksPrincipalVerifier } from "./oidc-jwks-verifier.js";
export type { OidcJwksVerifierOptions } from "./oidc-jwks-verifier.js";
export { isVerifiedExternalIdentity } from "./oidc-jwks-verifier.js";
export type { VerifiedExternalIdentity } from "./oidc-jwks-verifier.js";

export interface AuthenticatedPrincipal {
  readonly userId: string;
  readonly issuer: string;
  readonly subject: string;
  readonly audience: readonly string[];
  readonly expiresAt: number;
  /** Present only for a verified server-side web session; never request supplied. */
  readonly sessionBindingDigest?: string;
  readonly mfaAssurance?: MfaAssurance;
}

const authenticatedPrincipals = new WeakSet<object>();
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export function createAuthenticatedPrincipalResolver(
  resolveInternalUserId: (issuer: string, subject: string) => string | null
): (identity: VerifiedExternalIdentity) => AuthenticatedPrincipal;
export function createAuthenticatedPrincipalResolver(
  resolveInternalUserId: (issuer: string, subject: string) => Promise<string | null>
): (identity: VerifiedExternalIdentity) => Promise<AuthenticatedPrincipal>;
export function createAuthenticatedPrincipalResolver(
  resolveInternalUserId: (issuer: string, subject: string) => string | null | Promise<string | null>
): (identity: VerifiedExternalIdentity) => AuthenticatedPrincipal | Promise<AuthenticatedPrincipal> {
  const create = (identity: VerifiedExternalIdentity, userId: string | null): AuthenticatedPrincipal => {
    if (!isVerifiedExternalIdentity(identity) ||
        typeof userId !== "string" || !UUID_PATTERN.test(userId)) {
      throw new AuthenticationError();
    }
    const principal = Object.freeze({
      userId,
      issuer: identity.issuer,
      subject: identity.subject,
      audience: Object.freeze([...identity.audience]),
      expiresAt: identity.expiresAt
    });
    authenticatedPrincipals.add(principal);
    return principal;
  };
  return (identity) => {
    if (!isVerifiedExternalIdentity(identity)) throw new AuthenticationError();
    try {
      const resolved = resolveInternalUserId(identity.issuer, identity.subject);
      if (resolved instanceof Promise) {
        return resolved.then((userId) => create(identity, userId)).catch(() => {
          throw new AuthenticationError();
        });
      }
      return create(identity, resolved);
    } catch {
      throw new AuthenticationError();
    }
  };
}


/**
 * Creates a trusted API principal only from a session returned by the
 * PostgreSQL session store. Plain objects supplied by request data cannot
 * satisfy the store's module-private verification marker.
 */
export function createWebSessionAuthenticatedPrincipal(
  session: VerifiedWebSessionIdentity,
  audience: string,
  currentTime: Date = new Date(),
  refreshedIdleExpiresAt?: Date
): AuthenticatedPrincipal {
  if (!isVerifiedWebSession(session) ||
      typeof session.userId !== "string" || !UUID_PATTERN.test(session.userId) ||
      typeof session.issuer !== "string" || typeof session.subject !== "string" ||
      typeof session.sessionBindingDigest !== "string" ||
      !/^[A-Za-z0-9_-]{43}$/u.test(session.sessionBindingDigest) ||
      Buffer.from(session.sessionBindingDigest, "base64url").length !== 32 ||
      Buffer.from(session.sessionBindingDigest, "base64url").toString("base64url") !== session.sessionBindingDigest ||
      session.subject.trim().length < 1 || session.subject.length > 512 ||
      /[\u0000-\u001f\u007f-\u009f]/u.test(session.subject) ||
      typeof audience !== "string" || audience.trim().length < 1 || audience !== audience.trim() || audience.length > 256 ||
      !(session.idleExpiresAt instanceof Date) ||
      !Number.isFinite(session.idleExpiresAt.getTime()) ||
      !(session.absoluteExpiresAt instanceof Date) ||
      !Number.isFinite(session.absoluteExpiresAt.getTime()) ||
      (refreshedIdleExpiresAt !== undefined &&
        (!(refreshedIdleExpiresAt instanceof Date) || !Number.isFinite(refreshedIdleExpiresAt.getTime()))) ||
      !(currentTime instanceof Date) || !Number.isFinite(currentTime.getTime())) {
    throw new AuthenticationError();
  }
  let issuer: URL;
  try { issuer = new URL(session.issuer); }
  catch { throw new AuthenticationError(); }
  const expiresAt = Math.floor(
    Math.min(refreshedIdleExpiresAt?.getTime() ?? session.idleExpiresAt.getTime(), session.absoluteExpiresAt.getTime()) / 1000
  );
  if (issuer.protocol !== "https:" || /\s/u.test(session.issuer) || issuer.username || issuer.password ||
      issuer.search || issuer.hash || expiresAt <= Math.floor(currentTime.getTime() / 1000)) {
    throw new AuthenticationError();
  }
  const principal = Object.freeze({
    userId: session.userId,
    issuer: session.issuer,
    subject: session.subject,
    audience: Object.freeze([audience]),
    expiresAt,
    sessionBindingDigest: session.sessionBindingDigest,
    ...(session.mfaAssurance === undefined ? {} : { mfaAssurance: session.mfaAssurance })
  });
  authenticatedPrincipals.add(principal);
  return principal;
}

export function isAuthenticatedPrincipal(value: unknown): value is AuthenticatedPrincipal {
  return !!value && typeof value === "object" && authenticatedPrincipals.has(value);
}

/** Personal memory is keyed only by the stable internal user ID. */
export function createPrincipalMemoryScope(
  principal: AuthenticatedPrincipal,
  moduleId: string
) {
  if (!isAuthenticatedPrincipal(principal) || !validModuleId(moduleId)) {
    throw new AuthenticationError();
  }
  return Object.freeze({ scope: "personal" as const, userId: principal.userId, moduleId });
}

export type ExternalIdentityVerifier =
  (token: string) => VerifiedExternalIdentity | Promise<VerifiedExternalIdentity>;

export type AuthenticatedPrincipalResolver =
  (identity: VerifiedExternalIdentity) => AuthenticatedPrincipal | Promise<AuthenticatedPrincipal>;

export function createBearerAuthMiddleware(
  verifyToken: ExternalIdentityVerifier,
  resolvePrincipal: AuthenticatedPrincipalResolver
): RequestHandler {
  return (request, response, next) => {
    const header = request.header("authorization");
    const reject = () => { response.status(401).json({ error: "unauthorized" }); };
    if (!header || !/^Bearer [^\s]+$/.test(header)) {
      reject();
      return;
    }
    void (async () => {
      try {
        const identity = await verifyToken(header.slice(7));
        const principal = await resolvePrincipal(identity);
        if (!isAuthenticatedPrincipal(principal)) {
          reject();
          return;
        }
        response.locals.authenticatedPrincipal = principal;
        next();
      } catch {
        reject();
      }
    })();
  };
}

export function getAuthenticatedPrincipal(request: Request): AuthenticatedPrincipal | null {
  const principal = (request.res?.locals as
    { authenticatedPrincipal?: unknown } | undefined)?.authenticatedPrincipal;
  return isAuthenticatedPrincipal(principal) ? principal : null;
}

function validModuleId(value: unknown): value is string {
  return typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= 128 &&
    !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
}
