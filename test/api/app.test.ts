import { afterEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app, configureApiAuthentication } from "../../src/api/app.js";
import { KeycloakAccessTokenVerifier } from "../../src/api/keycloak-auth.js";

afterEach(() => configureApiAuthentication());

describe("HTTP foundation", () => {
  it("returns a minimal liveness response", async () => {
    const response = await request(app).get("/health");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
    expect(response.headers["x-powered-by"]).toBeUndefined();
  });

  it("returns a JSON 404 for unknown routes", async () => {
    const response = await request(app).get("/not-a-route");
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "Not found" });
  });

  it("fails closed when OIDC is not configured", async () => {
    const response = await request(app).get("/api/me");
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "Authentication is not configured" });
  });

  it("rejects a missing bearer token when OIDC is configured", async () => {
    const verifier = new KeycloakAccessTokenVerifier(
      "https://identity.example.test/realms/infinyx",
      "infinyx-api",
      (async () => { throw new Error("Network must not be used without a token."); }) as typeof fetch
    );
    configureApiAuthentication(verifier);
    const response = await request(app).get("/api/me");
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "Unauthorized" });
  });
});
