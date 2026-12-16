import { mkdtemp, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildBubblewrapArgs } from "./bubblewrap-backend.js";
import { resolveLabLimits } from "./contracts.js";
import { resolveLabModulePlan } from "./module-graph.js";
import { LabWorkspaceManager } from "./workspace-manager.js";

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

describe("RINOVYX isolated lab platform", () => {
  it("creates private disposable workspaces and rejects path traversal", async () => {
    const root = await mkdtemp(join(tmpdir(), "rinovyx-lab-platform-"));
    roots.push(root);
    const manager = await LabWorkspaceManager.create(resolve(root, "workspaces"));
    const workspace = await manager.createWorkspace("full-system");
    expect((await stat(workspace.path)).isDirectory()).toBe(true);
    const fixture = await manager.writeFixture(workspace, "fixtures/input.json", "{\"synthetic\":true}");
    expect(await realpath(fixture)).toBe(fixture);
    await expect(manager.writeFixture(workspace, "../escape.txt", "no")).rejects.toThrow("escapes");
    await manager.destroyWorkspace(workspace);
    expect(manager.activeCount).toBe(0);
  });

  it.skipIf(process.platform === "win32")("rejects workspace symlink escapes before writing fixtures", async () => {
    const root = await mkdtemp(join(tmpdir(), "rinovyx-lab-symlink-"));
    roots.push(root);
    const manager = await LabWorkspaceManager.create(resolve(root, "workspaces"));
    const workspace = await manager.createWorkspace();
    const outside = resolve(root, "outside");
    const { symlink, mkdir } = await import("node:fs/promises");
    await mkdir(outside);
    await symlink(outside, resolve(workspace.path, "escape"));
    await expect(manager.writeFixture(workspace, "escape/payload.txt", "no")).rejects.toThrow("outside");
  });

  it("builds a network-isolated, read-only-root bubblewrap plan with explicit writable workspace", async () => {
    const request = {
      workspacePath: "/tmp/lab-work",
      command: "/usr/bin/node",
      args: ["--version"],
      readOnlyPaths: ["/repo"],
      env: { NODE_ENV: "test" }
    };
    const args = buildBubblewrapArgs(request, {
      workspace: "/tmp/lab-work",
      command: "/usr/bin/node",
      readOnly: ["/repo"]
    });
    expect(args).toContain("--unshare-all");
    expect(args).toContain("--cap-drop");
    expect(args).toContain("--clearenv");
    expect(args).toContain("--ro-bind");
    expect(args).toContain("/repo");
    expect(args).toContain("--dir");
    expect(args).toContain("--bind");
    expect(args).not.toContain("--share-net");
    expect(args).toContain("NODE_ENV");
    expect(args).not.toContain("DATABASE_URL");
  });

  it("enforces bounded resource budgets", () => {
    expect(resolveLabLimits({ timeoutMs: 10_000 }).timeoutMs).toBe(10_000);
    expect(() => resolveLabLimits({ timeoutMs: 0 })).toThrow("outside the permitted range");
    expect(() => resolveLabLimits({ memoryBytes: Number.MAX_SAFE_INTEGER })).toThrow("outside the permitted range");
  });

  it("orders full-product modules by dependency and reports capabilities", () => {
    const plan = resolveLabModulePlan([
      { id: "hana-engine", dependsOn: ["intelligence-core"], capabilities: ["conversation"] },
      { id: "commerce-core", dependsOn: ["core-engine"], capabilities: ["orders", "inventory"] },
      { id: "intelligence-core", dependsOn: ["core-engine"], capabilities: ["memory-policy"] },
      { id: "core-engine", dependsOn: [], capabilities: ["identity", "tenant-isolation"] }
    ]);
    expect(plan.orderedModules.map((node) => node.id)).toEqual([
      "core-engine", "intelligence-core", "hana-engine", "commerce-core"
    ]);
    expect(plan.capabilities).toEqual(["conversation", "identity", "inventory", "memory-policy", "orders", "tenant-isolation"]);
  });

  it("rejects missing and cyclic module dependencies", () => {
    expect(() => resolveLabModulePlan([
      { id: "agent-engine", dependsOn: ["missing-core"], capabilities: [] }
    ])).toThrow("dependency is missing");
    expect(() => resolveLabModulePlan([
      { id: "core-engine", dependsOn: ["agent-engine"], capabilities: [] },
      { id: "agent-engine", dependsOn: ["core-engine"], capabilities: [] }
    ])).toThrow("cycle detected");
  });
});
