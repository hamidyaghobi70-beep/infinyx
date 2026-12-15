import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AgentRuntime } from "../../src/agent/agent-runtime.js";
import type { ModelPort } from "../../src/agent/model-port.js";
import { authorizeRinovyxAgentOperation } from "../../src/agent/rinovyx-agent-catalog.js";
import { NamespacedAgentTaskStore } from "../../src/agent/namespaced-agent-task-store.js";
import { SQLiteAgentTaskStore } from "../../src/agent/sqlite-agent-task-store.js";

const temporaryDirectories: string[] = [];
const personas = ["hana", "hamid", "rina"] as const;

function temporaryDatabase(): string {
  const directory = mkdtempSync(join(tmpdir(), "rinovyx-agent-lab-"));
  temporaryDirectories.push(directory);
  return join(directory, "tasks.sqlite");
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("RINOVYX local agent lab", () => {
  it("runs each current persona scope against an isolated deterministic model port", async () => {
    const runtimes = personas.map((persona) => {
      const model: ModelPort = {
        complete: async () => `LAB_ONLY:${persona}`
      };
      const runtime = new AgentRuntime(model);
      runtime.start();
      return { persona, runtime };
    });

    try {
      const results = await Promise.all(runtimes.map(({ persona, runtime }) =>
        runtime.execute({ taskId: `lab-${persona}`, prompt: "Run the local smoke scenario." })
      ));
      expect(results).toEqual(personas.map((persona) => ({
        status: "completed",
        taskId: `lab-${persona}`,
        output: `LAB_ONLY:${persona}`
      })));
    } finally {
      for (const { runtime } of runtimes) runtime.shutdown();
    }
  });

  it("isolates task metadata across both tenant and persona boundaries", async () => {
    const rawStore = new SQLiteAgentTaskStore(temporaryDatabase());
    const store = new NamespacedAgentTaskStore(rawStore);
    const record = {
      taskId: "same-task",
      status: "completed" as const,
      executionState: "settled" as const,
      startedAt: 100,
      finishedAt: 110
    };

    try {
      for (const agentId of personas) {
        expect(await store.create({ tenantId: "lab-tenant-a", agentId }, record))
          .toEqual({ status: "created", revision: 1 });
      }
      expect(await store.create({ tenantId: "lab-tenant-b", agentId: "hana" }, record))
        .toEqual({ status: "created", revision: 1 });

      for (const agentId of personas) {
        expect(await store.read({ tenantId: "lab-tenant-a", agentId }, "same-task"))
          .toMatchObject({ taskId: "same-task", status: "completed" });
      }
      expect(await store.read({ tenantId: "lab-tenant-b", agentId: "hana" }, "same-task"))
        .toMatchObject({ taskId: "same-task", status: "completed" });
      expect(await store.read({ tenantId: "lab-tenant-c", agentId: "hana" }, "same-task"))
        .toBeNull();
      expect(await store.read({ tenantId: "lab-tenant-a", agentId: "rina" }, "other-task"))
        .toBeNull();
    } finally {
      rawStore.close();
    }
  });

  it("verifies the marketing agent remains draft-only and cannot perform side effects", () => {
    expect(authorizeRinovyxAgentOperation("marketing", "marketing.content_draft").allowed).toBe(true);
    expect(authorizeRinovyxAgentOperation("marketing", "marketing.performance.read").allowed).toBe(true);
    for (const operation of [
      "campaign.publish", "message.send", "price.change", "refund.execute",
      "payout.execute", "settlement.finalize", "commission_rate.change"
    ] as const) {
      expect(authorizeRinovyxAgentOperation("marketing", operation).allowed).toBe(false);
    }
  });

  it("keeps the harness offline and deterministic by using only injected ModelPort fakes", async () => {
    let calls = 0;
    const runtime = new AgentRuntime({
      complete: async () => {
        calls += 1;
        return "deterministic-local-result";
      }
    });
    runtime.start();
    try {
      await expect(runtime.execute({ taskId: "offline-check", prompt: "offline" }))
        .resolves.toMatchObject({ status: "completed", output: "deterministic-local-result" });
      expect(calls).toBe(1);
    } finally {
      runtime.shutdown();
    }
  });
});
