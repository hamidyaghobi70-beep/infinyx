import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createRinovyxWorkspaceRouter } from "../../src/api/rinovyx-workspace-router.js";
import { createTestPrincipal } from "../security/test-principal.js";

const unusedPool = {
  connect: async () => { throw new Error("Database must not be accessed."); },
  query: async () => { throw new Error("Database must not be accessed."); }
};

describe("RINOVYX workspace discovery API", () => {
  it("requires a trusted authenticated principal and disables caching", async () => {
    const app = express();
    app.use("/api", createRinovyxWorkspaceRouter(unusedPool as never));
    const response = await request(app).get("/api/workspaces");
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers.pragma).toBe("no-cache");
  });

  it("does not acquire a connection when the route has no principal", async () => {
    let connects = 0;
    const pool = {
      connect: async () => { connects += 1; throw new Error("unexpected"); },
      query: async () => { throw new Error("unexpected"); }
    };
    const app = express();
    app.use("/api", createRinovyxWorkspaceRouter(pool as never));
    const response = await request(app).get("/api/workspaces");
    expect(response.status).toBe(401);
    expect(connects).toBe(0);
  });

  it("requires the caller's session-auth boundary rather than trusting request fields", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.rinovyx.test", audience: "rinovyx-api",
      subject: "workspace-http-test", userId: "10000000-0000-4000-8000-000000000001"
    });
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use("/api", createRinovyxWorkspaceRouter(unusedPool as never));
    const response = await request(app).get("/api/workspaces?userId=10000000-0000-4000-8000-000000000099");
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "workspace_service_unavailable" });
    expect(response.headers["cache-control"]).toBe("no-store");
  });
});
