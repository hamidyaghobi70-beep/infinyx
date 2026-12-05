import { describe, expect, it } from "vitest";
import * as oidc from "openid-client";
import { discoverOidcClient, type OidcBffConfiguration } from "../../src/web/oidc-bff.js";

const environment = {
  issuer: process.env.INFINYX_KEYCLOAK_ISSUER,
  clientId: process.env.INFINYX_KEYCLOAK_CLIENT_ID,
  clientSecret: process.env.INFINYX_KEYCLOAK_CLIENT_SECRET,
  redirectUri: process.env.INFINYX_KEYCLOAK_REDIRECT_URI,
  publicOrigin: process.env.INFINYX_KEYCLOAK_PUBLIC_ORIGIN,
  username: process.env.INFINYX_KEYCLOAK_USERNAME,
  password: process.env.INFINYX_KEYCLOAK_PASSWORD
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
});
