import { createServer } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import {
  app,
  configureApiAuthentication,
  configureApiHostIdentityResolver
} from "../../src/api/app.js";
import { KeycloakAccessTokenVerifier } from "../../src/api/keycloak-auth.js";
import type { HostPrincipal } from "../../src/api/host-identity.js";
import type { AuthenticatedPrincipal } from "../../src/api/keycloak-auth.js";

afterEach(() => {
  configureApiAuthentication();
  configureApiHostIdentityResolver();
});

function configuredVerifier(scopes: readonly string[] = ["identity:read"]) {
  const verifier = new KeycloakAccessTokenVerifier(
    "https://identity.example.test/realms/infinyx",
    "infinyx-api",
    (async () => { throw new Error("Network must not be used by this test."); }) as typeof fetch
  );
  vi.spyOn(verifier, "verify").mockResolvedValue(Object.freeze({
    issuer: "https://identity.example.test/realms/infinyx",
    subject: "subject-123",
    scopes: Object.freeze([...scopes])
  }));
  configureApiAuthentication(verifier);
  return verifier;
}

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

  it("allows /api/me only with profile:read", async () => {
    configuredVerifier(["profile:read"]);
    const response = await request(app).get("/api/me").set("Authorization", "Bearer test");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      issuer: "https://identity.example.test/realms/infinyx",
      subject: "subject-123",
      scopes: ["profile:read"]
    });
  });

  it.each([{ scopes: [] }, { scopes: ["openid"] }, { scopes: ["identity:read"] }])(
    "denies /api/me without the exact profile:read scope (%j)",
    async ({ scopes }) => {
      configuredVerifier(scopes);
      const response = await request(app).get("/api/me").set("Authorization", "Bearer test");
      expect(response.status).toBe(403);
      expect(response.body).toEqual({ error: "Forbidden" });
    }
  );

  it("returns 401 for an invalid or expired token before evaluating scopes", async () => {
    const verifier = configuredVerifier([]);
    vi.spyOn(verifier, "verify").mockRejectedValue(new Error("Token expired"));
    const response = await request(app).get("/api/me").set("Authorization", "Bearer expired");
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "Unauthorized" });
  });

  it.each([{ scopes: [] }, { scopes: ["profile:read"] }])(
    "denies /api/identity without the exact identity:read scope (%j) and skips host resolution",
    async ({ scopes }) => {
      configuredVerifier(scopes);
      const resolver = vi.fn(async () => ({
        principalId: "principal-internal-123",
        issuer: "https://identity.example.test/realms/infinyx",
        subject: "subject-123"
      }));
      configureApiHostIdentityResolver(resolver);
      const response = await request(app).get("/api/identity").set("Authorization", "Bearer test");
      expect(response.status).toBe(403);
      expect(response.body).toEqual({ error: "Forbidden" });
      expect(resolver).not.toHaveBeenCalled();
    }
  );

  it("returns 401 for invalid /api/identity tokens before host resolver configuration", async () => {
    const verifier = configuredVerifier([]);
    vi.spyOn(verifier, "verify").mockRejectedValue(new Error("Token expired"));
    const response = await request(app).get("/api/identity").set("Authorization", "Bearer expired");
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "Unauthorized" });
  });

  it("keeps the internal identity endpoint unavailable until host mapping is configured", async () => {
    configuredVerifier();
    const response = await request(app).get("/api/identity").set("Authorization", "Bearer test");
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "Host identity resolution is not configured" });
  });

  it("denies a verified external identity that has no internal principal mapping", async () => {
    configuredVerifier();
    configureApiHostIdentityResolver(async () => undefined);
    const response = await request(app).get("/api/identity").set("Authorization", "Bearer test");
    expect(response.status).toBe(403);
    expect(response.body).toEqual({ error: "Forbidden" });
  });

  it("confirms internal mapping without exposing the internal principal identifier", async () => {
    configuredVerifier();
    const principal: HostPrincipal = Object.freeze({
      principalId: "principal-internal-123",
      issuer: "https://identity.example.test/realms/infinyx",
      subject: "subject-123"
    });
    configureApiHostIdentityResolver(async () => principal);
    const response = await request(app).get("/api/identity").set("Authorization", "Bearer test");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ authenticated: true, scopes: ["identity:read"] });
    expect(JSON.stringify(response.body)).not.toContain("principal-internal-123");
  });

  it("provides an AbortSignal to the host resolver for each authorized request", async () => {
    configuredVerifier();
    const resolver = vi.fn(async (_principal: AuthenticatedPrincipal, signal?: AbortSignal) => {
      expect(signal).toBeInstanceOf(AbortSignal);
      expect(signal?.aborted).toBe(false);
      return {
        principalId: "principal-internal-123",
        issuer: "https://identity.example.test/realms/infinyx",
        subject: "subject-123"
      };
    });
    configureApiHostIdentityResolver(resolver);
    const response = await request(app).get("/api/identity").set("Authorization", "Bearer test");
    expect(response.status).toBe(200);
    expect(resolver).toHaveBeenCalledTimes(1);
  });

  it("aborts the resolver signal when a real HTTP client disconnects", async () => {
    configuredVerifier();

    let resolverStarted!: () => void;
    const started = new Promise<void>((resolve) => { resolverStarted = resolve; });
    let signalAborted!: Promise<void>;
    let resolverSignal: AbortSignal | undefined;
    let releaseResolver!: (principal: HostPrincipal) => void;

    configureApiHostIdentityResolver(async (_principal, signal) => {
      if (!signal) throw new Error("Expected caller AbortSignal");
      resolverSignal = signal;
      signalAborted = new Promise<void>((resolve) => {
        if (signal.aborted) {
          resolve();
          return;
        }
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
      resolverStarted();
      return new Promise<HostPrincipal>((resolve) => { releaseResolver = resolve; });
    });

    const server = createServer(app);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });

    const address = server.address();
    if (!address || typeof address === "string") {
      server.close();
      throw new Error("Expected an ephemeral TCP server address");
    }

    try {
      const controller = new AbortController();
      const pendingResponse = fetch(`http://127.0.0.1:${address.port}/api/identity`, {
        headers: { Authorization: "Bearer test" },
        signal: controller.signal
      }).catch((error: unknown) => error);

      await started;
      controller.abort();
      const clientError = await pendingResponse;
      expect(clientError).toHaveProperty("name", "AbortError");

      await signalAborted;
      expect(resolverSignal?.aborted).toBe(true);
    } finally {
      releaseResolver?.({
        principalId: "principal-internal-123",
        issuer: "https://identity.example.test/realms/infinyx",
        subject: "subject-123"
      });
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    }
  });

  it("rejects a host mapping that does not match the verified issuer and subject", async () => {
    configuredVerifier();
    configureApiHostIdentityResolver(async () => ({
      principalId: "principal-internal-123",
      issuer: "https://attacker.example.test/realm",
      subject: "subject-123"
    }));
    const response = await request(app).get("/api/identity").set("Authorization", "Bearer test");
    expect(response.status).toBe(403);
    expect(response.body).toEqual({ error: "Forbidden" });
  });

  it("rejects malformed internal principal identifiers from a host resolver", async () => {
    configuredVerifier();
    configureApiHostIdentityResolver(async () => ({
      principalId: "principal" + String.fromCharCode(0) + "forged",
      issuer: "https://identity.example.test/realms/infinyx",
      subject: "subject-123"
    }));
    const response = await request(app).get("/api/identity").set("Authorization", "Bearer test");
    expect(response.status).toBe(403);
    expect(response.body).toEqual({ error: "Forbidden" });
  });

  it("rejects whitespace-padded internal principal identifiers", async () => {
    configuredVerifier();
    configureApiHostIdentityResolver(async () => ({
      principalId: " principal-internal-123 ",
      issuer: "https://identity.example.test/realms/infinyx",
      subject: "subject-123"
    }));
    const response = await request(app).get("/api/identity").set("Authorization", "Bearer test");
    expect(response.status).toBe(403);
    expect(response.body).toEqual({ error: "Forbidden" });
  });

  it("returns 503 for host identity directory failures without external-subject fallback", async () => {
    configuredVerifier();
    configureApiHostIdentityResolver(async () => { throw new Error("directory unavailable"); });
    const response = await request(app).get("/api/identity").set("Authorization", "Bearer test");
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "Host identity resolution is unavailable" });
  });
});
