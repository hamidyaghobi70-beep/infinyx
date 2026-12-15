import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SQLiteAgentTaskStore } from "../../src/agent/sqlite-agent-task-store.js";
import { NamespacedAgentTaskStore } from "../../src/agent/namespaced-agent-task-store.js";

const directories: string[] = [];
function databasePath(): string {
  const directory = mkdtempSync(join(tmpdir(), "rinovyx-agent-scope-"));
  directories.push(directory);
  return join(directory, "tasks.sqlite");
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("NamespacedAgentTaskStore", () => {
  it("isolates identical task identifiers across tenants and personas", async () => {
    const raw = new SQLiteAgentTaskStore(databasePath());
    const store = new NamespacedAgentTaskStore(raw);
    const task = {
      taskId: "conversation-1",
      status: "running" as const,
      executionState: "running" as const,
      startedAt: 100
    };
    const tenantA = { tenantId: "tenant-a", agentId: "hana" as const };
    const tenantB = { tenantId: "tenant-b", agentId: "hana" as const };
    const rina = { tenantId: "tenant-a", agentId: "rina" as const };

    await expect(store.create(tenantA, task)).resolves.toMatchObject({ status: "created" });
    await expect(store.create(tenantB, task)).resolves.toMatchObject({ status: "created" });
    await expect(store.create(rina, task)).resolves.toMatchObject({ status: "created" });

    await expect(store.read(tenantA, task.taskId)).resolves.toMatchObject({
      taskId: task.taskId, status: "running"
    });
    await expect(store.read(tenantB, task.taskId)).resolves.toMatchObject({
      taskId: task.taskId, status: "running"
    });
    await expect(store.read(rina, task.taskId)).resolves.toMatchObject({
      taskId: task.taskId, status: "running"
    });
    await expect(store.read({ tenantId: "tenant-c", agentId: "hana" }, task.taskId))
      .resolves.toBeNull();
    raw.close();
  });

  it("rejects invalid tenant, persona and task scopes", async () => {
    const raw = new SQLiteAgentTaskStore(databasePath());
    const store = new NamespacedAgentTaskStore(raw);
    const task = {
      taskId: "valid-task",
      status: "running" as const,
      executionState: "running" as const,
      startedAt: 1
    };
    await expect(store.create({ tenantId: "../tenant", agentId: "hana" }, task))
      .rejects.toThrow("Agent task scope is invalid.");
    await expect(store.read({ tenantId: "tenant-a", agentId: "unknown" as "hana" }, "valid-task"))
      .rejects.toThrow("Agent task scope is invalid.");
    await expect(store.read({ tenantId: "tenant-a", agentId: "hana" }, "../task"))
      .rejects.toThrow("Task identifier is invalid.");
    raw.close();
  });
});
