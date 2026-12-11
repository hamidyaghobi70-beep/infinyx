import type { RinovyxMetaOAuthAttempt } from "./meta-oauth-transaction.js";

export interface MetaOAuthAuthorizationConfig {
  readonly clientId: string;
  readonly redirectUri: string;
  /** Exact provider authorize endpoint selected by server configuration. */
  readonly authorizationEndpoint: string;
  /** Explicitly reviewed scopes; never accepted from an HTTP request. */
  readonly scopes: readonly string[];
}

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
const SCOPE = /^[A-Za-z][A-Za-z0-9_.:-]{0,127}$/u;

function secureHttpsUrl(value: string, label: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new TypeError(`Invalid Meta OAuth ${label}.`); }
  if (url.protocol !== "https:" || url.username || url.password ||
      url.hash || url.search || CONTROL.test(value)) {
    throw new TypeError(`Invalid Meta OAuth ${label}.`);
  }
  return url;
}

/**
 * Builds a server-owned authorization URL. The caller must persist the
 * one-time transaction before returning this URL to the browser. Scopes are
 * supplied by reviewed server configuration, never by the client.
 */
export function buildMetaOAuthAuthorizationUrl(
  config: MetaOAuthAuthorizationConfig,
  attempt: RinovyxMetaOAuthAttempt
): URL {
  if (!config || !attempt || typeof config.clientId !== "string" ||
      config.clientId.length < 1 || config.clientId.length > 256 ||
      CONTROL.test(config.clientId) || !Array.isArray(config.scopes) ||
      config.scopes.length < 1 || config.scopes.length > 32 ||
      config.scopes.some(scope => typeof scope !== "string" || !SCOPE.test(scope)) ||
      new Set(config.scopes).size !== config.scopes.length) {
    throw new TypeError("Invalid Meta OAuth server configuration.");
  }
  const endpoint = secureHttpsUrl(config.authorizationEndpoint, "authorization endpoint");
  const redirect = secureHttpsUrl(config.redirectUri, "redirect URI");
  const expectedHost = attempt.provider === "instagram_login"
    ? "www.instagram.com" : "www.facebook.com";
  const validPath = attempt.provider === "instagram_login"
    ? endpoint.pathname === "/oauth/authorize"
    : /^\/v[0-9]+\.[0-9]+\/dialog\/oauth$/u.test(endpoint.pathname);
  if (endpoint.hostname !== expectedHost || !validPath ||
      endpoint.port || redirect.port === "0") {
    throw new TypeError("Meta OAuth endpoint does not match the selected provider.");
  }
  if (!attempt.state || !attempt.codeChallenge ||
      attempt.codeChallengeMethod !== "S256" ||
      !Number.isFinite(attempt.expiresAt?.getTime()) ||
      attempt.expiresAt.getTime() <= Date.now()) {
    throw new TypeError("Meta OAuth transaction is invalid or expired.");
  }

  endpoint.searchParams.set("client_id", config.clientId);
  endpoint.searchParams.set("redirect_uri", redirect.toString());
  endpoint.searchParams.set("response_type", "code");
  endpoint.searchParams.set("scope", config.scopes.join(","));
  endpoint.searchParams.set("state", attempt.state);
  endpoint.searchParams.set("code_challenge", attempt.codeChallenge);
  endpoint.searchParams.set("code_challenge_method", "S256");
  return endpoint;
}
