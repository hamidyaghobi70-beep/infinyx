import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { InMemoryEventBus } from "../../src/core/event-bus.js";
import {
  GuardedMemoryPort,
  MEMORY_ACCESS_DECIDED_EVENT,
  MEMORY_ACCESS_FAILED_EVENT
} from "../../src/core/guarded-memory-port.js";
import type { MemoryAccessDecidedEvent, MemoryAccessFailedEvent } from "../../src/core/guarded-memory-port.js";
import { SQLiteVersionedMemoryStore } from "../../src/core/sqlite-memory-store.js";
import type { MemoryAddress, PolicyEngine } from "../../src/core/contracts.js";

const address: MemoryAddress = { namespace: "counter", key: "shared" };
const directories: string[] = [];

function createGuard(policy: PolicyEngine = { evaluate: async () => ({ effect: "allow", reason: "test allow" }) }) {
  const directory = mkdtempSync(join(tmpdir(), "infinyx-guarded-sqlite-"));
  directories.push(directory);
  const store = new SQLiteVersionedMemoryStore(join(directory, "memory.sqlite"));
  const events = new InMemoryEventBus();
  const decisions: MemoryAccessDecidedEvent[] = [];
  const failures: MemoryAccessFailedEvent[] = [];
  events.subscribe<MemoryAccessDecidedEvent>(MEMORY_ACCESS_DECIDED_EVENT, (event) => { decisions.push(event.payload); });
  events.subscribe<MemoryAccessFailedEvent>(MEMORY_ACCESS_FAILED_EVENT, (event) => { failures.push(event.payload); });
  const guard = new GuardedMemoryPort({
    store,
    policy,
    audit: {
      publishDecision: (event) => events.publishIfSubscribed!(MEMORY_ACCESS_DECIDED_EVENT, event),
      publishFailure: (event) => events.publish(MEMORY_ACCESS_FAILED_EVENT, event)
    },
    scope: { tenantId: "tenant-a", actorId: "actor-a", moduleId: "module-a" }
  });
  return { guard, store, decisions, failures };
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("GuardedMemoryPort — SQLite versioned operations", () => {
  it("routes versioned reads and CAS writes through policy and audit", async () => {
    const { guard, store, decisions } = createGuard();
    try {
      await expect(guard.readVersioned(address)).resolves.toEqual({ exists: false, version: 0 });
      await expect(guard.writeIf(address, { count: 1 }, 0)).resolves.toEqual({ status: "written", version: 1 });
      await expect(guard.readVersioned(address)).resolves.toEqual({ exists: true, value: { count: 1 }, version: 1 });
      expect(decisions.map((event) => event.operation)).toEqual(["read", "write", "read"]);
      expect(decisions.every((event) => event.decision === "allow")).toBe(true);
    } finally { store.close(); }
  });

  it("preserves all concurrent increments through the guarded CAS boundary", async () => {
    const { guard, store } = createGuard();
    const writers = 20;
    try {
      await Promise.all(Array.from({ length: writers }, async () => {
        for (let attempt = 0; attempt < 1_000; attempt += 1) {
          const snapshot = await guard.readVersioned(address);
          const value = snapshot.exists ? snapshot.value : 0;
          if (typeof value !== "number") throw new TypeError("Counter must be numeric.");
          const result = await guard.writeIf(address, value + 1, snapshot.version);
          if (result.status === "written") return;
        }
        throw new Error("Guarded CAS retry budget exhausted.");
      }));
      await expect(guard.readVersioned(address)).resolves.toEqual({ exists: true, value: writers, version: writers });
    } finally { store.close(); }
  }, 15_000);

  it("does not call storage when policy denies a versioned write", async () => {
    const deny: PolicyEngine = { evaluate: async () => ({ effect: "deny", reason: "denied for test" }) };
    const { guard, store, decisions } = createGuard(deny);
    try {
      await expect(guard.writeIf(address, "blocked", 0)).rejects.toMatchObject({ code: "MEMORY_ACCESS_DENIED" });
      await expect(store.readVersioned({ namespace: "tenant-a/counter", key: "shared" })).resolves.toEqual({ exists: false, version: 0 });
      expect(decisions).toHaveLength(1);
      expect(decisions[0]?.decision).toBe("deny");
    } finally { store.close(); }
  });

  it("rejects a stale guarded delete without deleting a newer value", async () => {
    const { guard, store } = createGuard();
    try {
      await guard.writeIf(address, "first", 0);
      await guard.writeIf(address, "newer", 1);
      await expect(guard.deleteIf(address, 1)).resolves.toEqual({ status: "conflict", currentVersion: 2 });
      await expect(guard.readVersioned(address)).resolves.toEqual({ exists: true, value: "newer", version: 2 });
    } finally { store.close(); }
  });
});
