import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { LabExecutionBackend, LabExecutionRequest, LabExecutionResult } from "./contracts.js";
import { LabProcessRunner } from "./process-runner.js";
import { LabWorkspaceManager } from "./workspace-manager.js";

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

class RecordingBackend implements LabExecutionBackend {
  readonly isolationLevel = "os-sandbox" as const;
  request?: LabExecutionRequest;
  async run(request: LabExecutionRequest): Promise<LabExecutionResult> {
    this.request = request;
    return {
      exitCode: 0, signal: null, stdout: "ok", stderr: "",
      durationMs: 1, timedOut: false, outputLimitExceeded: false
    };
  }
}

describe("RINOVYX isolated process runner", () => {
  it("creates a fresh workspace, stages synthetic fixtures, delegates to the backend and removes the workspace", async () => {
    const root = await mkdtemp(join(tmpdir(), "rinovyx-lab-process-"));
    roots.push(root);
    const manager = await LabWorkspaceManager.create(resolve(root, "workspaces"));
    const backend = new RecordingBackend();
    const runner = new LabProcessRunner(manager, backend);
    const result = await runner.run({
      id: "node-smoke",
      command: "/usr/bin/node",
      args: ["--version"],
      readOnlyPaths: ["/opt/infinyx"],
      fixtures: { "input/fixture.json": "{\"fake\":true}" }
    });
    expect(result).toMatchObject({ id: "node-smoke", isolationLevel: "os-sandbox", execution: { exitCode: 0 } });
    expect(backend.request?.workspacePath).toContain(manager.root);
    expect(backend.request?.readOnlyPaths).toEqual(["/opt/infinyx"]);
    expect(manager.activeCount).toBe(0);
  });

  it("refuses an in-process backend instead of silently weakening isolation", async () => {
    const root = await mkdtemp(join(tmpdir(), "rinovyx-lab-process-policy-"));
    roots.push(root);
    const manager = await LabWorkspaceManager.create(resolve(root, "workspaces"));
    const unsafe = { ...new RecordingBackend(), isolationLevel: "process" as const };
    expect(() => new LabProcessRunner(manager, unsafe)).toThrow("operating-system isolation backend");
    expect(manager.activeCount).toBe(0);
  });

  it("rejects malformed process scenario IDs before allocating a workspace", async () => {
    const root = await mkdtemp(join(tmpdir(), "rinovyx-lab-process-invalid-"));
    roots.push(root);
    const manager = await LabWorkspaceManager.create(resolve(root, "workspaces"));
    const runner = new LabProcessRunner(manager, new RecordingBackend());
    await expect(runner.run({
      id: "../escape", command: "/usr/bin/node", args: [], readOnlyPaths: []
    })).rejects.toThrow("process scenario is invalid");
    expect(manager.activeCount).toBe(0);
  });
});
