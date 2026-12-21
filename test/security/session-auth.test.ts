import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { getAuthenticatedPrincipal } from "../../src/core/authenticated-principal.js";
import { markVerifiedWebSession } from "../../src/core/verified-web-session.js";
import { createWebSessionAuthMiddleware, createWebSessionPageAuthMiddleware } from "../../src/web/session-auth.js";
import { createSessionCookie } from "../../src/web/session-cookie.js";
import { createCsrfToken, createOpaqueSessionId, hashCsrfToken } from "../../src/web/session-crypto.js";
import type { StoredWebSession, PostgresWebSessionStore } from "../../src/web/session-store.js";

const userId = "10000000-0000-4000-8000-000000000001";
const issuer = "https://identity.infinyx.test";
const audience = "infinyx-api";
const origin = "https://app.infinyx.test";
const now = new Date("2026-12-05T00:00:00.000Z");

function makeSession() {
  const csrfToken = createCsrfToken();
  const session = markVerifiedWebSession({
    userId,
    issuer,
    subject: "provider-subject-1",
    csrfTokenHash: hashCsrfToken(csrfToken),
    csrfToken,
    tokenBundle: {
      accessToken: "test-access-token",
      accessTokenExpiresAt: now.getTime() + 300_000,
      csrfToken
    },
    idleExpiresAt: new Date(now.getTime() + 1_800_000),
    absoluteExpiresAt: new Date(now.getTime() + 28_800_000)
  } as StoredWebSession);
  return { session, csrfToken };
}

function makeApp(sessions: PostgresWebSessionStore) {
  const app = express();
  app.use(createWebSessionAuthMiddleware({
    sessions, audience, expectedOrigin: origin, now: () => now
  }));
  app.get("/protected", (req, res) => {
    const principal = getAuthenticatedPrincipal(req);
    res.status(principal ? 200 : 500).json(principal ? {
      userId: principal.userId,
      issuer: principal.issuer,
      audience: principal.audience
    } : { authenticated: false });
  });
  app.post("/protected", (_req, res) => res.status(204).end());
  return app;
}

describe("PostgreSQL web-session authentication middleware", () => {
  it("fails closed for missing and ambiguous session cookies", async () => {
    const { session } = makeSession();
    const sessions = {
      findActive: vi.fn(async () => session),
      touch: vi.fn(async () => true)
    } as unknown as PostgresWebSessionStore;
    const app = makeApp(sessions);
    const cookie = createSessionCookie(createOpaqueSessionId(), { secure: true }).split(";")[0]!;

    await request(app).get("/protected").expect(401);
    await request(app).get("/protected").set("Cookie", `${cookie}; ${cookie}`).expect(401);
    expect(sessions.findActive).not.toHaveBeenCalled();
  });

  it("requires CSRF origin and token for writes, then exposes only a trusted principal", async () => {
    const { session, csrfToken } = makeSession();
    const sessions = {
      findActive: vi.fn(async () => session),
      touch: vi.fn(async () => true)
    } as unknown as PostgresWebSessionStore;
    const app = makeApp(sessions);
    const cookie = createSessionCookie(createOpaqueSessionId(), { secure: true }).split(";")[0]!;

    await request(app).post("/protected").set("Cookie", cookie).expect(403);
    expect(sessions.touch).not.toHaveBeenCalled();

    const response = await request(app).get("/protected").set("Cookie", cookie).expect(200);
    expect(response.body).toEqual({ userId, issuer, audience: [audience] });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(sessions.touch).toHaveBeenCalledOnce();

    await request(app).post("/protected")
      .set("Cookie", cookie)
      .set("Origin", origin)
      .set("x-infinyx-csrf", csrfToken)
      .expect(204);
    expect(sessions.touch).toHaveBeenCalledTimes(2);
  });

  it("treats malformed persisted identity claims as unauthenticated", async () => {
    const { session } = makeSession();
    const malformed = markVerifiedWebSession({
      ...session,
      issuer: issuer + " "
    } as StoredWebSession);
    const sessions = {
      findActive: vi.fn(async () => malformed),
      touch: vi.fn(async () => true)
    } as unknown as PostgresWebSessionStore;
    const app = makeApp(sessions);
    const cookie = createSessionCookie(createOpaqueSessionId(), { secure: true }).split(";")[0]!;

    await request(app).get("/protected").set("Cookie", cookie).expect(401);
  });

  it("returns a generic unavailable response when the session store fails", async () => {
    const sessions = {
      findActive: vi.fn(async () => { throw new Error("private database detail"); }),
      touch: vi.fn(async () => true)
    } as unknown as PostgresWebSessionStore;
    const app = makeApp(sessions);
    const cookie = createSessionCookie(createOpaqueSessionId(), { secure: true }).split(";")[0]!;

    const response = await request(app).get("/protected").set("Cookie", cookie).expect(503);
    expect(response.body).toEqual({ error: "authentication_unavailable" });
    expect(JSON.stringify(response.body)).not.toContain("private database detail");
  });

  it("rejects a session whose idle and absolute expiry have elapsed", async () => {
    const { session } = makeSession();
    const expired = markVerifiedWebSession({
      ...session,
      idleExpiresAt: new Date(now.getTime() - 1),
      absoluteExpiresAt: new Date(now.getTime() + 60_000)
    } as StoredWebSession);
    const sessions = {
      findActive: vi.fn(async () => expired),
      touch: vi.fn(async () => true)
    } as unknown as PostgresWebSessionStore;
    const app = makeApp(sessions);
    const cookie = createSessionCookie(createOpaqueSessionId(), { secure: true }).split(";")[0]!;

    await request(app).get("/protected").set("Cookie", cookie).expect(401);
  });
});


describe("OIDC seller workspace page authentication", () => {
  function makePageApp(sessions: PostgresWebSessionStore) {
    const app = express();
    app.use(createWebSessionPageAuthMiddleware({ sessions, now: () => now }));
    app.get("/demo", (_req, res) => res.status(200).send("seller workspace"));
    return app;
  }

  it("redirects unauthenticated page requests to the OIDC BFF login", async () => {
    const sessions = {
      findActive: vi.fn(async () => null)
    } as unknown as PostgresWebSessionStore;
    const app = makePageApp(sessions);

    const response = await request(app).get("/demo").expect(302);
    expect(response.headers.location).toBe("/auth/login");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(sessions.findActive).not.toHaveBeenCalled();
  });

  it("serves the workspace only for a currently active revocable OIDC session", async () => {
    const { session } = makeSession();
    const sessions = {
      findActive: vi.fn(async () => session)
    } as unknown as PostgresWebSessionStore;
    const app = makePageApp(sessions);
    const cookie = createSessionCookie(createOpaqueSessionId(), { secure: true }).split(";")[0]!;

    const response = await request(app).get("/demo").set("Cookie", cookie).expect(200);
    expect(response.text).toBe("seller workspace");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(sessions.findActive).toHaveBeenCalledOnce();
  });

  it("redirects expired sessions and fails closed when the session store is unavailable", async () => {
    const { session } = makeSession();
    const expired = markVerifiedWebSession({
      ...session,
      idleExpiresAt: new Date(now.getTime() - 1)
    } as StoredWebSession);
    const expiredStore = {
      findActive: vi.fn(async () => expired)
    } as unknown as PostgresWebSessionStore;
    const cookie = createSessionCookie(createOpaqueSessionId(), { secure: true }).split(";")[0]!;

    await request(makePageApp(expiredStore)).get("/demo").set("Cookie", cookie)
      .expect(302).expect("Location", "/auth/login");

    const unavailableStore = {
      findActive: vi.fn(async () => { throw new Error("private database detail"); })
    } as unknown as PostgresWebSessionStore;
    const unavailable = await request(makePageApp(unavailableStore)).get("/demo")
      .set("Cookie", cookie).expect(503);
    expect(unavailable.text).toBe("Authentication temporarily unavailable.");
    expect(unavailable.text).not.toContain("private database detail");
  });
});
