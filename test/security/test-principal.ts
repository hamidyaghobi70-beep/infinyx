import { generateKeyPairSync, sign } from "node:crypto";
import {
  createAuthenticatedPrincipalResolver,
  createOidcJwksPrincipalVerifier,
  createWebSessionAuthenticatedPrincipal,
  type AuthenticatedPrincipal
} from "../../src/core/authenticated-principal.js";
import { markVerifiedWebSession } from "../../src/core/verified-web-session.js";

export interface TestPrincipalOptions {
  readonly issuer: string;
  readonly audience: string;
  readonly subject: string;
  readonly userId: string;
  readonly tenantId?: string;
  readonly sessionBindingDigest?: string;
}

export async function createTestPrincipal(
  options: TestPrincipalOptions
): Promise<AuthenticatedPrincipal> {
  const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const now = Math.floor(Date.now() / 1000);
  const jwk = {
    ...keys.publicKey.export({ format: "jwk" }),
    kid: "test-key",
    use: "sig",
    alg: "RS256"
  };
  const fetcher: typeof fetch = async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/.well-known/openid-configuration")) {
      return new Response(JSON.stringify({
        issuer: options.issuer,
        jwks_uri: `${options.issuer.replace(/\/$/u, "")}/test-jwks`
      }), { status: 200 });
    }
    return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
  };
  const verifier = createOidcJwksPrincipalVerifier({
    issuer: options.issuer,
    audience: options.audience,
    authorizedParties: ["infinyx-test-client"],
    accessTokenType: "Bearer",
    now: () => now,
    fetcher
  });
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const input = [
    encode({ alg: "RS256", typ: "JWT", kid: "test-key" }),
    encode({
      iss: options.issuer,
      aud: options.audience,
      sub: options.subject,
      exp: now + 300,
      iat: now - 10,
      typ: "Bearer",
      azp: "infinyx-test-client",
      ...(options.tenantId ? { tenant_id: options.tenantId } : {})
    })
  ].join(".");
  const jwt = `${input}.${sign("RSA-SHA256", Buffer.from(input), keys.privateKey).toString("base64url")}`;
  const identity = await verifier(jwt);
  return createAuthenticatedPrincipalResolver(() => options.userId)(identity);
}

/** Trusted test-only platform staff principal with a fresh, provider-shaped MFA claim set. */
export async function createTestPlatformFinancePrincipal(
  options: TestPrincipalOptions
): Promise<AuthenticatedPrincipal> {
  const now = new Date();
  const session = markVerifiedWebSession({
    userId: options.userId,
    issuer: options.issuer,
    subject: options.subject,
    sessionBindingDigest: options.sessionBindingDigest ?? Buffer.alloc(32, 17).toString("hex"),
    idleExpiresAt: new Date(now.getTime() + 30 * 60 * 1000),
    absoluteExpiresAt: new Date(now.getTime() + 60 * 60 * 1000),
    mfaAssurance: {
      authTime: Math.floor(now.getTime() / 1000),
      acr: "urn:rinovyx:loa:2",
      amr: ["pwd", "otp"]
    }
  });
  return createWebSessionAuthenticatedPrincipal(session, options.audience, now);
}
