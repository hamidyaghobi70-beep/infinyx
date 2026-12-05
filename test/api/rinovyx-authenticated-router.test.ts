import { describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { createRinovyxAuthenticatedApiRouter } from "../../src/api/rinovyx-authenticated-router.js";

describe("RINOVYX authenticated API router", () => {
  it("composes workspace discovery and dashboard reads under the protected /api mount", () => {
    const pool = { connect() {}, query() {} } as unknown as Pool;
    const router = createRinovyxAuthenticatedApiRouter(pool);
    const mounted = router.stack.flatMap(layer => layer.handle.stack ?? []);
    const routes = mounted
      .filter(layer => layer.route)
      .map(layer => ({
        path: layer.route.path,
        methods: Object.keys(layer.route.methods)
      }));
    expect(routes).toEqual([
      { path: "/workspaces", methods: ["get"] },
      { path: "/workspaces/:tenantId/dashboard", methods: ["get"] },
      { path: "/store/dashboard", methods: ["get"] }
    ]);
  });

  it("rejects a missing pool before composing route handlers", () => {
    expect(() => createRinovyxAuthenticatedApiRouter(null as never))
      .toThrow("A PostgreSQL pool is required.");
  });
});
