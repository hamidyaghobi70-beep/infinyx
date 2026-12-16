import { describe, expect, it, vi } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import { createRinovyxBusinessReadinessModules } from "../../src/core/rinovyx-business-readiness-modules.js";
import type { Pool } from "pg";

function createPool(query = vi.fn().mockResolvedValue({ rows: [{ present: true }] })) {
  return { query } as unknown as Pool;
}

describe("RINOVYX business readiness modules", () => {
  it("registers explicit capability dependencies and verifies runtime table access", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ present: true }] });
    const core = new CoreEngine();
    core.register({
      id: "rinovyx-postgres-pool",
      version: "1.0.0"
    });
    for (const module of createRinovyxBusinessReadinessModules(createPool(query))) {
      core.register(module);
    }

    const ready: string[] = [];
    core.events.subscribe<{ moduleId: string }>(
      "rinovyx.core.capability.ready",
      event => { ready.push(event.payload.moduleId); }
    );

    await core.initialize();
    await core.start();

    expect(core.state).toBe("running");
    expect(query).toHaveBeenCalledTimes(14);
    expect(ready).toEqual([
      "rinovyx-seller-store",
      "rinovyx-product-catalogue",
      "rinovyx-order-fulfillment",
      "rinovyx-finance-trust",
      "rinovyx-marketing-growth"
    ]);
  });

  it("fails closed when the runtime database role cannot read a required table", async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ present: true }] })
      .mockResolvedValueOnce({ rows: [{ present: false }] });
    const core = new CoreEngine();
    core.register({
      id: "rinovyx-postgres-pool",
      version: "1.0.0"
    });
    for (const module of createRinovyxBusinessReadinessModules(createPool(query))) {
      core.register(module);
    }

    await expect(core.initialize()).rejects.toThrow("Core Engine module initialization failed.");
    expect(core.state).toBe("failed");
    expect(core.getModuleStates().get("rinovyx-seller-store")).toBe("failed");
  });

  it("does not publish readiness before all capability checks complete", async () => {
    const query = vi.fn().mockRejectedValue(new Error("database unavailable"));
    const core = new CoreEngine();
    core.register({
      id: "rinovyx-postgres-pool",
      version: "1.0.0"
    });
    for (const module of createRinovyxBusinessReadinessModules(createPool(query))) {
      core.register(module);
    }
    const publish = vi.spyOn(core.events, "publish");

    await expect(core.initialize()).rejects.toThrow();
    expect(publish).not.toHaveBeenCalled();
  });
});
