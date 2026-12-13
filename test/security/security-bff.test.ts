import { afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { createSecurityBffMiddleware, createSecurityBffServer } from "../../src/web/security-bff.js";
import { OidcBffConfigurationError } from "../../src/web/oidc-bff.js";
import type { Pool } from "pg";
import type { Server } from "node:http";

const mocks = vi.hoisted(() => ({
  discover: vi.fn(),
  createHandlers: vi.fn()
}));

vi.mock("../../src/web/oidc-bff.js", async () => {
  const actual = await vi.importActual<typeof import("../../src/web/oidc-bff.js")>("../../src/web/oidc-bff.js");
  return {
    ...actual,
    discoverOidcClient: mocks.discover,
    createOidcBffHandlers: mocks.createHandlers
  };
});

const servers: Server[] = [];
const configuration = {
  issuer: "https://issuer.example.test",
  clientId: "client",
  clientSecret: "secret",
  redirectUri: "https://app.example.test/auth/callback",
  publicOrigin: "https://app.example.test"
};

async function startServer() {
  const handlers = {
    startLogin: vi.fn((_request: unknown, response: { statusCode: number; end: () => void }) => {
      response.statusCode = 204;
      response.end();
    }),
    handleCallback: vi.fn(),
    getSession: vi.fn((_request: unknown, response: { statusCode: number; setHeader: (name: string, value: string) => void; end: (body?: string) => void }) => {
      response.statusCode = 200;
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ authenticated: false }));
    }),
    logout: vi.fn((_request: unknown, response: { statusCode: number; end: () => void }) => {
      response.statusCode = 204;
      response.end();
    })
  };
  mocks.discover.mockResolvedValue({});
  mocks.createHandlers.mockReturnValue(handlers);
  const server = await createSecurityBffServer({
    pool: {} as Pool,
    configuration,
    sessionEncryptionKey: Buffer.alloc(32, 1),
    transactionEncryptionKey: Buffer.alloc(32, 2)
  });
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test server address");
  return { url: `http://127.0.0.1:${address.port}`, handlers };
}

afterEach(async () => {
  mocks.discover.mockReset();
  mocks.createHandlers.mockReset();
  await Promise.all(servers.splice(0).map(server =>
    new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  ));
});

describe("createSecurityBffServer", () => {
  it("rejects invalid provider configuration before creating a server or touching the database", async () => {
    const connect = vi.fn();
    const pool = { connect } as unknown as Pool;
    await expect(createSecurityBffServer({
      pool,
      configuration: {
        issuer: "http://issuer.invalid",
        clientId: "client",
        clientSecret: "secret",
        redirectUri: "http://localhost/auth/callback",
        publicOrigin: "http://localhost"
      },
      sessionEncryptionKey: Buffer.alloc(32, 1),
      transactionEncryptionKey: Buffer.alloc(32, 2)
    })).rejects.toBeInstanceOf(OidcBffConfigurationError);
    expect(connect).not.toHaveBeenCalled();
  });


  it("mounts into the host Express app without opening a second listener", async () => {
    const handlers = {
      startLogin: vi.fn((_request: unknown, response: { statusCode: number; end: () => void }) => {
        response.statusCode = 204;
        response.end();
      }),
      handleCallback: vi.fn(),
      getSession: vi.fn((_request: unknown, response: { statusCode: number; setHeader: (name: string, value: string) => void; end: (body?: string) => void }) => {
        response.statusCode = 200;
        response.setHeader("Content-Type", "application/json");
        response.end(JSON.stringify({ authenticated: false }));
      }),
      logout: vi.fn()
    };
    mocks.discover.mockResolvedValue({});
    mocks.createHandlers.mockReturnValue(handlers);
    const app = express();
    const middleware = await createSecurityBffMiddleware({
      pool: {} as Pool,
      configuration,
      sessionEncryptionKey: Buffer.alloc(32, 1),
      transactionEncryptionKey: Buffer.alloc(32, 2)
    });
    app.use(middleware);
    app.use((_request, response) => response.status(418).json({ fallback: true }));

    const session = await request(app).get("/auth/session");
    expect(session.status).toBe(200);
    expect(session.body).toEqual({ authenticated: false });
    expect(session.headers["cache-control"]).toBe("no-store");
    expect(session.headers["x-frame-options"]).toBe("DENY");
    expect(handlers.getSession).toHaveBeenCalledOnce();

    const rejectedBody = await request(app).post("/auth/logout").send("unexpected");
    expect(rejectedBody.status).toBe(400);
    expect(handlers.logout).not.toHaveBeenCalled();

    const unrelated = await request(app).get("/unrelated");
    expect(unrelated.status).toBe(418);
    expect(unrelated.body).toEqual({ fallback: true });
  });

  it("destroys a partially written response when a BFF handler fails", async () => {
    const handlers = {
      startLogin: vi.fn(),
      handleCallback: vi.fn(),
      getSession: vi.fn((_request: unknown, response: import("node:http").ServerResponse) => {
        response.writeHead(200, { "content-type": "text/plain" });
        response.write("partial");
        throw new Error("late handler failure");
      }),
      logout: vi.fn()
    };
    mocks.discover.mockResolvedValue({});
    mocks.createHandlers.mockReturnValue(handlers);
    const app = express();
    app.use(await createSecurityBffMiddleware({
      pool: {} as Pool,
      configuration,
      sessionEncryptionKey: Buffer.alloc(32, 1),
      transactionEncryptionKey: Buffer.alloc(32, 2)
    }));
    const server = app.listen(0, "127.0.0.1");
    servers.push(server);
    await new Promise<void>(resolve => server.once("listening", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No test server address");
    const response = await fetch(`http://127.0.0.1:${address.port}/auth/session`);
    expect(response.status).toBe(200);
    await expect(response.text()).rejects.toThrow();
  });

  it("destroys a partially written response from the standalone BFF server", async () => {
    const handlers = {
      startLogin: vi.fn(),
      handleCallback: vi.fn(),
      getSession: vi.fn((_request: unknown, response: import("node:http").ServerResponse) => {
        response.writeHead(200, { "content-type": "text/plain" });
        response.write("partial");
        throw new Error("late handler failure");
      }),
      logout: vi.fn()
    };
    mocks.discover.mockResolvedValue({});
    mocks.createHandlers.mockReturnValue(handlers);
    const server = await createSecurityBffServer({
      pool: {} as Pool,
      configuration,
      sessionEncryptionKey: Buffer.alloc(32, 1),
      transactionEncryptionKey: Buffer.alloc(32, 2)
    });
    servers.push(server);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No test server address");
    const response = await fetch(`http://127.0.0.1:${address.port}/auth/session`);
    expect(response.status).toBe(200);
    await expect(response.text()).rejects.toThrow();
  });

  it("applies no-store security headers to the assembled OIDC server", async () => {
    const { url } = await startServer();
    const response = await fetch(`${url}/auth/session`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("content-security-policy")).toContain("default-src 'none'");
  });

  it("rejects logout request bodies before invoking the session handler", async () => {
    const { url, handlers } = await startServer();
    const response = await fetch(`${url}/auth/logout`, {
      method: "POST",
      body: "unexpected",
      headers: { "content-type": "text/plain" }
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "bad_request" });
    expect(handlers.logout).not.toHaveBeenCalled();
  });
});
