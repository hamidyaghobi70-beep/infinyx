import { afterEach, describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import type { Server } from "node:http";
import type * as oidc from "openid-client";
import { createBffHttpServer } from "../../src/web/bff-server.js";
import {
  createOpaqueSessionId,
  createCsrfToken,
  hashCsrfToken
} from "../../src/web/session-crypto.js";
import {
  PostgresOidcLoginTransactionStore
} from "../../src/web/oidc-login-transactions.js";
import {
  PostgresWebSessionStore
} from "../../src/web/session-store.js";
import {
  createOidcBffHandlers,
  type OidcBffClient,
  type OidcBffConfiguration
} from "../../src/web/oidc-bff.js";

const servers: Server[] = [];
const issuer = "https://identity.infinyx.test";
const publicOrigin = "https://app.infinyx.test";
const redirectUri = `${publicOrigin}/auth/callback`;
const userId = "10000000-0000-4000-8000-000000000001";

async function openServer(handlers: ReturnType<typeof createOidcBffHandlers>) {
  const server = createBffHttpServer({
    ...handlers,
    startReauth: (_request, response) => { response.statusCode = 404; response.end(); },
    handleReauthCallback: (_request, response) => { response.statusCode = 404; response.end(); },
    startUnlinkReauth: (_request, response) => { response.statusCode = 404; response.end(); },
    handleUnlinkReauthCallback: (_request, response) => { response.statusCode = 404; response.end(); },
    unlinkIdentity: (_request, response) => { response.statusCode = 404; response.end(); },
    startLink: (_request, response) => { response.statusCode = 404; response.end(); },
    handleLinkCallback: (_request, response) => { response.statusCode = 404; response.end(); },
    startAccountRecovery: (_request, response) => { response.statusCode = 404; response.end(); },
    handleAccountRecoveryCallback: (_request, response) => { response.statusCode = 404; response.end(); }
  });
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test server address");
  return `http://127.0.0.1:${address.port}`;
}

function getCookies(response: Response): string[] {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  return headers.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""];
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server =>
    new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  ));
});

function setup() {
  const state = createOpaqueSessionId();
  const nonce = createOpaqueSessionId();
  const verifier = createOpaqueSessionId();
  const csrfToken = createCsrfToken();
  const tokenResponse = {
    access_token: "synthetic-access-token",
    refresh_token: "synthetic-refresh-token",
    token_type: "Bearer",
    expires_in: 300,
    claims: () => ({ iss: issuer, sub: "subject-123", aud: "infinyx-web" })
  };
  const refreshTokenGrant = vi.fn(async () => ({
    access_token: "refreshed-access-token",
    refresh_token: "rotated-refresh-token",
    token_type: "Bearer",
    expires_in: 300
  }));
  const authorizationCodeGrant = vi.fn(async (_config: unknown, _url: URL, checks: unknown) => {
    expect(checks).toEqual({
      expectedState: state,
      expectedNonce: nonce,
      pkceCodeVerifier: verifier,
      idTokenExpected: true
    });
    return tokenResponse;
  });
  let authorizationParams: Record<string, string> | undefined;
  const oidcClient = {
    randomState: () => state,
    randomNonce: () => nonce,
    randomPKCECodeVerifier: () => verifier,
    calculatePKCECodeChallenge: async (value: string) => {
      expect(value).toBe(verifier);
      return "synthetic-pkce-challenge";
    },
    buildAuthorizationUrl: (_config: unknown, params: Record<string, string>) => {
      authorizationParams = { ...params };
      expect(params.code_challenge_method).toBe("S256");
      expect(params.nonce).toBe(nonce);
      expect(params.state).toBe(state);
      return new URL("https://idp.example.test/authorize?client_id=infinyx-web");
    },
    authorizationCodeGrant,
    refreshTokenGrant,
    tokenRevocation: vi.fn(async () => undefined)
  } as unknown as OidcBffClient;

  let transactionConsumed = false;
  let createdLoginPayload: { stepUp?: boolean; registrationRole?: "buyer" | "seller" } = {};
  const pendingTransactions = {
    create: vi.fn(async (_state: string, _binding: string, payload: { stepUp?: boolean; registrationRole?: "buyer" | "seller" }) => {
      createdLoginPayload = payload;
    }),
    consume: vi.fn(async () => {
      if (transactionConsumed) return null;
      transactionConsumed = true;
      return { codeVerifier: verifier, nonce, ...createdLoginPayload };
    })
  } as unknown as PostgresOidcLoginTransactionStore;

  let createdSession: Record<string, unknown> | undefined;
  const storedSession = {
    userId,
    issuer,
    subject: "subject-123",
    csrfTokenHash: hashCsrfToken(csrfToken),
    csrfToken,
    tokenBundle: {
      accessToken: "synthetic-access-token",
      refreshToken: "synthetic-refresh-token",
      accessTokenExpiresAt: Date.now() + 300_000,
      csrfToken
    },
    idleExpiresAt: new Date(Date.now() + 1_800_000),
    absoluteExpiresAt: new Date(Date.now() + 28_800_000)
  };
  const sessions = {
    create: vi.fn(async (value: Record<string, unknown>) => { createdSession = value; }),
    findActive: vi.fn(async () => storedSession),
    upgradeMfaAssurance: vi.fn(async () => true),
    touch: vi.fn(async () => true),
    revoke: vi.fn(async () => undefined),
    getUsableAccessToken: vi.fn(async (_sessionId: string, refresh: (token: string) => Promise<{ accessToken: string }>) => {
      const result = await refresh("synthetic-refresh-token");
      return result.accessToken;
    })
  } as unknown as PostgresWebSessionStore;

  const registrationQuery = vi.fn(async (_sql: string, _values?: readonly unknown[]) => ({ rows: [{ id: userId }], rowCount: 1 }));
  const registrationRelease = vi.fn();
  const database = {
    query: vi.fn(async () => ({ rows: [{ user_id: userId }], rowCount: 1 })),
    connect: vi.fn(async () => ({ query: registrationQuery, release: registrationRelease }))
  } as unknown as Pool;

  const configuration: OidcBffConfiguration = {
    issuer,
    clientId: "infinyx-web",
    clientSecret: "synthetic-client-secret",
    redirectUri,
    publicOrigin,
    platformFinanceMfaPolicy: {
      requiredAcr: "urn:rinovyx:loa:2",
      requiredAmr: "otp",
      maxAgeSeconds: 300
    }
  };

  const dependencies = {
    configuration,
    client: {} as oidc.Configuration,
    database,
    sessions,
    loginTransactions: pendingTransactions,
    oidcClient
  };
  const handlers = createOidcBffHandlers(dependencies);

  return {
    handlers, dependencies, state, nonce, verifier, csrfToken, tokenResponse,
    authorizationCodeGrant, oidcClient, pendingTransactions, sessions,
    database, storedSession, registrationQuery, registrationRelease,
    get createdSession() { return createdSession; },
    get authorizationParams() { return authorizationParams; }
  };
}

describe("OIDC-backed Node BFF handlers", () => {
  it("requests a fresh platform-finance MFA step-up and persists validated OIDC assurance claims", async () => {
    const f = setup();
    f.tokenResponse.claims = () => ({
      iss: issuer, sub: "subject-123", aud: "infinyx-web",
      auth_time: Math.floor(Date.now() / 1000),
      acr: "urn:rinovyx:loa:2",
      amr: ["pwd", "otp"]
    });
    const base = await openServer(f.handlers);
    const initialSessionId = createOpaqueSessionId();
    const login = await fetch(`${base}/auth/login?step_up=platform-finance`, {
      redirect: "manual",
      headers: { cookie: `__Host-infinyx_session=${initialSessionId}` }
    });
    expect(login.status).toBe(302);
    expect(f.authorizationParams).toMatchObject({
      acr_values: "urn:rinovyx:loa:2",
      prompt: "login",
      max_age: "0"
    });
    const bindingCookie = getCookies(login)[0]!.split(";")[0]!;
    expect(f.pendingTransactions.create).toHaveBeenCalledWith(
      f.state, expect.any(String),
      {
        codeVerifier: f.verifier, nonce: f.nonce, stepUp: true,
        stepUpSessionId: initialSessionId, stepUpUserId: userId,
        stepUpIssuer: issuer, stepUpSubject: "subject-123"
      },
      expect.any(Date)
    );
    const callback = await fetch(
      `${base}/auth/callback?state=${f.state}&code=synthetic-code`,
      { redirect: "manual", headers: { cookie: `${bindingCookie}; __Host-infinyx_session=${initialSessionId}` } }
    );
    expect(callback.status).toBe(303);
    expect(f.sessions.upgradeMfaAssurance).toHaveBeenCalledWith(
      initialSessionId,
      { userId, issuer, subject: "subject-123" },
      expect.objectContaining({
        accessToken: "synthetic-access-token",
        refreshToken: "synthetic-refresh-token",
        mfaAssurance: expect.objectContaining({
          acr: "urn:rinovyx:loa:2", amr: ["pwd", "otp"]
        })
      })
    );
    expect(f.sessions.create).not.toHaveBeenCalled();
    expect(f.sessions.revoke).not.toHaveBeenCalled();
    expect(getCookies(callback).some(cookie => cookie.startsWith(`__Host-infinyx_session=${initialSessionId}`))).toBe(true);
  });

  it("fails closed when logout revokes the original session before the MFA assurance upgrade", async () => {
    const f = setup();
    f.tokenResponse.claims = () => ({
      iss: issuer, sub: "subject-123", aud: "infinyx-web",
      auth_time: Math.floor(Date.now() / 1000),
      acr: "urn:rinovyx:loa:2", amr: ["pwd", "otp"]
    });
    vi.mocked(f.sessions.upgradeMfaAssurance).mockResolvedValueOnce(false);
    const initialSessionId = createOpaqueSessionId();
    const base = await openServer(f.handlers);
    const login = await fetch(`${base}/auth/login?step_up=platform-finance`, {
      redirect: "manual",
      headers: { cookie: `__Host-infinyx_session=${initialSessionId}` }
    });
    const bindingCookie = getCookies(login)[0]!.split(";")[0]!;
    const callback = await fetch(
      `${base}/auth/callback?state=${f.state}&code=synthetic-code`,
      { redirect: "manual", headers: { cookie: `${bindingCookie}; __Host-infinyx_session=${initialSessionId}` } }
    );
    expect(callback.status).toBe(401);
    expect(f.sessions.upgradeMfaAssurance).toHaveBeenCalledOnce();
    expect(f.sessions.create).not.toHaveBeenCalled();
    expect(f.sessions.revoke).not.toHaveBeenCalled();
  });

  it("rejects a step-up callback when the provider omits fresh MFA assurance", async () => {
    const f = setup();
    const base = await openServer(f.handlers);
    const initialSessionId = createOpaqueSessionId();
    const login = await fetch(`${base}/auth/login?step_up=platform-finance`, {
      redirect: "manual",
      headers: { cookie: `__Host-infinyx_session=${initialSessionId}` }
    });
    const bindingCookie = getCookies(login)[0]!.split(";")[0]!;
    const callback = await fetch(
      `${base}/auth/callback?state=${f.state}&code=synthetic-code`,
      { redirect: "manual", headers: { cookie: `${bindingCookie}; __Host-infinyx_session=${initialSessionId}` } }
    );
    expect(callback.status).toBe(401);
    expect(f.sessions.create).not.toHaveBeenCalled();
  });


  it("requires an active prior session before starting finance MFA step-up", async () => {
    const f = setup();
    vi.mocked(f.sessions.findActive).mockResolvedValueOnce(null);
    const base = await openServer(f.handlers);
    const login = await fetch(`${base}/auth/login?step_up=platform-finance`, {
      redirect: "manual",
      headers: { cookie: `__Host-infinyx_session=${createOpaqueSessionId()}` }
    });
    expect(login.status).toBe(401);
    expect(f.pendingTransactions.create).not.toHaveBeenCalled();
  });

  it("rejects a step-up callback if the browser session was replaced", async () => {
    const f = setup();
    f.tokenResponse.claims = () => ({
      iss: issuer, sub: "subject-123", aud: "infinyx-web",
      auth_time: Math.floor(Date.now() / 1000),
      acr: "urn:rinovyx:loa:2", amr: ["pwd", "otp"]
    });
    const initialSessionId = createOpaqueSessionId();
    const base = await openServer(f.handlers);
    const login = await fetch(`${base}/auth/login?step_up=platform-finance`, {
      redirect: "manual",
      headers: { cookie: `__Host-infinyx_session=${initialSessionId}` }
    });
    const bindingCookie = getCookies(login)[0]!.split(";")[0]!;
    const replacementSessionId = createOpaqueSessionId();
    const callback = await fetch(
      `${base}/auth/callback?state=${f.state}&code=synthetic-code`,
      { redirect: "manual", headers: { cookie: `${bindingCookie}; __Host-infinyx_session=${replacementSessionId}` } }
    );
    expect(callback.status).toBe(401);
    expect(f.sessions.create).not.toHaveBeenCalled();
    expect(f.sessions.revoke).not.toHaveBeenCalled();
  });

  it("rejects a step-up callback when the OIDC identity maps to a different internal user", async () => {
    const f = setup();
    f.tokenResponse.claims = () => ({
      iss: issuer, sub: "subject-123", aud: "infinyx-web",
      auth_time: Math.floor(Date.now() / 1000),
      acr: "urn:rinovyx:loa:2", amr: ["pwd", "otp"]
    });
    const initialSessionId = createOpaqueSessionId();
    const base = await openServer(f.handlers);
    const login = await fetch(`${base}/auth/login?step_up=platform-finance`, {
      redirect: "manual",
      headers: { cookie: `__Host-infinyx_session=${initialSessionId}` }
    });
    const bindingCookie = getCookies(login)[0]!.split(";")[0]!;
    vi.mocked(f.database.query).mockResolvedValueOnce({
      rows: [{ user_id: "10000000-0000-4000-8000-000000000002" }], rowCount: 1
    } as never);
    const callback = await fetch(
      `${base}/auth/callback?state=${f.state}&code=synthetic-code`,
      { redirect: "manual", headers: { cookie: `${bindingCookie}; __Host-infinyx_session=${initialSessionId}` } }
    );
    expect(callback.status).toBe(401);
    expect(f.sessions.create).not.toHaveBeenCalled();
    expect(f.sessions.revoke).not.toHaveBeenCalled();
  });

  it.each(["buyer", "seller"] as const)("creates a verified %s account and stores its onboarding role atomically", async role => {
    const f = setup();
    f.tokenResponse.claims = () => ({
      iss: issuer, sub: "new-subject-456", aud: "infinyx-web",
      email: "New.User@example.test", email_verified: true, name: "New User"
    });
    const base = await openServer(f.handlers);
    const login = await fetch(`${base}/auth/login?register=${role}`, { redirect: "manual" });
    expect(login.status).toBe(302);
    expect(f.authorizationParams?.scope).toBe("openid email profile");
    expect(f.pendingTransactions.create).toHaveBeenCalledWith(
      f.state, expect.any(String),
      { codeVerifier: f.verifier, nonce: f.nonce, registrationRole: role },
      expect.any(Date)
    );
    const bindingCookie = getCookies(login)[0]!.split(";")[0]!;
    const callback = await fetch(
      `${base}/auth/callback?state=${f.state}&code=synthetic-code`,
      { redirect: "manual", headers: { cookie: bindingCookie } }
    );
    expect(callback.status).toBe(303);
    expect(callback.headers.get("location")).toBe(
      role === "seller" ? "/register/complete?role=seller" : "/register/complete?role=buyer"
    );
    expect(f.database.connect).toHaveBeenCalledOnce();
    expect(f.database.query).not.toHaveBeenCalled();
    expect(f.registrationQuery.mock.calls.map(call => call[0])).toEqual([
      "BEGIN",
      "INSERT INTO users DEFAULT VALUES RETURNING id::text AS id",
      "INSERT INTO user_external_identities (user_id, issuer, subject) VALUES ($1::uuid, $2, $3)",
      expect.stringContaining("INSERT INTO user_onboarding_profiles"),
      "COMMIT"
    ]);
    expect(f.registrationQuery.mock.calls[3]?.[1]).toEqual([
      userId, role, "New User", "new.user@example.test", role === "seller" ? "pending_review" : "active"
    ]);
    expect(f.registrationRelease).toHaveBeenCalledOnce();
    expect(f.sessions.create).toHaveBeenCalledOnce();
  });

  it("rejects self-service registration when the identity provider has not verified the email", async () => {
    const f = setup();
    f.tokenResponse.claims = () => ({
      iss: issuer, sub: "unverified-subject", aud: "infinyx-web",
      email: "new.user@example.test", email_verified: false, name: "New User"
    });
    const base = await openServer(f.handlers);
    const login = await fetch(`${base}/auth/login?register=buyer`, { redirect: "manual" });
    const bindingCookie = getCookies(login)[0]!.split(";")[0]!;
    const callback = await fetch(
      `${base}/auth/callback?state=${f.state}&code=synthetic-code`,
      { redirect: "manual", headers: { cookie: bindingCookie } }
    );
    expect(callback.status).toBe(422);
    expect(f.database.connect).not.toHaveBeenCalled();
    expect(f.sessions.create).not.toHaveBeenCalled();
  });

  it("starts an authorization-code login with PKCE, state, nonce, and browser binding", async () => {
    const f = setup();
    const base = await openServer(f.handlers);
    const response = await fetch(`${base}/auth/login`, { redirect: "manual" });
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("location")!);
    expect(location.origin).toBe("https://idp.example.test");
    expect(f.pendingTransactions.create).toHaveBeenCalledOnce();
    const args = vi.mocked(f.pendingTransactions.create).mock.calls[0];
    expect(args?.[0]).toBe(f.state);
    expect(args?.[2]).toEqual({ codeVerifier: f.verifier, nonce: f.nonce });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(getCookies(response)[0]).toContain("__Host-infinyx_oidc_tx=");
  });

  it("consumes the one-time callback transaction and creates a server-side session", async () => {
    const f = setup();
    const base = await openServer(f.handlers);
    const login = await fetch(`${base}/auth/login`, { redirect: "manual" });
    const bindingCookie = getCookies(login)[0]!.split(";")[0]!;
    const previousSessionId = createOpaqueSessionId();
    const callback = await fetch(
      `${base}/auth/callback?state=${f.state}&code=synthetic-code&iss=${encodeURIComponent(issuer)}&returnTo=https%3A%2F%2Fevil.example`,
      { redirect: "manual", headers: { cookie: `${bindingCookie}; __Host-infinyx_session=${previousSessionId}` } }
    );
    expect(callback.status).toBe(303);
    expect(callback.headers.get("location")).toBe("/");
    expect(f.pendingTransactions.consume).toHaveBeenCalledWith(f.state, bindingCookie.split("=")[1]);
    expect(f.authorizationCodeGrant).toHaveBeenCalledOnce();
    expect(f.database.query).toHaveBeenCalledWith(expect.stringContaining("user_external_identities"), [issuer, "subject-123"]);
    expect(vi.mocked(f.database.query).mock.calls[0]?.[0]).toContain("INNER JOIN user_external_identity_lifecycle");
    expect(vi.mocked(f.database.query).mock.calls[0]?.[0]).toContain("lifecycle.status = 'active'");
    expect(f.sessions.create).toHaveBeenCalledOnce();
    expect(f.sessions.revoke).toHaveBeenCalledWith(previousSessionId);
    expect(f.createdSession).toMatchObject({
      userId,
      issuer,
      subject: "subject-123"
    });
    const cookies = getCookies(callback);
    expect(cookies.some(cookie => cookie.startsWith("__Host-infinyx_session="))).toBe(true);
    expect(cookies.some(cookie => cookie.includes("__Host-infinyx_oidc_tx=") && cookie.includes("Max-Age=0"))).toBe(true);
    expect(callback.headers.get("cache-control")).toBe("no-store");

    const replay = await fetch(
      `${base}/auth/callback?state=${f.state}&code=synthetic-code`,
      { redirect: "manual", headers: { cookie: bindingCookie } }
    );
    expect(replay.status).toBe(401);
    expect(f.sessions.create).toHaveBeenCalledOnce();
  });

  it("accepts the case-insensitive OAuth Bearer token type", async () => {
    const f = setup();
    f.tokenResponse.token_type = "bearer";
    const base = await openServer(f.handlers);
    const login = await fetch(`${base}/auth/login`, { redirect: "manual" });
    const bindingCookie = getCookies(login)[0]!.split(";")[0]!;
    const callback = await fetch(
      `${base}/auth/callback?state=${f.state}&code=synthetic-code`,
      { redirect: "manual", headers: { cookie: bindingCookie } }
    );
    expect(callback.status).toBe(303);
    expect(f.sessions.create).toHaveBeenCalledOnce();
  });

  it("fails closed when the validated token response cannot expose claims", async () => {
    const f = setup();
    f.tokenResponse.claims = () => { throw new Error("claims unavailable"); };
    const base = await openServer(f.handlers);
    const login = await fetch(`${base}/auth/login`, { redirect: "manual" });
    const bindingCookie = getCookies(login)[0]!.split(";")[0]!;
    const callback = await fetch(
      `${base}/auth/callback?state=${f.state}&code=synthetic-code`,
      { redirect: "manual", headers: { cookie: bindingCookie } }
    );
    expect(callback.status).toBe(401);
    expect(f.sessions.create).not.toHaveBeenCalled();
    expect(f.database.query).not.toHaveBeenCalled();
  });

  it.each([
    ["duplicate state", (state: string) => `state=${state}&state=${state}&code=synthetic-code`],
    ["duplicate code", (state: string) => `state=${state}&code=one&code=two`],
    ["provider error", (state: string) => `state=${state}&error=access_denied`],
    ["issuer mismatch", (state: string) => `state=${state}&code=synthetic-code&iss=https%3A%2F%2Fevil.example`]
  ])("rejects ambiguous or mismatched OIDC callback parameters: %s", async (_case, makeQuery) => {
    const f = setup();
    const base = await openServer(f.handlers);
    const login = await fetch(`${base}/auth/login`, { redirect: "manual" });
    const bindingCookie = getCookies(login)[0]!.split(";")[0]!;
    const callback = await fetch(
      `${base}/auth/callback?${makeQuery(f.state)}`,
      { redirect: "manual", headers: { cookie: bindingCookie } }
    );

    expect(callback.status).toBe(401);
    expect(f.pendingTransactions.consume).not.toHaveBeenCalled();
    expect(f.authorizationCodeGrant).not.toHaveBeenCalled();
    expect(f.sessions.create).not.toHaveBeenCalled();
  });

  it("denies login when the external identity lifecycle is revoked or missing", async () => {
    const f = setup();
    vi.mocked(f.database.query).mockResolvedValueOnce({ rows: [], rowCount: 0 } as never);
    const base = await openServer(f.handlers);
    const login = await fetch(`${base}/auth/login`, { redirect: "manual" });
    const bindingCookie = getCookies(login)[0]!.split(";")[0]!;
    const callback = await fetch(
      `${base}/auth/callback?state=${f.state}&code=synthetic-code`,
      { redirect: "manual", headers: { cookie: bindingCookie } }
    );
    expect(callback.status).toBe(401);
    expect(f.sessions.create).not.toHaveBeenCalled();
    expect(vi.mocked(f.database.query).mock.calls[0]?.[0]).toContain("INNER JOIN user_external_identity_lifecycle");
    expect(vi.mocked(f.database.query).mock.calls[0]?.[0]).toContain("lifecycle.status = 'active'");
  });

  it("denies login when the internal account is suspended or disabled", async () => {
    const f = setup();
    vi.mocked(f.database.query).mockResolvedValueOnce({ rows: [], rowCount: 0 } as never);
    const base = await openServer(f.handlers);
    const login = await fetch(`${base}/auth/login`, { redirect: "manual" });
    const bindingCookie = getCookies(login)[0]!.split(";")[0]!;
    const callback = await fetch(
      `${base}/auth/callback?state=${f.state}&code=synthetic-code`,
      { redirect: "manual", headers: { cookie: bindingCookie } }
    );
    expect(callback.status).toBe(401);
    expect(f.sessions.create).not.toHaveBeenCalled();
    const sql = vi.mocked(f.database.query).mock.calls[0]?.[0] as string;
    expect(sql).toContain("INNER JOIN user_account_security");
    expect(sql).toContain("account_security.status = 'active'");
    expect(sql).toContain("user_account_session_revocation_outbox");
  });

  it("returns only the internal user and CSRF token, never OAuth tokens", async () => {
    const f = setup();
    const base = await openServer(f.handlers);
    const response = await fetch(`${base}/api/session`, {
      headers: { cookie: "__Host-infinyx_session=" + createOpaqueSessionId() }
    });
    const body = await response.json() as Record<string, unknown>;
    expect(body).toMatchObject({ authenticated: true, userId, csrfToken: f.csrfToken });
    expect(JSON.stringify(body)).not.toContain("synthetic-access-token");
    expect(JSON.stringify(body)).not.toContain("synthetic-refresh-token");
    expect(f.sessions.touch).toHaveBeenCalledOnce();
  });

  it("requires same-origin CSRF proof for logout and revokes locally before upstream best effort", async () => {
    const f = setup();
    const base = await openServer(f.handlers);
    const sessionId = createOpaqueSessionId();
    const denied = await fetch(`${base}/auth/logout`, {
      method: "POST",
      headers: { cookie: `__Host-infinyx_session=${sessionId}` }
    });
    expect(denied.status).toBe(403);
    expect(f.sessions.revoke).not.toHaveBeenCalled();

    const allowed = await fetch(`${base}/auth/logout`, {
      method: "POST",
      headers: {
        cookie: `__Host-infinyx_session=${sessionId}`,
        origin: publicOrigin,
        "x-infinyx-csrf": f.csrfToken
      }
    });
    expect(allowed.status).toBe(204);
    expect(f.sessions.revoke).toHaveBeenCalledWith(sessionId);
    expect(f.oidcClient.tokenRevocation).toHaveBeenCalledWith({}, "synthetic-refresh-token");
    expect(getCookies(allowed).some(cookie => cookie.includes("Max-Age=0"))).toBe(true);
  });

  it("refreshes access tokens only through the server-side session store", async () => {
    const f = setup();
    const accessToken = await (await import("../../src/web/oidc-bff.js")).getSessionAccessToken(
      createOpaqueSessionId(),
      f.dependencies
    );
    expect(accessToken).toBe("refreshed-access-token");
    expect(f.oidcClient.refreshTokenGrant).toHaveBeenCalledWith(
      f.dependencies.client,
      "synthetic-refresh-token"
    );
  });

  it("accepts lowercase Bearer token type during refresh", async () => {
    const f = setup();
    vi.mocked(f.oidcClient.refreshTokenGrant).mockResolvedValueOnce({
      access_token: "refreshed-access-token",
      refresh_token: "rotated-refresh-token",
      token_type: "bearer",
      expires_in: 300
    } as never);
    const accessToken = await (await import("../../src/web/oidc-bff.js")).getSessionAccessToken(
      createOpaqueSessionId(),
      f.dependencies
    );
    expect(accessToken).toBe("refreshed-access-token");
  });

  it("fails closed when the provider identity has no internal-user mapping", async () => {
    const f = setup();
    vi.mocked(f.database.query).mockResolvedValueOnce({ rows: [], rowCount: 0 } as never);
    const base = await openServer(f.handlers);
    const login = await fetch(`${base}/auth/login`, { redirect: "manual" });
    const bindingCookie = getCookies(login)[0]!.split(";")[0]!;
    const callback = await fetch(
      `${base}/auth/callback?state=${f.state}&code=synthetic-code`,
      { redirect: "manual", headers: { cookie: bindingCookie } }
    );
    expect(callback.status).toBe(401);
    expect(f.sessions.create).not.toHaveBeenCalled();
  });
});
