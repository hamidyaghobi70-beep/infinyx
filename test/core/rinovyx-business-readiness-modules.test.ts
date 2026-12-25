import { describe, expect, it, vi } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import { createRinovyxBusinessReadinessModules } from "../../src/core/rinovyx-business-readiness-modules.js";
import type { Pool } from "pg";

function createPool(query = vi.fn().mockResolvedValue({ rows: [{ present: true }] })) {
  return { query } as unknown as Pool;
}

describe("RINOVYX business readiness modules", () => {
  it("registers explicit capability dependencies and verifies schema and critical function presence", async () => {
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
    expect(query).toHaveBeenCalledTimes(25);
    expect(query).toHaveBeenCalledWith(
      "SELECT to_regprocedure($1) IS NOT NULL AS present",
      ["public.rinovyx_get_storefront_buyer_contact_ciphertext(text,uuid)"]
    );
    expect(query).toHaveBeenCalledWith(
      "SELECT to_regprocedure($1) IS NOT NULL AS present",
      ["public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(text,uuid)"]
    );
    expect(query).toHaveBeenCalledWith(
      "SELECT to_regprocedure($1) IS NOT NULL AS present",
      ["public.rinovyx_submit_encrypted_deposit_order_intent(text,text,text,text,text,text,text,jsonb,text,text,text,boolean,text)"]
    );
    expect(ready).toEqual([]);
  });

  it("fails closed when a required schema relation is missing", async () => {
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

  it("fails closed when the encrypted order-writer dependency is missing", async () => {
    const query = vi.fn().mockImplementation(async (_sql: string, values: readonly unknown[] = []) => ({
      rows: [{
        present: values[0] !==
          "public.rinovyx_submit_encrypted_deposit_order_intent(text,text,text,text,text,text,text,jsonb,text,text,text,boolean,text)"
      }]
    }));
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
    expect(core.getModuleStates().get("rinovyx-order-fulfillment")).toBe("failed");
  });

  it("fails closed when the buyer-contact database function is missing", async () => {
    const query = vi.fn().mockImplementation(async (_sql: string, values: readonly unknown[] = []) => ({
      rows: [{
        present: values[0] !==
          "public.rinovyx_get_storefront_buyer_contact_ciphertext(text,uuid)"
      }]
    }));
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
    expect(core.getModuleStates().get("rinovyx-order-fulfillment")).toBe("failed");
  });

  it("fails closed when the shipping-details database function is missing", async () => {
    const query = vi.fn().mockImplementation(async (_sql: string, values: readonly unknown[] = []) => ({
      rows: [{
        present: values[0] !==
          "public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(text,uuid)"
      }]
    }));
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
    expect(core.getModuleStates().get("rinovyx-order-fulfillment")).toBe("failed");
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
