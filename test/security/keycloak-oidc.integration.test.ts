import { describe, expect, it } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { Pool } from "pg";
import { createSecurityBffMiddleware } from "../../src/web/security-bff.js";
import { createApiApp } from "../../src/api/app.js";
import { createWebSessionAuthMiddleware } from "../../src/web/session-auth.js";
import { getAuthenticatedPrincipal } from "../../src/core/authenticated-principal.js";
import { getSessionAccessToken } from "../../src/web/oidc-bff.js";
import { PostgresWebSessionStore } from "../../src/web/session-store.js";
import { PostgresOidcLoginTransactionStore } from "../../src/web/oidc-login-transactions.js";
import { decryptSessionTokenBundle, encryptSessionTokenBundle, hashOpaqueSecret } from "../../src/web/session-crypto.js";
import * as oidc from "openid-client";
import { discoverOidcClient, type OidcBffConfiguration } from "../../src/web/oidc-bff.js";

const environment = {
  issuer: process.env.INFINYX_KEYCLOAK_ISSUER,
  clientId: process.env.INFINYX_KEYCLOAK_CLIENT_ID,
  clientSecret: process.env.INFINYX_KEYCLOAK_CLIENT_SECRET,
  redirectUri: process.env.INFINYX_KEYCLOAK_REDIRECT_URI,
  publicOrigin: process.env.INFINYX_KEYCLOAK_PUBLIC_ORIGIN,
  username: process.env.INFINYX_KEYCLOAK_USERNAME,
  password: process.env.INFINYX_KEYCLOAK_PASSWORD,
  databaseUrl: process.env.DATABASE_URL
};

const enabled = Object.values(environment).every(value => typeof value === "string" && value.length > 0);

function setCookies(response: Response): string[] {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const values = headers.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""];
  return values.flatMap(value => value.split(/,(?=[^;,]+=)/u)).map(value => value.split(";", 1)[0]!).filter(Boolean);
}

function decodeHtml(value: string): string {
  return value
    .replace(/&amp;/gu, "&")
    .replace(/&quot;/gu, '"')
    .replace(/&#x27;/giu, "'")
    .replace(/&#39;/gu, "'")
    .replace(/&#x2f;/giu, "/")
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">");
}

function attributes(tag: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const match of tag.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gu)) {
    result.set(match[1]!.toLowerCase(), decodeHtml(match[2] ?? match[3] ?? match[4] ?? ""));
  }
  return result;
}

describe.skipIf(!enabled)("real Keycloak OIDC interoperability", () => {
  it("discovers the exact issuer and completes Authorization Code with PKCE S256", async () => {
    const configuration: OidcBffConfiguration = {
      issuer: environment.issuer!,
      clientId: environment.clientId!,
      clientSecret: environment.clientSecret!,
      redirectUri: environment.redirectUri!,
      publicOrigin: environment.publicOrigin!
    };
    const client = await discoverOidcClient(configuration);
    const metadata = client.serverMetadata();
    expect(metadata.issuer).toBe(configuration.issuer);
    expect(metadata.authorization_endpoint).toMatch(/^https:\/\//u);
    expect(metadata.token_endpoint).toMatch(/^https:\/\//u);
    expect(metadata.jwks_uri).toMatch(/^https:\/\//u);

    const state = oidc.randomState();
    const nonce = oidc.randomNonce();
    const codeVerifier = oidc.randomPKCECodeVerifier();
    const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier);
    const authorizationUrl = oidc.buildAuthorizationUrl(client, {
      redirect_uri: configuration.redirectUri,
      response_type: "code",
      scope: "openid",
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
      state,
      nonce
    });

    const loginPage = await fetch(authorizationUrl, { redirect: "manual" });
    expect(loginPage.status).toBe(200);
    const cookies = setCookies(loginPage);
    const html = await loginPage.text();
    const formTag = html.match(/<form\b[^>]*>/iu)?.[0];
    expect(formTag, "Keycloak login form should be present").toBeTruthy();
    const action = attributes(formTag!).get("action");
    expect(action).toBeTruthy();
    const formUrl = new URL(action!, loginPage.url || authorizationUrl.href);
    const form = new URLSearchParams();

    for (const match of html.matchAll(/<input\b[^>]*>/giu)) {
      const input = attributes(match[0]);
      const name = input.get("name");
      if (name && input.get("type") === "hidden") form.set(name, input.get("value") ?? "");
    }
    form.set("username", environment.username!);
    form.set("password", environment.password!);

    const loginResponse = await fetch(formUrl, {
      method: "POST",
      redirect: "manual",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        ...(cookies.length === 0 ? {} : { cookie: cookies.join("; ") })
      },
      body: form.toString()
    });
    expect([302, 303]).toContain(loginResponse.status);
    const location = loginResponse.headers.get("location");
    expect(location).toBeTruthy();
    const callbackUrl = new URL(location!);
    expect(callbackUrl.origin + callbackUrl.pathname).toBe(configuration.redirectUri);
    expect(callbackUrl.searchParams.get("state")).toBe(state);
    expect(callbackUrl.searchParams.get("code")).toBeTruthy();

    const tokenResponse = await oidc.authorizationCodeGrant(client, callbackUrl, {
      expectedState: state,
      expectedNonce: nonce,
      pkceCodeVerifier: codeVerifier,
      idTokenExpected: true
    });
    const claims = tokenResponse.claims();
    expect(claims?.iss).toBe(configuration.issuer);
    expect(typeof claims?.sub).toBe("string");
    expect((claims?.sub as string).length).toBeGreaterThan(0);
    expect(tokenResponse.token_type?.toLowerCase()).toBe("bearer");
    expect(typeof tokenResponse.access_token).toBe("string");
    expect(typeof tokenResponse.expires_in).toBe("number");
  }, 90_000);
  it("runs real Keycloak authentication through the BFF and verifies PostgreSQL session creation and logout", async () => {
    if (!environment.databaseUrl) throw new Error("DATABASE_URL is required for the Keycloak/PostgreSQL integration.");
    const configuration: OidcBffConfiguration = {
      issuer: environment.issuer!, clientId: environment.clientId!,
      clientSecret: environment.clientSecret!, redirectUri: environment.redirectUri!,
      publicOrigin: environment.publicOrigin!
    };
    const pool = new Pool({ connectionString: environment.databaseUrl, ssl: false, max: 4 });
    const userId = randomUUID();
    let server: Server | undefined;
    const completeProviderLogin = async (url: URL) => {
      const page = await fetch(url, { redirect: "manual" });
      expect(page.status).toBe(200);
      const cookies = setCookies(page);
      const html = await page.text();
      const tag = html.match(/<form\b[^>]*>/iu)?.[0];
      expect(tag).toBeTruthy();
      const action = new URL(attributes(tag!).get("action")!, page.url || url.href);
      const data = new URLSearchParams();
      for (const match of html.matchAll(/<input\b[^>]*>/giu)) {
        const input = attributes(match[0]);
        const name = input.get("name");
        if (name && input.get("type") === "hidden") data.set(name, input.get("value") ?? "");
      }
      data.set("username", environment.username!);
      data.set("password", environment.password!);
      return fetch(action, {
        method: "POST", redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded", ...(cookies.length ? { cookie: cookies.join("; ") } : {}) },
        body: data.toString()
      });
    };
    try {
      const client = await discoverOidcClient(configuration);
      const state = oidc.randomState(), nonce = oidc.randomNonce(), verifier = oidc.randomPKCECodeVerifier();
      const challenge = await oidc.calculatePKCECodeChallenge(verifier);
      const authUrl = oidc.buildAuthorizationUrl(client, {
        redirect_uri: configuration.redirectUri, response_type: "code", scope: "openid",
        code_challenge: challenge, code_challenge_method: "S256", state, nonce
      });
      const firstLogin = await completeProviderLogin(authUrl);
      expect([302, 303]).toContain(firstLogin.status);
      const firstCallback = new URL(firstLogin.headers.get("location")!);
      const firstTokens = await oidc.authorizationCodeGrant(client, firstCallback, {
        expectedState: state, expectedNonce: nonce, pkceCodeVerifier: verifier, idTokenExpected: true
      });
      const subject = firstTokens.claims()?.sub;
      expect(typeof subject).toBe("string");
      await pool.query("INSERT INTO users (id) VALUES ($1::uuid)", [userId]);
      await pool.query("INSERT INTO user_external_identities (user_id, issuer, subject) VALUES ($1::uuid, $2, $3)", [userId, configuration.issuer, subject]);

      const sessionEncryptionKey = randomBytes(32);
      const transactionEncryptionKey = randomBytes(32);
      const middleware = await createSecurityBffMiddleware({
        pool, configuration, sessionEncryptionKey, transactionEncryptionKey
      });
      const sessionAuth = createWebSessionAuthMiddleware({
        sessions: new PostgresWebSessionStore(pool, sessionEncryptionKey),
        audience: configuration.clientId,
        expectedOrigin: configuration.publicOrigin
      });
      const router = express.Router();
      router.use(express.json({ limit: "100kb" }));
      router.get("/protected-test", (request, response) => {
        const principal = getAuthenticatedPrincipal(request);
        response.status(principal ? 200 : 500).json(principal ? {
          userId: principal.userId, issuer: principal.issuer, subject: principal.subject,
          audience: principal.audience, trusted: true
        } : { trusted: false });
      });
      router.post("/protected-write-test", (_request, response) => response.status(204).end());
      const app = createApiApp({
        securityBff: middleware,
        authenticatedApi: { middleware: sessionAuth, router }
      });
      server = createServer(app);
      await new Promise<void>((resolve, reject) => {
        server!.once("error", reject);
        server!.listen(0, "127.0.0.1", resolve);
      });
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("BFF server did not bind.");
      const base = `http://127.0.0.1:${address.port}`;
      const start = await fetch(`${base}/auth/login`, { redirect: "manual" });
      expect(start.status).toBe(302);
      const txCookie = setCookies(start).find(value => value.startsWith("__Host-infinyx_oidc_tx="));
      expect(txCookie).toBeTruthy();
      const providerLogin = await completeProviderLogin(new URL(start.headers.get("location")!));
      expect([302, 303]).toContain(providerLogin.status);
      const callback = new URL(providerLogin.headers.get("location")!);
      expect(callback.origin + callback.pathname).toBe(configuration.redirectUri);
      const completed = await fetch(`${base}/auth/callback${callback.search}`, {
        redirect: "manual", headers: { cookie: txCookie! }
      });
      expect(completed.status).toBe(303);
      const sessionCookie = setCookies(completed).find(value => value.startsWith("__Host-infinyx_session="));
      expect(sessionCookie).toBeTruthy();

      const sessionResponse = await fetch(`${base}/auth/session`, { headers: { cookie: sessionCookie! } });
      expect(sessionResponse.status).toBe(200);
      const session = await sessionResponse.json() as { authenticated: boolean; userId?: string; csrfToken?: string };
      expect(session).toMatchObject({ authenticated: true, userId });
      expect(typeof session.csrfToken).toBe("string");
      const anonymousProtected = await fetch(`${base}/protected-test`);
      expect(anonymousProtected.status).toBe(401);
      const protectedResponse = await fetch(`${base}/protected-test`, { headers: { cookie: sessionCookie! } });
      expect(protectedResponse.status).toBe(200);
      expect(await protectedResponse.json()).toMatchObject({
        userId, issuer: configuration.issuer, subject, audience: [configuration.clientId], trusted: true
      });
      const csrfRejected = await fetch(`${base}/protected-write-test`, {
        method: "POST",
        headers: { cookie: sessionCookie!, "content-type": "application/json" },
        body: JSON.stringify({ untrusted: true })
      });
      expect(csrfRejected.status).toBe(403);
      const csrfAccepted = await fetch(`${base}/protected-write-test`, {
        method: "POST",
        headers: { cookie: sessionCookie!, origin: configuration.publicOrigin, "x-infinyx-csrf": session.csrfToken! }
      });
      expect(csrfAccepted.status).toBe(204);
      const persisted = await pool.query("SELECT user_id::text AS user_id, issuer, subject, revoked_at FROM web_sessions WHERE user_id = $1::uuid", [userId]);
      expect(persisted.rows).toHaveLength(1);
      expect(persisted.rows[0]).toMatchObject({ user_id: userId, issuer: configuration.issuer, subject, revoked_at: null });

      // Force the stored access token into the refresh window, then exercise the
      // real Keycloak refresh endpoint through INFINYX's durable reservation.
      const sessionId = sessionCookie!.slice(sessionCookie!.indexOf("=") + 1);
      const stored = await pool.query<{ encrypted_token_bundle: Buffer }>(
        "SELECT encrypted_token_bundle FROM web_sessions WHERE session_id_hash = $1",
        [hashOpaqueSecret(sessionId)]
      );
      const originalBundle = decryptSessionTokenBundle(stored.rows[0]!.encrypted_token_bundle, sessionEncryptionKey);
      await pool.query(
        "UPDATE web_sessions SET encrypted_token_bundle = $2 WHERE session_id_hash = $1",
        [hashOpaqueSecret(sessionId), encryptSessionTokenBundle({
          ...originalBundle, accessTokenExpiresAt: Date.now() - 1
        }, sessionEncryptionKey)]
      );
      const refreshedAccessToken = await getSessionAccessToken(sessionId, {
        configuration,
        client: await discoverOidcClient(configuration),
        database: pool,
        sessions: new PostgresWebSessionStore(pool, sessionEncryptionKey),
        loginTransactions: new PostgresOidcLoginTransactionStore(pool, transactionEncryptionKey)
      });
      expect(typeof refreshedAccessToken).toBe("string");
      expect(refreshedAccessToken).not.toBe(originalBundle.accessToken);
      const refreshedRow = await pool.query<{ encrypted_token_bundle: Buffer; refresh_attempt_id: string | null }>(
        "SELECT encrypted_token_bundle, refresh_attempt_id FROM web_sessions WHERE session_id_hash = $1",
        [hashOpaqueSecret(sessionId)]
      );
      expect(refreshedRow.rows[0]?.refresh_attempt_id).toBeNull();
      expect(decryptSessionTokenBundle(refreshedRow.rows[0]!.encrypted_token_bundle, sessionEncryptionKey).accessToken)
        .toBe(refreshedAccessToken);

      const logout = await fetch(`${base}/auth/logout`, {
        method: "POST",
        headers: { cookie: sessionCookie!, origin: configuration.publicOrigin, "x-infinyx-csrf": session.csrfToken! }
      });
      expect(logout.status).toBe(204);
      const anonymous = await fetch(`${base}/auth/session`, { headers: { cookie: sessionCookie! } });
      expect(await anonymous.json()).toEqual({ authenticated: false });
      const protectedAfterLogout = await fetch(`${base}/protected-test`, { headers: { cookie: sessionCookie! } });
      expect(protectedAfterLogout.status).toBe(401);
      const revoked = await pool.query("SELECT revoked_at FROM web_sessions WHERE user_id = $1::uuid", [userId]);
      expect(revoked.rows[0]?.revoked_at).not.toBeNull();
    } finally {
      if (server?.listening) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
      await pool.end();
    }
  }, 120_000);

});
