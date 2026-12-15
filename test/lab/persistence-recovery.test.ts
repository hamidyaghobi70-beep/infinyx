import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { NamespacedAgentTaskStore } from "../../src/agent/namespaced-agent-task-store.js";
import { SQLiteAgentTaskStore } from "../../src/agent/sqlite-agent-task-store.js";

const directories: string[] = [];
function databasePath() {
  const directory = mkdtempSync(join(tmpdir(), "rinovyx-lab-restart-"));
  directories.push(directory);
  return join(directory, "restart.sqlite");
}
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });

describe("RINOVYX lab persistence and crash simulation", () => {
  it("marks an interrupted running task unresolved after reopening the local database", async () => {
    const path = databasePath();
    const first = new SQLiteAgentTaskStore(path);
    expect(await first.create({
      taskId: "crash-simulation",
      status: "running",
      executionState: "running",
      startedAt: 100
    })).toEqual({ status: "created", revision: 1 });
    first.close();

    const restarted = new SQLiteAgentTaskStore(path);
    try {
      await expect(restarted.read("crash-simulation")).resolves.toMatchObject({
        taskId: "crash-simulation",
        status: "running",
        executionState: "unresolved",
        revision: 2
      });
    } finally {
      restarted.close();
    }
  });

  it("proves actual tenant and persona isolation for identical task IDs", async () => {
    const raw = new SQLiteAgentTaskStore(databasePath());
    const scoped = new NamespacedAgentTaskStore(raw);
    const task = {
      taskId: "same-task",
      status: "completed" as const,
      executionState: "settled" as const,
      startedAt: 200,
      finishedAt: 210
    };
    const scopes = [
      { tenantId: "tenant-a", agentId: "hana" as const },
      { tenantId: "tenant-a", agentId: "hamid" as const },
      { tenantId: "tenant-a", agentId: "rina" as const },
      { tenantId: "tenant-b", agentId: "hana" as const }
    ];
    try {
      for (const scope of scopes) {
        expect(await scoped.create(scope, task)).toEqual({ status: "created", revision: 1 });
      }
      for (const scope of scopes) {
        await expect(scoped.read(scope, "same-task"))
          .resolves.toMatchObject({ taskId: "same-task", status: "completed" });
      }
      await expect(scoped.read({ tenantId: "tenant-b", agentId: "hamid" }, "same-task"))
        .resolves.toBeNull();
      await expect(scoped.read({ tenantId: "tenant-a", agentId: "hana" }, "other-task"))
        .resolves.toBeNull();
      expect(await scoped.update(
        { tenantId: "tenant-a", agentId: "hana" },
        { ...task, status: "cancelled", executionState: "settled" },
        1
      )).toEqual({ status: "updated", revision: 2 });
      expect(await scoped.update(
        { tenantId: "tenant-a", agentId: "hana" },
        { ...task, status: "completed" },
        1
      )).toEqual({ status: "conflict", currentRevision: 2 });
      await expect(scoped.read({ tenantId: "tenant-a", agentId: "hamid" }, "same-task"))
        .resolves.toMatchObject({ status: "completed", revision: 1 });
    } finally {
      raw.close();
    }
  });
});
