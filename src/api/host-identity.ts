import type { AuthenticatedPrincipal } from "./keycloak-auth.js";

/**
 * Host-owned directory boundary. Implementations must resolve the exact issuer +
 * subject pair from a trusted identity store; they must never accept a principal
 * identifier supplied by an HTTP caller.
 */
export interface HostPrincipalDirectory {
  resolvePrincipalId(issuer: string, subject: string): Promise<string | undefined>;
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
 *
 * This adapter is intentionally not wired by default: a deployment must supply
 * its real, trusted identity directory before it can establish internal identity.
 */
export function createHostIdentityResolver(
  directory: HostPrincipalDirectory
): (authenticated: AuthenticatedPrincipal) => Promise<HostPrincipal | undefined> {
  return async (authenticated) => {
    if (!authenticated || typeof authenticated.issuer !== "string" ||
        !authenticated.issuer.trim() || typeof authenticated.subject !== "string" ||
        !authenticated.subject.trim()) {
      return undefined;
    }

    try {
      const principalId = await directory.resolvePrincipalId(
        authenticated.issuer,
        authenticated.subject
      );
      if (typeof principalId !== "string" || !principalId.trim() ||
          principalId.length > 256 || /[\u0000-\u001f\u007f]/.test(principalId)) {
        return undefined;
      }
      return Object.freeze({
        principalId,
        issuer: authenticated.issuer,
        subject: authenticated.subject
      });
    } catch (error) {
      // Preserve operational failures so the API boundary can return 503.
      // Only an explicit missing or invalid mapping is represented as undefined.
      throw error;
    }
  };
}
