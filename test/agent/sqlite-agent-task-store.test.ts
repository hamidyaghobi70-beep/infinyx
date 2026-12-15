import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SQLiteAgentTaskStore } from "../../src/agent/sqlite-agent-task-store.js";

const directories: string[] = [];

function createDatabasePath(): string {
  const directory = mkdtempSync(join(tmpdir(), "rinovyx-agent-tasks-"));
  directories.push(directory);
  return join(directory, "tasks.sqlite");
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("SQLiteAgentTaskStore", () => {
  it("persists task metadata and uses revision checks to prevent stale updates", async () => {
    const store = new SQLiteAgentTaskStore(createDatabasePath());
    const initial = {
      taskId: "task-1",
      status: "running" as const,
      executionState: "running" as const,
      startedAt: 100
    };

    await expect(store.create(initial)).resolves.toEqual({ status: "created", revision: 1 });
    await expect(store.create(initial)).resolves.toEqual({ status: "conflict", currentRevision: 1 });
    await expect(store.read("task-1")).resolves.toMatchObject({ ...initial, revision: 1 });

    const completed = {
      ...initial,
      status: "completed" as const,
      executionState: "settled" as const,
      finishedAt: 150
    };
    await expect(store.update(completed, 1)).resolves.toEqual({ status: "updated", revision: 2 });
    await expect(store.update(initial, 1)).resolves.toEqual({ status: "conflict", currentRevision: 2 });
    await expect(store.read("task-1")).resolves.toMatchObject({ ...completed, revision: 2 });
    store.close();
  });

  it("marks in-flight tasks unresolved after restart and never replays them", async () => {
    const path = createDatabasePath();
    const first = new SQLiteAgentTaskStore(path);
    await first.create({
      taskId: "interrupted-task",
      status: "running",
      executionState: "running",
      startedAt: 200
    });
    first.close();

    const restarted = new SQLiteAgentTaskStore(path);
    await expect(restarted.read("interrupted-task")).resolves.toMatchObject({
      taskId: "interrupted-task",
      status: "running",
      executionState: "unresolved",
      startedAt: 200,
      reason: "Process restarted before task outcome was confirmed.",
      revision: 2
    });
    restarted.close();
  });

  it("does not persist prompts or model output fields", async () => {
    const store = new SQLiteAgentTaskStore(createDatabasePath());
    await store.create({
      taskId: "metadata-only",
      status: "completed",
      executionState: "settled",
      startedAt: 300,
      finishedAt: 350
    });
    const record = await store.read("metadata-only");
    expect(record).not.toHaveProperty("prompt");
    expect(record).not.toHaveProperty("output");
    store.close();
  });

  it("rejects invalid task identifiers and oversized reasons", async () => {
    const store = new SQLiteAgentTaskStore(createDatabasePath());
    await expect(store.create({
      taskId: "../invalid",
      status: "running",
      executionState: "running",
      startedAt: 1
    })).rejects.toThrow("Task identifier is invalid.");
    await expect(store.create({
      taskId: "valid",
      status: "error",
      executionState: "settled",
      startedAt: 1,
      finishedAt: 2,
      reason: "x".repeat(513)
    })).rejects.toThrow("Task reason is invalid.");
    store.close();
  });
  it("creates the local database with owner-only permissions on POSIX systems", async () => {
    const path = createDatabasePath();
    const store = new SQLiteAgentTaskStore(path);
    if (process.platform !== "win32") {
      expect(statSync(path).mode & 0o777).toBe(0o600);
    }
    store.close();
  });

  it("rejects control characters in task reasons", async () => {
    const store = new SQLiteAgentTaskStore(createDatabasePath());
    await expect(store.create({
      taskId: "control-character",
      status: "error",
      executionState: "settled",
      startedAt: 1,
      finishedAt: 2,
      reason: "unsafe\\u0000reason"
    })).rejects.toThrow("Task reason is invalid.");
    store.close();
  });
});
