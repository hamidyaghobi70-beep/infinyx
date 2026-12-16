import { describe, expect, it } from "vitest";
import { LabScenarioCatalog } from "./catalog.js";

describe("RINOVYX scenario catalog", () => {
  it("registers, groups, lists and executes scenarios by stable ID", async () => {
    const catalog = new LabScenarioCatalog();
    catalog.register({
      id: "full-system-smoke",
      description: "Synthetic whole-product dependency smoke scenario.",
      group: "full-system",
      modules: ["core-engine", "intelligence-core", "hana-engine", "hamid-engine", "rina-engine", "commerce-core"],
      run: async (context) => {
        context.emit("system.ready", { modules: 6 });
        return { ready: true, moduleCount: 6 };
      }
    });
    catalog.register({
      id: "fault-provider-timeout",
      description: "Synthetic provider timeout scenario.",
      group: "fault",
      modules: ["agent-runtime"],
      run: async () => ({ injected: true })
    });
    expect(catalog.list("full-system").map((item) => item.id)).toEqual(["full-system-smoke"]);
    await expect(catalog.run("full-system-smoke")).resolves.toMatchObject({
      result: { ready: true, moduleCount: 6 },
      trace: [{ sequence: 1, name: "system.ready" }]
    });
    await expect(catalog.run("unknown-scenario")).rejects.toThrow("not found");
    expect(() => catalog.register({
      id: "full-system-smoke",
      description: "duplicate",
      group: "smoke",
      modules: [],
      run: async () => null
    })).toThrow("already registered");
  });
});
