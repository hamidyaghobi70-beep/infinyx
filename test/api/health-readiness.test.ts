import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApiApp } from "../../src/api/app.js";

describe("operational health probes", () => {
  it("keeps liveness independent from readiness and fails readiness closed when unconfigured", async () => {
    const app = createApiApp();
    const [legacy, live, ready] = await Promise.all([
      request(app).get("/health"),
      request(app).get("/health/live"),
      request(app).get("/health/ready")
    ]);

    expect(legacy.status).toBe(200);
    expect(legacy.body).toEqual({ status: "ok" });
    expect(live.status).toBe(200);
    expect(live.body).toEqual({ status: "ok" });
    expect(ready.status).toBe(503);
    expect(ready.body).toEqual({ status: "not_ready", reason: "not_configured" });
  });

  it("gives health probes an independent bounded request budget", async () => {
    const app = createApiApp({ readinessCheck: async () => undefined });
    for (let attempt = 0; attempt < 300; attempt += 1) {
      const response = await request(app).get(attempt % 2 === 0 ? "/health/live" : "/health/ready");
      expect(response.status).toBe(200);
    }
    const overBudget = await request(app).get("/health/live");
    expect(overBudget.status).toBe(429);
  });

  it("reports ready only after the injected dependency probe resolves", async () => {
    const readinessCheck = vi.fn(async () => undefined);
    const response = await request(createApiApp({ readinessCheck })).get("/health/ready");

    expect(readinessCheck).toHaveBeenCalledOnce();
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ready" });
  });

  it("returns a generic not-ready response when a dependency probe fails", async () => {
    const readinessCheck = vi.fn(async () => {
      throw new Error("database password and host must never be exposed");
    });
    const response = await request(createApiApp({ readinessCheck })).get("/health/ready");

    expect(readinessCheck).toHaveBeenCalledOnce();
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ status: "not_ready" });
    expect(JSON.stringify(response.body)).not.toContain("password");
  });
  it("keeps liveness and readiness probes reachable in demo-only mode", async () => {
    const app = createApiApp({ demoOnly: true });
    const [live, ready] = await Promise.all([
      request(app).get("/health/live"),
      request(app).get("/health/ready")
    ]);

    expect(live.status).toBe(200);
    expect(ready.status).toBe(503);
    expect(ready.body).toEqual({ status: "not_ready", reason: "not_configured" });
  });
});
