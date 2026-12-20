import { describe, expect, it } from "vitest";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { Pool } from "pg";
import { createAuthenticatedApiApp } from "../../src/api/authenticated-app.js";
import { createRinovyxAuthenticatedApiRouter } from "../../src/api/rinovyx-authenticated-router.js";
import { createRinovyxStoreRouter } from "../../src/api/rinovyx-store-router.js";
import { createRinovyxCustomerRouter } from "../../src/api/rinovyx-customer-router.js";
import { createRinovyxFollowUpRouter } from "../../src/api/rinovyx-follow-up-router.js";
import { createRinovyxOrderRouter } from "../../src/api/rinovyx-order-router.js";
import { getAuthenticatedPrincipal } from "../../src/core/authenticated-principal.js";
import { getSessionAccessToken } from "../../src/web/oidc-bff.js";
import { PostgresOidcLoginTransactionStore } from "../../src/web/oidc-login-transactions.js";
import { PostgresWebSessionStore } from "../../src/web/session-store.js";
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
  otpSecret: process.env.INFINYX_KEYCLOAK_OTP_SECRET,
  mfaRequiredAcr: process.env.INFINYX_KEYCLOAK_MFA_REQUIRED_ACR,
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


function decodeBase32(value: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, accumulator = 0;
  const bytes: number[] = [];
  for (const character of value.toUpperCase().replace(/=+$/u, "")) {
    const digit = alphabet.indexOf(character);
    if (digit < 0) throw new Error("Invalid disposable TOTP secret.");
    accumulator = (accumulator << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      bytes.push((accumulator >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function currentTotp(secret: string, timestamp = Date.now()): string {
  const counter = BigInt(Math.floor(timestamp / 30_000));
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(counter);
  const digest = createHmac("sha1", decodeBase32(secret)).update(message).digest();
  const offset = digest[digest.length - 1]! & 15;
  const binary = ((digest[offset]! & 127) << 24) |
    ((digest[offset + 1]! & 255) << 16) |
    ((digest[offset + 2]! & 255) << 8) |
    (digest[offset + 3]! & 255);
  return String(binary % 1_000_000).padStart(6, "0");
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
      publicOrigin: environment.publicOrigin!,
      platformFinanceMfaPolicy: {
        requiredAcr: environment.mfaRequiredAcr!,
        requiredAmr: "otp",
        maxAgeSeconds: 300
      }
    };
    const pool = new Pool({ connectionString: environment.databaseUrl, ssl: false, max: 4 });
    const userId = randomUUID();
    let server: Server | undefined;
    const completeProviderLogin = async (url: URL, requireOtp = false, rejectFirstOtp = false) => {
      let page = await fetch(url, { redirect: "manual" });
      let cookies = setCookies(page);
      let otpSeen = false;
      let rejectedOtp = false;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        expect(page.status).toBe(200);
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
        const hasOtp = /name=["']otp["']/iu.test(html);
        if (hasOtp) {
          otpSeen = true;
          const validOtp = currentTotp(environment.otpSecret!);
          const invalidOtp = String((Number(validOtp) + 1) % 1_000_000).padStart(6, "0");
          data.set("otp", rejectFirstOtp && !rejectedOtp ? invalidOtp : validOtp);
        }
        const response = await fetch(action, {
          method: "POST", redirect: "manual",
          headers: { "content-type": "application/x-www-form-urlencoded", ...(cookies.length ? { cookie: cookies.join("; ") } : {}) },
          body: data.toString()
        });
        if (hasOtp && rejectFirstOtp && !rejectedOtp) {
          expect(response.status).toBe(200);
          const rejectedHtml = await response.clone().text();
          expect(rejectedHtml).toMatch(/name=["']otp["']/iu);
          rejectedOtp = true;
          page = response;
          cookies = [...new Set([...cookies, ...setCookies(response)])];
          continue;
        }
        if ([302, 303].includes(response.status)) {
          if (requireOtp) expect(otpSeen, "Keycloak must issue a real OTP challenge for LoA 2").toBe(true);
          return response;
        }
        page = response;
        cookies = [...new Set([...cookies, ...setCookies(response)])];
      }
      throw new Error("Keycloak login did not complete within the bounded form exchange.");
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
      const rinovyxTenantId = randomUUID();
      await pool.query(
        "INSERT INTO tenants (id, name, currency_code, currency_minor_unit_exponent) VALUES ($1, $2, 'USD', 2)",
        [rinovyxTenantId, "Keycloak E2E Store"]
      );
      await pool.query(
        "INSERT INTO tenant_memberships (tenant_id, user_id, internal_user_id, role) VALUES ($1, $2::text, $2::uuid, 'owner')",
        [rinovyxTenantId, userId]
      );

      const sessionEncryptionKey = randomBytes(32);
      const transactionEncryptionKey = randomBytes(32);
      const router = express.Router();
      router.use(createRinovyxStoreRouter(pool));
      router.use(createRinovyxCustomerRouter(pool));
      router.use(createRinovyxFollowUpRouter(pool));
      router.use(createRinovyxOrderRouter(pool));
      router.use(createRinovyxAuthenticatedApiRouter(pool));
        router.get("/protected-test", (request, response) => {
        const principal = getAuthenticatedPrincipal(request);
        response.status(principal ? 200 : 500).json(principal ? {
          userId: principal.userId, issuer: principal.issuer, subject: principal.subject,
          audience: principal.audience, trusted: true
        } : { trusted: false });
      });
      router.post("/protected-write-test", (_request, response) => response.status(204).end());
      const app = await createAuthenticatedApiApp({
        pool,
        oidc: configuration,
        sessionEncryptionKey,
        transactionEncryptionKey,
        rateLimitHashKey: randomBytes(32),
        apiAudience: "infinyx-api",
        router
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

      const stepUpStart = await fetch(\`\${base}/auth/login?step_up=platform-finance\`, {
        redirect: "manual",
        headers: { cookie: sessionCookie! }
      });
      expect(stepUpStart.status).toBe(302);
      const stepUpAuthorization = new URL(stepUpStart.headers.get("location")!);
      expect(stepUpAuthorization.searchParams.get("acr_values")).toBe(environment.mfaRequiredAcr);
      expect(stepUpAuthorization.searchParams.get("prompt")).toBe("login");
      expect(stepUpAuthorization.searchParams.get("max_age")).toBe("0");
      const stepUpTransactionCookie = setCookies(stepUpStart)
        .find(value => value.startsWith("__Host-infinyx_oidc_tx="));
      expect(stepUpTransactionCookie).toBeTruthy();
      const stepUpProviderResponse = await completeProviderLogin(stepUpAuthorization, true, true);
      expect([302, 303]).toContain(stepUpProviderResponse.status);
      const stepUpCallback = new URL(stepUpProviderResponse.headers.get("location")!);
      expect(stepUpCallback.origin + stepUpCallback.pathname).toBe(configuration.redirectUri);
      const stepUpCompleted = await fetch(\`\${base}/auth/callback\${stepUpCallback.search}\`, {
        redirect: "manual",
        headers: { cookie: [sessionCookie!, stepUpTransactionCookie!].join("; ") }
      });
      expect(stepUpCompleted.status).toBe(303);
      const upgradedSessionCookie = setCookies(stepUpCompleted)
        .find(value => value.startsWith("__Host-infinyx_session="));
      expect(upgradedSessionCookie).toBe(sessionCookie);
      const sessionIdForMfa = upgradedSessionCookie!.slice(upgradedSessionCookie!.indexOf("=") + 1);
      const mfaSessionRow = await pool.query<{ encrypted_token_bundle: Buffer }>(
        "SELECT encrypted_token_bundle FROM web_sessions WHERE session_id_hash = $1",
        [hashOpaqueSecret(sessionIdForMfa)]
      );
      expect(mfaSessionRow.rows).toHaveLength(1);
      const upgradedBundle = decryptSessionTokenBundle(mfaSessionRow.rows[0]!.encrypted_token_bundle, sessionEncryptionKey);
      expect(upgradedBundle.mfaAssurance).toMatchObject({
        acr: environment.mfaRequiredAcr,
        amr: expect.arrayContaining(["pwd", "otp"])
      });
      expect(upgradedBundle.mfaAssurance?.authTime).toBeGreaterThan(Math.floor(Date.now() / 1000) - 300);

      const anonymousProtected = await fetch(\`\${base}/api/protected-test\`);
      expect(anonymousProtected.status).toBe(401);
      const protectedResponse = await fetch(`${base}/api/protected-test`, { headers: { cookie: sessionCookie! } });
      expect(protectedResponse.status).toBe(200);
      expect(await protectedResponse.json()).toMatchObject({
        userId, issuer: configuration.issuer, subject, audience: ["infinyx-api"], trusted: true
      });
      const csrfRejected = await fetch(`${base}/api/protected-write-test`, {
        method: "POST",
        headers: { cookie: sessionCookie!, "content-type": "application/json" },
        body: JSON.stringify({ untrusted: true })
      });
      expect(csrfRejected.status).toBe(403);
      const csrfAccepted = await fetch(`${base}/api/protected-write-test`, {
        method: "POST",
        headers: { cookie: sessionCookie!, origin: configuration.publicOrigin, "x-infinyx-csrf": session.csrfToken! }
      });
      expect(csrfAccepted.status).toBe(204);
      const api = async (path: string, method = "GET", body?: unknown) => fetch(`${base}/api${path}`, {
        method,
        headers: {
          cookie: sessionCookie!,
          ...(method === "GET" ? {} : {
            origin: configuration.publicOrigin,
            "x-infinyx-csrf": session.csrfToken!,
            "content-type": "application/json"
          })
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      });

      const workspacesResponse = await api("/workspaces");
      expect(workspacesResponse.status).toBe(200);
      expect(workspacesResponse.headers.get("cache-control")).toBe("no-store");
      const workspaces = await workspacesResponse.json() as { workspaces: Array<{ tenantId: string; name: string; role: string }> };
      expect(workspaces.workspaces).toEqual([
        expect.objectContaining({ tenantId: rinovyxTenantId, name: "Keycloak E2E Store", role: "owner" })
      ]);

      const productResponse = await api(`/store/products?tenantId=${rinovyxTenantId}`, "POST", {
        name: "Keycloak E2E Product", sku: `KC-${randomUUID()}`, price: "19.95"
      });
      expect(productResponse.status).toBe(201);
      const product = await productResponse.json() as { productId: string };

      const customerResponse = await api(`/store/customers?tenantId=${rinovyxTenantId}`, "POST", {
        recordType: "customer", name: "Keycloak E2E Customer",
        email: "keycloak-private@example.test", phone: "+441112223334",
        source: "manual", notes: "KEYCLOAK_PRIVATE_CUSTOMER_NOTE"
      });
      expect(customerResponse.status).toBe(201);
      const customer = await customerResponse.json() as { customerId: string };

      const followUpResponse = await api(`/store/follow-ups?tenantId=${rinovyxTenantId}`, "POST", {
        customerId: customer.customerId,
        title: "Keycloak E2E follow-up",
        dueAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        notes: "KEYCLOAK_PRIVATE_FOLLOWUP_NOTE"
      });
      expect(followUpResponse.status).toBe(201);

      const orderResponse = await api(`/store/orders?tenantId=${rinovyxTenantId}`, "POST", {
        customerId: customer.customerId,
        notes: "KEYCLOAK_PRIVATE_ORDER_NOTE",
        items: [{ productId: product.productId, quantity: 2 }]
      });
      expect(orderResponse.status).toBe(201);
      const order = await orderResponse.json() as { orderId: string };
      const confirmResponse = await api(`/store/orders/${order.orderId}/confirm?tenantId=${rinovyxTenantId}`, "POST", {});
      expect(confirmResponse.status).toBe(200);

      const dashboardResponse = await api(`/workspaces/${rinovyxTenantId}/dashboard`);
      expect(dashboardResponse.status).toBe(200);
      expect(dashboardResponse.headers.get("cache-control")).toBe("no-store");
      const dashboard = await dashboardResponse.json() as {
        products: { activeProducts: number };
        customers: { activeCustomers: number };
        followUps: { open: number; upcoming: Array<{ title: string; customerName: string }> };
        orders: { confirmed: number; recordedTotals: Array<{ currencyCode: string; total: string; orderCount: number }> };
        recentOrders: Array<{ orderId: string; status: string; total: string }>;
      };
      expect(dashboard.products.activeProducts).toBe(1);
      expect(dashboard.customers.activeCustomers).toBe(1);
      expect(dashboard.followUps.open).toBe(1);
      expect(dashboard.followUps.upcoming).toEqual([
        expect.objectContaining({ title: "Keycloak E2E follow-up", customerName: "Keycloak E2E Customer" })
      ]);
      expect(dashboard.orders.confirmed).toBe(1);
      expect(dashboard.orders.recordedTotals).toEqual([
        { currencyCode: "USD", orderCount: 1, total: "39.90" }
      ]);
      expect(dashboard.recentOrders).toEqual([
        expect.objectContaining({ orderId: order.orderId, status: "confirmed", total: "39.90" })
      ]);
      const dashboardJson = JSON.stringify(dashboard);
      expect(dashboardJson).not.toContain("keycloak-private@example.test");
      expect(dashboardJson).not.toContain("+441112223334");
      expect(dashboardJson).not.toContain("KEYCLOAK_PRIVATE_CUSTOMER_NOTE");
      expect(dashboardJson).not.toContain("KEYCLOAK_PRIVATE_FOLLOWUP_NOTE");
      expect(dashboardJson).not.toContain("KEYCLOAK_PRIVATE_ORDER_NOTE");

      const foreignWorkspace = await api(`/workspaces/${randomUUID()}/dashboard`);
      expect(foreignWorkspace.status).toBe(404);
      expect(await foreignWorkspace.json()).toEqual({ error: "tenant_not_found" });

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
      const protectedAfterLogout = await fetch(`${base}/api/protected-test`, { headers: { cookie: sessionCookie! } });
      expect(protectedAfterLogout.status).toBe(401);
      const workspaceAfterLogout = await fetch(`${base}/api/workspaces`, { headers: { cookie: sessionCookie! } });
      expect(workspaceAfterLogout.status).toBe(401);
      const revoked = await pool.query("SELECT revoked_at FROM web_sessions WHERE user_id = $1::uuid", [userId]);
      expect(revoked.rows[0]?.revoked_at).not.toBeNull();
    } finally {
      if (server?.listening) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
      await pool.end();
    }
  }, 120_000);

});
