import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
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

  it("keeps task IDs and task metadata isolated across multiple tenants and personas", async () => {
    const path = databasePath();
    const store = new SQLiteAgentTaskStore(path);
    try {
      for (const [index, taskId] of ["tenant-a-hana", "tenant-a-hamid", "tenant-a-rina", "tenant-b-hana"].entries()) {
        expect(await store.create({
          taskId,
          status: "completed",
          executionState: "settled",
          startedAt: 200 + index,
          finishedAt: 210 + index
        })).toMatchObject({ status: "created", revision: 1 });
      }
      expect(await store.read("tenant-a-rina")).toMatchObject({ status: "completed", executionState: "settled" });
      expect(await store.read("tenant-c-hana")).toBeNull();
    } finally {
      store.close();
    }
  });
});
