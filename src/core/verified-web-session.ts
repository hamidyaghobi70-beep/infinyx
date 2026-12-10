import type { MfaAssurance } from "../security/mfa-assurance.js";

export interface VerifiedWebSessionIdentity {
  /** SHA-256 digest of the opaque cookie ID; never the raw session secret. */
  readonly sessionBindingDigest: string;
  readonly mfaAssurance?: MfaAssurance;
  readonly userId: string;
  readonly issuer: string;
  readonly subject: string;
  readonly idleExpiresAt: Date;
  readonly absoluteExpiresAt: Date;
}

const verifiedWebSessions = new WeakSet<object>();

/** Internal persistence-boundary marker; only trusted server adapters should call this. */
export function markVerifiedWebSession<T extends object>(session: T): T {
  verifiedWebSessions.add(session);
  return session;
}

export function isVerifiedWebSession(value: unknown): value is VerifiedWebSessionIdentity {
  return !!value && typeof value === "object" && verifiedWebSessions.has(value);
}
