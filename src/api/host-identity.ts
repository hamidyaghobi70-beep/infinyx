import type { AuthenticatedPrincipal } from "./keycloak-auth.js";

/**
 * Host-owned directory boundary. Implementations must resolve the exact issuer +
 * subject pair from a trusted identity store; they must never accept a principal
 * identifier supplied by an HTTP caller.
 *
 * Implementations should pass the optional signal to their database/client driver
 * where cancellation is supported. A driver that cannot cancel must be documented
 * as a cancellation-propagation limitation.
 */
export interface HostPrincipalDirectory {
  resolvePrincipalId(
    issuer: string,
    subject: string,
    signal?: AbortSignal
  ): Promise<string | undefined>;
}

export interface HostPrincipal {
  readonly principalId: string;
  readonly issuer: string;
  readonly subject: string;
}

/**
 * Resolves a verified external identity to an internal immutable principal.
 * Unknown identities and malformed directory results return undefined (403).
 * Operational directory failures propagate to the API boundary (503).
 * Caller cancellation is propagated to the directory and is never converted to
 * an identity denial.
 *
 * This adapter is intentionally not wired by default: a deployment must supply
 * its real, trusted identity directory before it can establish internal identity.
 */
export function createHostIdentityResolver(
  directory: HostPrincipalDirectory
): (
  authenticated: AuthenticatedPrincipal,
  signal?: AbortSignal
) => Promise<HostPrincipal | undefined> {
  return async (authenticated, signal) => {
    if (!authenticated || typeof authenticated.issuer !== "string" ||
        !authenticated.issuer.trim() || typeof authenticated.subject !== "string" ||
        !authenticated.subject.trim()) {
      return undefined;
    }
    if (signal?.aborted) {
      throw signal.reason ?? new Error("Resolver operation aborted");
    }

    const principalId = await directory.resolvePrincipalId(
      authenticated.issuer,
      authenticated.subject,
      signal
    );

    if (signal?.aborted) {
      throw signal.reason ?? new Error("Resolver operation aborted");
    }
    if (typeof principalId !== "string" || !principalId.trim() ||
        principalId.length > 256 || /[\u0000-\u001f\u007f]/.test(principalId)) {
      return undefined;
    }
    return Object.freeze({
      principalId,
      issuer: authenticated.issuer,
      subject: authenticated.subject
    });
  };
}
