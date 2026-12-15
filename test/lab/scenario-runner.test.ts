import { describe, expect, it } from "vitest";
import { runLabScenario } from "./support/scenario-harness.js";
import { LabCommerceWorkspace } from "./support/commerce-sandbox.js";

describe("RINOVYX extensible scenario runner", () => {
  it("supports any module result, deterministic trace sequence and reverse-order cleanup", async () => {
    const cleanupOrder: string[] = [];
    const scenario = await runLabScenario({
      id: "commerce-module-scenario",
      description: "Exercise a synthetic commerce module without involving an agent runtime.",
      run: async (context) => {
        const workspace = new LabCommerceWorkspace();
        context.addCleanup(() => { cleanupOrder.push("workspace"); workspace.reset(); });
        context.addCleanup(() => { cleanupOrder.push("fixture"); });
        workspace.createStore("lab-store", "Synthetic store");
        workspace.addProduct("lab-store", { id: "p1", title: "Test item", priceMinor: 500, stock: 3 });
        context.emit("store.seeded", { products: 1, tenant: "lab-store" });
        workspace.createOrder("lab-store", { id: "o1", productId: "p1", quantity: 1 });
        context.emit("order.created", { order: "o1" });
        return workspace.snapshot("lab-store");
      }
    });
    expect(scenario.result?.orders).toHaveLength(1);
    expect(scenario.trace.map((event) => event.sequence)).toEqual([1, 2]);
    expect(scenario.trace.map((event) => event.name)).toEqual(["store.seeded", "order.created"]);
    expect(cleanupOrder).toEqual(["fixture", "workspace"]);
    expect(Object.isFrozen(scenario.trace)).toBe(true);
  });

  it("runs registered cleanup after a failed scenario and rejects unsafe trace values", async () => {
    let cleaned = false;
    await expect(runLabScenario({
      id: "failure-cleanup",
      description: "Verify cleanup after failure.",
      run: async (context) => {
        context.addCleanup(() => { cleaned = true; });
        context.emit("bad.event", { secret: { nested: true } as unknown as string });
        return "not reached";
      }
    })).rejects.toThrow("Lab trace details must contain bounded primitive values.");
    expect(cleaned).toBe(true);
  });

  it("rejects malformed scenario identifiers before running user code", async () => {
    let called = false;
    await expect(runLabScenario({
      id: "../escape",
      description: "invalid scenario",
      run: async () => { called = true; return []; }
    })).rejects.toThrow("Lab scenario definition is invalid");
    expect(called).toBe(false);
  });

  it("aborts only the scenario signal and exposes it to cooperative module fixtures", async () => {
    const result = await runLabScenario({
      id: "cooperative-cancel",
      description: "Check scenario-local cancellation.",
      run: async (context) => {
        context.abort("test-cancel");
        context.emit("scenario.cancelled", { aborted: context.signal.aborted });
        return context.signal.reason;
      }
    });
    expect(result.result).toBe("test-cancel");
    expect(result.trace[0]?.details.aborted).toBe(true);
  });
});
