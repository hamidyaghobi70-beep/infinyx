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

  it("returns workspace capabilities from the server-side role policy", async () => {
    const principal = await createTestPrincipal({
      issuer: "https://issuer.rinovyx.test", audience: "rinovyx-api",
      subject: "workspace-capabilities-test", userId: "10000000-0000-4000-8000-000000000001"
    });
    const rows = [
      { tenant_id: "store-owner", membership_id: "00000000-0000-4000-8000-000000000001", role: "owner", generation: 1, version: "1", name: "Owner store" },
      { tenant_id: "store-manager", membership_id: "00000000-0000-4000-8000-000000000002", role: "manager", generation: 1, version: "1", name: "Manager store" },
      { tenant_id: "store-viewer", membership_id: "00000000-0000-4000-8000-000000000003", role: "viewer", generation: 1, version: "1", name: "Viewer store" }
    ];
    const client = {
      async query(sql: string) {
        return { rows: sql.startsWith("SELECT membership.tenant_id") ? rows : [], rowCount: rows.length };
      },
      release() {}
    };
    const pool = { connect: async () => client, query: async () => ({ rows: [], rowCount: 0 }) };
    const app = express();
    app.use((_request, response, next) => {
      response.locals.authenticatedPrincipal = principal;
      next();
    });
    app.use("/api", createRinovyxWorkspaceRouter(pool as never));
    const response = await request(app).get("/api/workspaces");
    expect(response.status).toBe(200);
    for (const workspace of response.body.workspaces) {
      expect(workspace).not.toHaveProperty("membershipId");
      expect(workspace).not.toHaveProperty("generation");
      expect(workspace).not.toHaveProperty("version");
    }
    expect(response.body.workspaces.map((workspace: { capabilities: Record<string, boolean> }) => ({
      canManageStoreSettings: workspace.capabilities.canManageStoreSettings,
      canReadMembers: workspace.capabilities.canReadMembers,
      canManageMembers: workspace.capabilities.canManageMembers,
      canCancelOrders: workspace.capabilities.canCancelOrders,
      canManageFollowUps: workspace.capabilities.canManageFollowUps,
      canReadBuyerContact: workspace.capabilities.canReadBuyerContact
    }))).toEqual([
      { canManageStoreSettings: true, canReadMembers: true, canManageMembers: true, canCancelOrders: true, canManageFollowUps: true, canReadBuyerContact: true },
      { canManageStoreSettings: false, canReadMembers: true, canManageMembers: false, canCancelOrders: true, canManageFollowUps: false, canReadBuyerContact: true },
      { canManageStoreSettings: false, canReadMembers: true, canManageMembers: false, canCancelOrders: false, canManageFollowUps: false, canReadBuyerContact: false }
    ]);
  });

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
