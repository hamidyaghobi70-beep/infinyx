describe("GuardedMemoryPort public API boundary", () => {
  it("does not expose the internal capability revoker from the public core entry point", () => {
    expect("revokeGuardedMemoryPort" in CorePublicApi).toBe(false);
  });
});

import { describe, expect, it, vi } from "vitest";
import type {
  EventBusPort,
  MemoryPort,
  PolicyEngine,
  PolicyRequest
} from "../../src/core/contracts.js";
import { CoreEngine } from "../../src/core/core-engine.js";
import { DefaultDenyPolicyEngine } from "../../src/core/default-policy-engine.js";
import { InMemoryEventBus } from "../../src/core/event-bus.js";
import {
  GuardedMemoryPort,
  revokeGuardedMemoryPort,
  MEMORY_ACCESS_DECIDED_EVENT,
  MEMORY_ACCESS_FAILED_EVENT
} from "../../src/core/guarded-memory-port.js";
import type {
  MemoryAccessDecidedEvent,
  MemoryAccessFailedEvent,
  MemoryScope,
  MemoryAuditPort,
  GuardedMemoryPortOptions
} from "../../src/core/guarded-memory-port.js";
import { InMemoryMemoryStore } from "../../src/core/in-memory-memory-store.js";
import { MemoryAccessError } from "../../src/core/memory-error.js";
import * as CorePublicApi from "../../src/core/index.js";

const allowAll: PolicyEngine = {
  evaluate: async () => ({ effect: "allow", reason: "test allow" })
};

const scopeA: MemoryScope = { tenantId: "tenant-a", actorId: "actor-1", moduleId: "module-x" };
const scopeB: MemoryScope = { tenantId: "tenant-b", actorId: "actor-2", moduleId: "module-x" };

function createAuditPort(bus: EventBusPort): MemoryAuditPort {
  if (typeof bus.publishIfSubscribed !== "function") {
    throw new TypeError("Test audit bus must support conditional event dispatch.");
  }
  return {
    publishDecision: (event) => bus.publishIfSubscribed!(MEMORY_ACCESS_DECIDED_EVENT, event),
    publishFailure: (event) => bus.publish(MEMORY_ACCESS_FAILED_EVENT, event)
  };
}

function setup(
  overrides: {
    store?: MemoryPort;
    policy?: PolicyEngine;
    events?: EventBusPort;
    scope?: MemoryScope;
    maxValueBytes?: number;
    policyTimeoutMs?: number;
    auditTimeoutMs?: number;
  } = {}
) {
  const memoryStore = new InMemoryMemoryStore();
  const bus = new InMemoryEventBus();
  const decided: MemoryAccessDecidedEvent[] = [];
  const failed: MemoryAccessFailedEvent[] = [];
  bus.subscribe<MemoryAccessDecidedEvent>(MEMORY_ACCESS_DECIDED_EVENT, (event) => {
    decided.push(event.payload);
  });
  bus.subscribe<MemoryAccessFailedEvent>(MEMORY_ACCESS_FAILED_EVENT, (event) => {
    failed.push(event.payload);
  });

  const guard = new GuardedMemoryPort({
    store: overrides.store ?? memoryStore,
    policy: overrides.policy ?? allowAll,
    audit: createAuditPort(overrides.events ?? bus),
    scope: overrides.scope ?? scopeA,
    ...(overrides.maxValueBytes === undefined ? {} : { maxValueBytes: overrides.maxValueBytes }),
    ...(overrides.policyTimeoutMs === undefined ? {} : { policyTimeoutMs: overrides.policyTimeoutMs }),
    ...(overrides.auditTimeoutMs === undefined ? {} : { auditTimeoutMs: overrides.auditTimeoutMs })
  });

  return { guard, memoryStore, bus, decided, failed };
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error instanceof MemoryAccessError ? error.code : `UNEXPECTED:${String(error)}`;
  }
}

describe("GuardedMemoryPort — data handling", () => {
  it("round-trips values and never aliases caller or stored objects", async () => {
    const { guard } = setup();
    const address = { namespace: "notes", key: "n1" };
    const original = { count: 1, nested: { items: [1, 2] } };

    await guard.write(address, original);
    original.nested.items.push(3);

    const first = (await guard.read(address)) as typeof original;
    expect(first).toEqual({ count: 1, nested: { items: [1, 2] } });

    first.nested.items.push(99);
    expect(await guard.read(address)).toEqual({ count: 1, nested: { items: [1, 2] } });
  });

  it("returns null for missing entries and treats deleting a missing entry as a no-op", async () => {
    const { guard } = setup();
    const address = { namespace: "notes", key: "missing" };

    expect(await guard.read(address)).toBeNull();
    await expect(guard.delete(address)).resolves.toBeUndefined();
  });

  it("deletes stored entries", async () => {
    const { guard, memoryStore } = setup();
    const address = { namespace: "notes", key: "n1" };

    await guard.write(address, "value");
    expect(memoryStore.size).toBe(1);
    await guard.delete(address);

    expect(await guard.read(address)).toBeNull();
    expect(memoryStore.size).toBe(0);
  });

  it("stores only serialized strings in the backing store", async () => {
    const backing = new InMemoryMemoryStore();
    const { guard } = setup({ store: backing });

    await guard.write({ namespace: "notes", key: "n1" }, { a: 1 });

    const raw = await backing.read(backing.addresses()[0]!);
    expect(raw).toBe('{"a":1}');
  });
});

describe("GuardedMemoryPort lifecycle revocation", () => {
  it("rejects new operations after the composition root revokes the capability", async () => {
    const { guard } = setup();

    await revokeGuardedMemoryPort(guard);

    expect(await codeOf(guard.read({ namespace: "n", key: "k" }))).toBe("MEMORY_CAPABILITY_REVOKED");
    expect(await codeOf(guard.write({ namespace: "n", key: "k" }, "v"))).toBe("MEMORY_CAPABILITY_REVOKED");
    expect(await codeOf(guard.delete({ namespace: "n", key: "k" }))).toBe("MEMORY_CAPABILITY_REVOKED");
  });

  it("closes admission immediately and waits for already-admitted operations to settle", async () => {
    let releaseRead!: () => void;
    let markReadStarted!: () => void;
    const readStarted = new Promise<void>((resolve) => { markReadStarted = resolve; });
    const readGate = new Promise<void>((resolve) => { releaseRead = resolve; });
    const store: MemoryPort = {
      read: async () => { markReadStarted(); await readGate; return null; },
      write: async () => undefined,
      delete: async () => undefined
    };
    const { guard } = setup({ store });
    const operation = guard.read({ namespace: "n", key: "k" });
    await readStarted;

    let revoked = false;
    const revocation = revokeGuardedMemoryPort(guard).then(() => { revoked = true; });
    expect(await codeOf(guard.read({ namespace: "n", key: "later" }))).toBe("MEMORY_CAPABILITY_REVOKED");
    expect(revoked).toBe(false);

    releaseRead();
    await operation;
    await revocation;
    expect(revoked).toBe(true);
  });

  it("rejects a drain that settles after its deadline even if the timer callback has not run", async () => {
    let releaseRead!: () => void;
    let markReadStarted!: () => void;
    const readStarted = new Promise<void>((resolve) => { markReadStarted = resolve; });
    const readGate = new Promise<void>((resolve) => { releaseRead = resolve; });
    const store: MemoryPort = {
      read: async () => { markReadStarted(); await readGate; return null; },
      write: async () => undefined,
      delete: async () => undefined
    };
    const { guard } = setup({ store });
    const operation = guard.read({ namespace: "n", key: "k" });
    await readStarted;

    const monotonicNow = vi.spyOn(performance, "now").mockReturnValue(100);
    const revocation = revokeGuardedMemoryPort(guard, 150);
    monotonicNow.mockReturnValue(200);
    releaseRead();
    await operation;

    await expect(revocation).rejects.toThrow(/did not drain before the shutdown deadline/i);
    monotonicNow.mockRestore();
  });

  it("times out a drain for a stalled backing store and permits retry after it settles", async () => {
    let releaseRead!: () => void;
    let markReadStarted!: () => void;
    const readStarted = new Promise<void>((resolve) => { markReadStarted = resolve; });
    const readGate = new Promise<void>((resolve) => { releaseRead = resolve; });
    const store: MemoryPort = {
      read: async () => { markReadStarted(); await readGate; return null; },
      write: async () => undefined,
      delete: async () => undefined
    };
    const { guard } = setup({ store });
    const operation = guard.read({ namespace: "n", key: "stalled" });
    await readStarted;

    vi.useFakeTimers();
    const monotonicNow = vi.spyOn(performance, "now").mockReturnValue(100);
    try {
      const firstDrain = revokeGuardedMemoryPort(guard, 150);
      const firstDrainAssertion = expect(firstDrain)
        .rejects.toThrow(/did not drain before the shutdown deadline/i);
      await vi.advanceTimersByTimeAsync(50);
      await firstDrainAssertion;

      expect(await codeOf(guard.read({ namespace: "n", key: "after-timeout" })))
        .toBe("MEMORY_CAPABILITY_REVOKED");

      releaseRead();
      await operation;
      await expect(revokeGuardedMemoryPort(guard)).resolves.toBeUndefined();
    } finally {
      monotonicNow.mockRestore();
      vi.useRealTimers();
    }
  });

  it("allows an already-empty drain even when its deadline has elapsed", async () => {
    const { guard } = setup();
    const monotonicNow = vi.spyOn(performance, "now").mockReturnValue(200);

    await expect(revokeGuardedMemoryPort(guard, 100)).resolves.toBeUndefined();

    monotonicNow.mockRestore();
  });
});

describe("GuardedMemoryPort dependency method integrity", () => {
  it("rejects hostile constructor option accessors without invoking them", () => {
    let getterCalls = 0;
    const options = Object.defineProperties({}, {
      store: { enumerable: true, value: new InMemoryMemoryStore() },
      policy: { enumerable: true, value: allowAll },
      audit: {
        enumerable: true,
        get() {
          getterCalls += 1;
          throw new Error("hostile audit option getter");
        }
      },
      scope: { enumerable: true, value: scopeA }
    });

    expect(() => new GuardedMemoryPort(options as GuardedMemoryPortOptions))
      .toThrow(/stable data properties/i);
    expect(getterCalls).toBe(0);
  });

  it("rejects hostile scope accessors without invoking them", () => {
    let getterCalls = 0;
    const scope = Object.defineProperties({}, {
      tenantId: {
        enumerable: true,
        get() {
          getterCalls += 1;
          throw new Error("hostile tenant getter");
        }
      },
      actorId: { enumerable: true, value: "actor-1" },
      moduleId: { enumerable: true, value: "module-x" }
    });

    expect(() => new GuardedMemoryPort({
      store: new InMemoryMemoryStore(),
      policy: allowAll,
      audit: {
        publishDecision: async () => true,
        publishFailure: async () => undefined
      },
      scope: scope as MemoryScope
    })).toThrow(/MEMORY_INVALID_SCOPE|tenantId, actorId/i);
    expect(getterCalls).toBe(0);
  });

  it("pins backing-store methods so later mutation cannot bypass the guarded boundary", async () => {
    const store = new InMemoryMemoryStore();
    const guard = new GuardedMemoryPort({
      store,
      policy: allowAll,
      audit: {
        publishDecision: async () => true,
        publishFailure: async () => undefined
      },
      scope: scopeA
    });

    await guard.write({ namespace: "notes", key: "pinned" }, "trusted");
    const replacementRead = vi.fn(async () => "tampered");
    store.read = replacementRead as typeof store.read;

    await expect(guard.read({ namespace: "notes", key: "pinned" })).resolves.toBe("trusted");
    expect(replacementRead).not.toHaveBeenCalled();
  });

  it("rejects accessor-backed dependency methods without invoking their getters", () => {
    let getterCalls = 0;
    const store = {
      write: async () => undefined,
      delete: async () => undefined
    };
    Object.defineProperty(store, "read", {
      configurable: true,
      get() {
        getterCalls += 1;
        throw new Error("hostile store method getter");
      }
    });

    expect(() => new GuardedMemoryPort({
      store: store as unknown as MemoryPort,
      policy: allowAll,
      audit: {
        publishDecision: async () => true,
        publishFailure: async () => undefined
      },
      scope: scopeA
    })).toThrow(/stable data methods/i);
    expect(getterCalls).toBe(0);
  });
});

describe("GuardedMemoryPort — tenant isolation", () => {
  it("keeps identical namespace/key pairs separate across tenants sharing one store", async () => {
    const shared = new InMemoryMemoryStore();
    const a = setup({ store: shared, scope: scopeA }).guard;
    const b = setup({ store: shared, scope: scopeB }).guard;
    const address = { namespace: "profile", key: "settings" };

    await a.write(address, { owner: "a" });
    await b.write(address, { owner: "b" });

    expect(await a.read(address)).toEqual({ owner: "a" });
    expect(await b.read(address)).toEqual({ owner: "b" });

    await a.delete(address);
    expect(await a.read(address)).toBeNull();
    expect(await b.read(address)).toEqual({ owner: "b" });
  });

  it("cannot be made to collide through slash-containing tenant or namespace values", async () => {
    const shared = new InMemoryMemoryStore();
    const first = setup({
      store: shared,
      scope: { tenantId: "a/b", actorId: "actor", moduleId: "m" }
    }).guard;
    const second = setup({
      store: shared,
      scope: { tenantId: "a", actorId: "actor", moduleId: "m" }
    }).guard;

    await first.write({ namespace: "c", key: "k" }, "first");
    await second.write({ namespace: "b/c", key: "k" }, "second");

    expect(shared.size).toBe(2);
    expect(await first.read({ namespace: "c", key: "k" })).toBe("first");
    expect(await second.read({ namespace: "b/c", key: "k" })).toBe("second");
  });

  it("never lets the module influence the tenant prefix of backing addresses", async () => {
    const shared = new InMemoryMemoryStore();
    const { guard } = setup({ store: shared });

    await guard.write({ namespace: "tenant-b/profile", key: "settings" }, "x");

    const [raw] = shared.addresses();
    expect(raw?.namespace.startsWith("tenant-a/")).toBe(true);
    expect(raw?.namespace).toBe("tenant-a/tenant-b%2Fprofile");
  });
});

describe("GuardedMemoryPort — authorization", () => {
  it("denies every operation by default and never touches the backing store", async () => {
    const backing = new InMemoryMemoryStore();
    const readSpy = vi.spyOn(backing, "read");
    const writeSpy = vi.spyOn(backing, "write");
    const deleteSpy = vi.spyOn(backing, "delete");
    const { guard, decided } = setup({ store: backing, policy: new DefaultDenyPolicyEngine() });
    const address = { namespace: "notes", key: "n1" };

    expect(await codeOf(guard.read(address))).toBe("MEMORY_ACCESS_DENIED");
    expect(await codeOf(guard.write(address, "v"))).toBe("MEMORY_ACCESS_DENIED");
    expect(await codeOf(guard.delete(address))).toBe("MEMORY_ACCESS_DENIED");

    expect(readSpy).not.toHaveBeenCalled();
    expect(writeSpy).not.toHaveBeenCalled();
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(decided.map((event) => [event.operation, event.decision])).toEqual([
      ["read", "deny"],
      ["write", "deny"],
      ["delete", "deny"]
    ]);
  });

  it("does not leak the policy reason through the thrown error", async () => {
    const policy: PolicyEngine = {
      evaluate: async () => ({ effect: "deny", reason: "internal rule 42 failed" })
    };
    const { guard, decided } = setup({ policy });

    const error = await guard.read({ namespace: "n", key: "k" }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(MemoryAccessError);
    expect((error as Error).message).not.toContain("rule 42");
    expect(decided[0]?.reason).toBe("internal rule 42 failed");
  });

  it.each([
    ["throws", async () => { throw new Error("policy crashed"); }],
    ["returns null", async () => null],
    ["returns a string", async () => "allow"],
    ["returns an array", async () => []],
    ["uses a wrong-cased effect", async () => ({ effect: "ALLOW", reason: "x" })],
    ["omits the reason", async () => ({ effect: "allow" })],
    ["has a blank reason", async () => ({ effect: "allow", reason: "   " })]
  ])("denies when the policy %s", async (_label, evaluate) => {
    const backing = new InMemoryMemoryStore();
    const policy = { evaluate } as unknown as PolicyEngine;
    const { guard, decided } = setup({ store: backing, policy });

    expect(await codeOf(guard.write({ namespace: "n", key: "k" }, "v"))).toBe("MEMORY_ACCESS_DENIED");

    expect(backing.size).toBe(0);
    expect(decided).toHaveLength(1);
    expect(decided[0]?.decision).toBe("deny");
  });

  it("sends the policy a precise action, resource and context", async () => {
    const requests: PolicyRequest[] = [];
    const policy: PolicyEngine = {
      evaluate: async (request) => {
        requests.push(request);
        return { effect: "allow", reason: "ok" };
      }
    };
    const { guard } = setup({ policy });

    await guard.write({ namespace: "my notes", key: "a/b" }, 1);
    await guard.read({ namespace: "my notes", key: "a/b" });

    expect(requests).toHaveLength(2);
    expect(requests[0]).toEqual({
      actorId: "actor-1",
      action: "memory.write",
      resource: "memory://tenant-a/my%20notes/a%2Fb",
      context: { attributes: { tenantId: "tenant-a", moduleId: "module-x", namespace: "my notes" } }
    });
    expect(requests[1]?.action).toBe("memory.read");
  });

  it("enforces actor-specific policy within one tenant sharing the same backing store", async () => {
    const shared = new InMemoryMemoryStore();
    const read = vi.spyOn(shared, "read");
    const requests: PolicyRequest[] = [];
    const policy: PolicyEngine = {
      evaluate: async (request) => {
        requests.push(request);
        return request.actorId === "actor-1"
          ? { effect: "allow", reason: "actor is authorized" }
          : { effect: "deny", reason: "actor is not authorized" };
      }
    };
    const actorA = setup({ store: shared, scope: scopeA, policy });
    const actorB = setup({
      store: shared,
      scope: { ...scopeA, actorId: "actor-2" },
      policy
    });
    const address = { namespace: "private", key: "profile" };

    await actorA.guard.write(address, { owner: "actor-1" });
    expect(await codeOf(actorB.guard.read(address))).toBe("MEMORY_ACCESS_DENIED");

    expect(read).not.toHaveBeenCalled();
    expect(await actorA.guard.read(address)).toEqual({ owner: "actor-1" });
    expect(requests.map((request) => request.actorId)).toEqual([
      "actor-1", "actor-2", "actor-1"
    ]);
    expect(actorB.decided[0]).toMatchObject({
      tenantId: "tenant-a",
      actorId: "actor-2",
      moduleId: "module-x",
      decision: "deny"
    });
  });

  it("allows only what the policy explicitly allows", async () => {
    const policy: PolicyEngine = {
      evaluate: async (request) =>
        request.action === "memory.read"
          ? { effect: "allow", reason: "reads permitted" }
          : { effect: "deny", reason: "writes not permitted" }
    };
    const { guard } = setup({ policy });
    const address = { namespace: "n", key: "k" };

    expect(await guard.read(address)).toBeNull();
    expect(await codeOf(guard.write(address, "v"))).toBe("MEMORY_ACCESS_DENIED");
    expect(await codeOf(guard.delete(address))).toBe("MEMORY_ACCESS_DENIED");
  });
});

describe("GuardedMemoryPort — audit", () => {
  it("publishes an audit event before executing an allowed operation, without the value", async () => {
    const backing = new InMemoryMemoryStore();
    const order: string[] = [];
    const writeOriginal = backing.write.bind(backing);
    vi.spyOn(backing, "write").mockImplementation(async (address, value) => {
      order.push("store.write");
      await writeOriginal(address, value);
    });
    const { guard, bus, decided } = setup({ store: backing });
    bus.subscribe(MEMORY_ACCESS_DECIDED_EVENT, () => {
      order.push("audit");
    });

    await guard.write({ namespace: "notes", key: "n1" }, { secret: "s3cr3t-value" });

    expect(order).toEqual(["audit", "store.write"]);
    expect(decided[0]).toMatchObject({
      tenantId: "tenant-a",
      actorId: "actor-1",
      moduleId: "module-x",
      operation: "write",
      namespace: "notes",
      key: "n1",
      decision: "allow"
    });
    expect(JSON.stringify(decided)).not.toContain("s3cr3t-value");
  });

  it("refuses allowed operations when no audit subscriber is registered", async () => {
    const backing = new InMemoryMemoryStore();
    const bus = new InMemoryEventBus();
    const { guard } = setup({ store: backing, events: bus });

    expect(await codeOf(guard.write({ namespace: "n", key: "k" }, "v"))).toBe("MEMORY_AUDIT_UNAVAILABLE");
    expect(backing.size).toBe(0);
  });

  it("completes audit delivery when the last subscriber unsubscribes after atomic dispatch begins", async () => {
    const backing = new InMemoryMemoryStore();
    const bus = new InMemoryEventBus();
    let release!: () => void;
    let signalDispatch!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const dispatchStarted = new Promise<void>((resolve) => { signalDispatch = resolve; });
    const received: string[] = [];
    const unsubscribe = bus.subscribe<MemoryAccessDecidedEvent>(
      MEMORY_ACCESS_DECIDED_EVENT,
      async (event) => {
        await gate;
        received.push(event.payload.operation);
      }
    );
    const events: EventBusPort = {
      subscribe: bus.subscribe.bind(bus),
      publish: bus.publish.bind(bus),
      publishIfSubscribed: (type, payload) => {
        const pending = bus.publishIfSubscribed(type, payload);
        signalDispatch();
        return pending;
      }
    };
    const { guard } = setup({ store: backing, events });

    const writing = guard.write({ namespace: "n", key: "k" }, "v");
    await dispatchStarted;
    unsubscribe();
    release();
    await writing;

    expect(received).toEqual(["write"]);
    expect(backing.size).toBe(1);
  });

  it("refuses allowed operations when the audit sink is unavailable (fail closed)", async () => {
    const backing = new InMemoryMemoryStore();
    const readSpy = vi.spyOn(backing, "read");
    const events: EventBusPort = {
      subscribe: () => () => undefined,
      hasSubscribers: () => true,
      publish: async () => {
        throw new Error("bus down");
      },
      publishIfSubscribed: async () => {
        throw new Error("bus down");
      }
    };
    const { guard } = setup({ store: backing, events });
    const address = { namespace: "n", key: "k" };

    expect(await codeOf(guard.write(address, "v"))).toBe("MEMORY_AUDIT_UNAVAILABLE");
    expect(await codeOf(guard.read(address))).toBe("MEMORY_AUDIT_UNAVAILABLE");
    expect(await codeOf(guard.delete(address))).toBe("MEMORY_AUDIT_UNAVAILABLE");

    expect(backing.size).toBe(0);
    expect(readSpy).not.toHaveBeenCalled();
  });

  it("still reports a denial as a denial when the audit sink is unavailable", async () => {
    const events: EventBusPort = {
      subscribe: () => () => undefined,
      publish: async () => {
        throw new Error("bus down");
      },
      publishIfSubscribed: async () => {
        throw new Error("bus down");
      }
    };
    const { guard } = setup({ policy: new DefaultDenyPolicyEngine(), events });

    expect(await codeOf(guard.read({ namespace: "n", key: "k" }))).toBe("MEMORY_ACCESS_DENIED");
  });
});

describe("GuardedMemoryPort — input validation", () => {
  it.each([
    ["empty namespace", { namespace: "", key: "k" }],
    ["whitespace namespace", { namespace: "   ", key: "k" }],
    ["empty key", { namespace: "n", key: "" }],
    ["control character in key", { namespace: "n", key: "a\u0000b" }],
    ["newline in namespace", { namespace: "a\nb", key: "k" }],
    ["DEL in key", { namespace: "n", key: "a\u007fb" }],
    ["over-long namespace", { namespace: "n".repeat(129), key: "k" }],
    ["over-long key", { namespace: "n", key: "k".repeat(257) }],
    ["lone surrogate", { namespace: "n", key: "\ud800" }],
    ["numeric key", { namespace: "n", key: 5 }],
    ["null address", null],
    ["missing address", undefined]
  ])("rejects an invalid address (%s) before policy or backend are involved", async (_label, address) => {
    const evaluate = vi.fn(async () => ({ effect: "allow" as const, reason: "ok" }));
    const backing = new InMemoryMemoryStore();
    const { guard, decided } = setup({ store: backing, policy: { evaluate } });
    const bad = address as never;

    expect(await codeOf(guard.read(bad))).toBe("MEMORY_INVALID_ADDRESS");
    expect(await codeOf(guard.write(bad, "v"))).toBe("MEMORY_INVALID_ADDRESS");
    expect(await codeOf(guard.delete(bad))).toBe("MEMORY_INVALID_ADDRESS");

    expect(evaluate).not.toHaveBeenCalled();
    expect(decided).toHaveLength(0);
    expect(backing.size).toBe(0);
  });

  it("rejects accessor-backed addresses without invoking getters", async () => {
    let getterCalls = 0;
    const evaluate = vi.fn(async () => ({ effect: "allow" as const, reason: "ok" }));
    const { guard, memoryStore } = setup({ policy: { evaluate } });
    const hostile = {
      namespace: "n",
      get key(): string {
        getterCalls += 1;
        return "k";
      }
    };

    expect(await codeOf(guard.write(hostile, 1))).toBe("MEMORY_INVALID_ADDRESS");
    expect(await codeOf(guard.read(hostile))).toBe("MEMORY_INVALID_ADDRESS");
    expect(await codeOf(guard.delete(hostile))).toBe("MEMORY_INVALID_ADDRESS");
    expect(getterCalls).toBe(0);
    expect(evaluate).not.toHaveBeenCalled();
    expect(memoryStore.size).toBe(0);
  });

  it("rejects hostile Proxy address reflection without invoking property getters", async () => {
    const evaluate = vi.fn(async () => ({ effect: "allow" as const, reason: "ok" }));
    const { guard, memoryStore } = setup({ policy: { evaluate } });
    const hostile = new Proxy(
      { namespace: "n", key: "k" },
      {
        ownKeys() {
          throw new Error("hostile ownKeys trap");
        }
      }
    );

    expect(await codeOf(guard.write(hostile, 1))).toBe("MEMORY_INVALID_ADDRESS");
    expect(await codeOf(guard.read(hostile))).toBe("MEMORY_INVALID_ADDRESS");
    expect(await codeOf(guard.delete(hostile))).toBe("MEMORY_INVALID_ADDRESS");
    expect(evaluate).not.toHaveBeenCalled();
    expect(memoryStore.size).toBe(0);
  });

  it("accepts addresses at the exact length limits", async () => {
    const { guard } = setup();
    const address = { namespace: "n".repeat(128), key: "k".repeat(256) };

    await guard.write(address, 1);

    expect(await guard.read(address)).toBe(1);
  });

  it("does not rewrite accepted addresses", async () => {
    const { guard, memoryStore } = setup();

    await guard.write({ namespace: " padded ", key: " key " }, 1);

    expect(memoryStore.addresses()[0]).toEqual({ namespace: "tenant-a/%20padded%20", key: " key " });
  });

  it.each([
    ["undefined", undefined],
    ["a function", () => 1],
    ["a symbol", Symbol("s")],
    ["a bigint", 10n]
  ])("rejects a value that is %s before policy evaluation", async (_label, value) => {
    const evaluate = vi.fn(async () => ({ effect: "allow" as const, reason: "ok" }));
    const { guard } = setup({ policy: { evaluate } });

    expect(await codeOf(guard.write({ namespace: "n", key: "k" }, value))).toBe("MEMORY_INVALID_VALUE");
    expect(evaluate).not.toHaveBeenCalled();
  });

  it("rejects circular values", async () => {
    const { guard } = setup();
    const circular: Record<string, unknown> = {};
    circular.self = circular;

    expect(await codeOf(guard.write({ namespace: "n", key: "k" }, circular))).toBe("MEMORY_INVALID_VALUE");
  });

  it("rejects values whose toJSON throws", async () => {
    const { guard } = setup();
    const hostile = {
      toJSON() {
        throw new Error("boom");
      }
    };

    expect(await codeOf(guard.write({ namespace: "n", key: "k" }, hostile))).toBe("MEMORY_INVALID_VALUE");
  });

  it("enforces the serialized size limit in bytes, not characters", async () => {
    const { guard } = setup({ maxValueBytes: 16 });
    const address = { namespace: "n", key: "k" };

    // Serialized size includes the two JSON quotes. The limit is inclusive.
    await expect(guard.write(address, "abcdefghijklmn")).resolves.toBeUndefined(); // exactly 16 bytes
    expect(await codeOf(guard.write(address, "abcdefghijklmno"))).toBe("MEMORY_INVALID_VALUE"); // 17 bytes
    // 4 three-byte characters = 12 + 2 quotes = 14 bytes (allowed, though only 4 characters);
    // 5 characters = 17 bytes (rejected although 5 characters is far below 16).
    await expect(guard.write(address, "日日日日")).resolves.toBeUndefined();
    expect(await codeOf(guard.write(address, "日日日日日"))).toBe("MEMORY_INVALID_VALUE");
  });

  it("allows null as a stored value (indistinguishable from missing on read, per MemoryPort)", async () => {
    const { guard } = setup();
    const address = { namespace: "n", key: "k" };

    await guard.write(address, null);

    expect(await guard.read(address)).toBeNull();
  });
});

describe("GuardedMemoryPort — backend failures", () => {
  function failingStore(failures: Partial<Record<"read" | "write" | "delete", unknown>>): MemoryPort {
    return {
      read: async () => {
        if ("read" in failures) throw failures.read;
        return null;
      },
      write: async () => {
        if ("write" in failures) throw failures.write;
      },
      delete: async () => {
        if ("delete" in failures) throw failures.delete;
      }
    };
  }

  it("wraps backend errors generically, keeps the cause, and emits a failure event", async () => {
    const cause = new Error("disk path /secret/location unavailable");
    const { guard, failed } = setup({ store: failingStore({ write: cause }) });

    const error = await guard
      .write({ namespace: "n", key: "k" }, "v")
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(MemoryAccessError);
    expect((error as MemoryAccessError).code).toBe("MEMORY_BACKEND_FAILED");
    expect((error as Error).message).not.toContain("/secret/location");
    expect((error as Error).cause).toBe(cause);
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ operation: "write", namespace: "n", key: "k", errorName: "Error" });
    expect(JSON.stringify(failed)).not.toContain("/secret/location");
  });

  it("handles non-Error rejections from the backend", async () => {
    const { guard, failed } = setup({ store: failingStore({ delete: "plain string" }) });

    expect(await codeOf(guard.delete({ namespace: "n", key: "k" }))).toBe("MEMORY_BACKEND_FAILED");
    expect(failed[0]?.errorName).toBe("UnknownError");
  });

  it("does not wait indefinitely when failure-event subscribers never settle", async () => {
    const bus = new InMemoryEventBus();
    bus.subscribe(MEMORY_ACCESS_DECIDED_EVENT, () => undefined);
    bus.subscribe(MEMORY_ACCESS_FAILED_EVENT, () => new Promise<void>(() => undefined));
    const events: EventBusPort = {
      subscribe: bus.subscribe.bind(bus),
      publish: bus.publish.bind(bus),
      publishIfSubscribed: bus.publishIfSubscribed.bind(bus)
    };
    const { guard } = setup({
      store: failingStore({ read: new Error("backend unavailable") }),
      events,
      auditTimeoutMs: 15
    });

    expect(await codeOf(guard.read({ namespace: "n", key: "k" }))).toBe("MEMORY_BACKEND_FAILED");
  });

  it("does not let a failing failure-event publish mask the backend failure", async () => {
    const bus = new InMemoryEventBus();
    bus.subscribe(MEMORY_ACCESS_DECIDED_EVENT, () => undefined);
    const events: EventBusPort = {
      subscribe: bus.subscribe.bind(bus),
      hasSubscribers: bus.hasSubscribers.bind(bus),
      publish: async (type, payload) => {
        if (type === MEMORY_ACCESS_FAILED_EVENT) throw new Error("audit sink down");
        await bus.publish(type, payload);
      },
      publishIfSubscribed: (type, payload) => bus.publishIfSubscribed(type, payload)
    };
    const { guard } = setup({ store: failingStore({ read: new Error("down") }), events });

    expect(await codeOf(guard.read({ namespace: "n", key: "k" }))).toBe("MEMORY_BACKEND_FAILED");
  });

  it.each([
    ["a non-string value", { not: "a string" }],
    ["undefined", undefined],
    ["invalid JSON", "{not json"]
  ])("treats %s from the backing store as backend corruption", async (_label, stored) => {
    const store: MemoryPort = {
      read: async () => stored,
      write: async () => undefined,
      delete: async () => undefined
    };
    const { guard, failed } = setup({ store });

    expect(await codeOf(guard.read({ namespace: "n", key: "k" }))).toBe("MEMORY_BACKEND_FAILED");
    expect(failed).toHaveLength(1);
  });
});


const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const deadlineAddress = { namespace: "n", key: "k" };

describe("GuardedMemoryPort — deadlines", () => {
  it("denies a policy that never settles without calling the store", async () => {
    const store = new InMemoryMemoryStore();
    const write = vi.spyOn(store, "write");
    const policy: PolicyEngine = { evaluate: () => new Promise(() => undefined) };
    const { guard, decided } = setup({ store, policy, policyTimeoutMs: 20 });
    expect(await codeOf(guard.write(deadlineAddress, "v"))).toBe("MEMORY_ACCESS_DENIED");
    expect(write).not.toHaveBeenCalled();
    expect(decided[0]).toMatchObject({ decision: "deny", reason: "Policy evaluation timed out." });
  });

  it("never applies a late allow decision after the policy deadline and capability revocation", async () => {
    let resolvePolicy!: (decision: { effect: "allow"; reason: string }) => void;
    const policy: PolicyEngine = {
      evaluate: () => new Promise((resolve) => { resolvePolicy = resolve; })
    };
    const store = new InMemoryMemoryStore();
    const write = vi.spyOn(store, "write");
    const { guard, decided } = setup({ store, policy, policyTimeoutMs: 10 });

    const operation = guard.write(deadlineAddress, "must-not-persist");
    expect(await codeOf(operation)).toBe("MEMORY_ACCESS_DENIED");
    let drained = false;
    const revocation = revokeGuardedMemoryPort(guard).then(() => { drained = true; });
    await Promise.resolve();
    expect(drained).toBe(false);

    resolvePolicy({ effect: "allow", reason: "late allow must be ignored" });
    await revocation;
    expect(drained).toBe(true);
    await Promise.resolve();

    expect(write).not.toHaveBeenCalled();
    expect(decided[0]).toMatchObject({
      decision: "deny",
      reason: "Policy evaluation timed out."
    });
    expect(await codeOf(guard.write(deadlineAddress, "after-revocation"))).toBe("MEMORY_CAPABILITY_REVOKED");
    expect(write).not.toHaveBeenCalled();
  });

  it("keeps a timed-out audit callback in the capability drain until it settles", async () => {
    let releaseAudit!: () => void;
    let markAuditStarted!: () => void;
    const auditStarted = new Promise<void>((resolve) => { markAuditStarted = resolve; });
    const bus = new InMemoryEventBus();
    bus.subscribe(MEMORY_ACCESS_DECIDED_EVENT, async () => {
      markAuditStarted();
      await new Promise<void>((resolve) => { releaseAudit = resolve; });
    });
    const { guard } = setup({ events: bus, auditTimeoutMs: 5 });

    expect(await codeOf(guard.write(deadlineAddress, "v"))).toBe("MEMORY_AUDIT_UNAVAILABLE");
    await auditStarted;
    let drained = false;
    const revocation = revokeGuardedMemoryPort(guard).then(() => { drained = true; });
    await Promise.resolve();
    expect(drained).toBe(false);

    releaseAudit();
    await revocation;
    expect(drained).toBe(true);
  });

  it("applies the policy deadline to reads and deletes", async () => {
    const policy: PolicyEngine = { evaluate: () => new Promise(() => undefined) };
    const { guard } = setup({ policy, policyTimeoutMs: 15 });
    expect(await codeOf(guard.read(deadlineAddress))).toBe("MEMORY_ACCESS_DENIED");
    expect(await codeOf(guard.delete(deadlineAddress))).toBe("MEMORY_ACCESS_DENIED");
  });

  it("allows a policy that resolves before its deadline", async () => {
    const policy: PolicyEngine = { evaluate: async () => {
      await sleep(5); return { effect: "allow", reason: "in time" };
    } };
    const { guard } = setup({ policy, policyTimeoutMs: 500 });
    await guard.write(deadlineAddress, "v");
    expect(await guard.read(deadlineAddress)).toBe("v");
  });

  it("consumes a policy rejection after its deadline", async () => {
    const unhandled: unknown[] = [];
    const listener = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", listener);
    try {
      const policy: PolicyEngine = { evaluate: async () => {
        await sleep(40); throw new Error("late policy rejection");
      } };
      const { guard } = setup({ policy, policyTimeoutMs: 5 });
      expect(await codeOf(guard.read(deadlineAddress))).toBe("MEMORY_ACCESS_DENIED");
      await sleep(80);
      expect(unhandled).toEqual([]);
    } finally { process.off("unhandledRejection", listener); }
  });

  it("refuses an allowed operation when audit never settles", async () => {
    const store = new InMemoryMemoryStore();
    const write = vi.spyOn(store, "write");
    const bus = new InMemoryEventBus();
    bus.subscribe(MEMORY_ACCESS_DECIDED_EVENT, () => new Promise<void>(() => undefined));
    const { guard } = setup({ store, events: bus, auditTimeoutMs: 15 });
    expect(await codeOf(guard.write(deadlineAddress, "v"))).toBe("MEMORY_AUDIT_UNAVAILABLE");
    expect(write).not.toHaveBeenCalled();
  });

  it("keeps a denial as denial when audit never settles", async () => {
    const bus = new InMemoryEventBus();
    bus.subscribe(MEMORY_ACCESS_DECIDED_EVENT, () => new Promise<void>(() => undefined));
    const { guard } = setup({ policy: new DefaultDenyPolicyEngine(), events: bus, auditTimeoutMs: 15 });
    expect(await codeOf(guard.read(deadlineAddress))).toBe("MEMORY_ACCESS_DENIED");
  });

  it("allows a slow audit handler to finish after refusing the operation", async () => {
    const recorded: string[] = [];
    const bus = new InMemoryEventBus();
    bus.subscribe<MemoryAccessDecidedEvent>(MEMORY_ACCESS_DECIDED_EVENT, async (event) => {
      await sleep(35); recorded.push(event.payload.operation);
    });
    const { guard, memoryStore } = setup({ events: bus, auditTimeoutMs: 5 });
    expect(await codeOf(guard.write(deadlineAddress, "v"))).toBe("MEMORY_AUDIT_UNAVAILABLE");
    await sleep(60);
    expect(recorded).toEqual(["write"]);
    expect(memoryStore.size).toBe(0);
  });

  it("consumes an audit handler rejection after its deadline", async () => {
    const unhandled: unknown[] = [];
    const listener = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", listener);
    try {
      const bus = new InMemoryEventBus();
      bus.subscribe(MEMORY_ACCESS_DECIDED_EVENT, async () => {
        await sleep(40); throw new Error("late audit rejection");
      });
      const { guard, memoryStore } = setup({ events: bus, auditTimeoutMs: 5 });
      expect(await codeOf(guard.write(deadlineAddress, "v"))).toBe("MEMORY_AUDIT_UNAVAILABLE");
      await sleep(80);
      expect(unhandled).toEqual([]);
      expect(memoryStore.size).toBe(0);
    } finally { process.off("unhandledRejection", listener); }
  });

  it("clears deadline timers after successful operations", async () => {
    vi.useFakeTimers();
    try {
      const { guard } = setup();
      await guard.write(deadlineAddress, 1);
      await guard.read(deadlineAddress);
      await guard.delete(deadlineAddress);
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it.each(["policyTimeoutMs", "auditTimeoutMs"] as const)("validates %s", (option) => {
    const build = (value: unknown) => new GuardedMemoryPort({
      store: new InMemoryMemoryStore(), policy: allowAll, audit: createAuditPort(new InMemoryEventBus()),
      scope: scopeA, [option]: value
    } as never);
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2_147_483_648, "5"]) {
      expect(() => build(bad)).toThrow(TypeError);
    }
    expect(() => build(undefined)).not.toThrow();
    expect(() => build(null)).not.toThrow();
    expect(() => build(1)).not.toThrow();
    expect(() => build(2_147_483_647)).not.toThrow();
  });
});

describe("GuardedMemoryPort — construction", () => {
  const base = () => ({
    store: new InMemoryMemoryStore(),
    policy: allowAll,
    audit: createAuditPort(new InMemoryEventBus()),
    scope: scopeA
  });

  it.each([
    ["empty tenantId", { ...scopeA, tenantId: "" }],
    ["blank actorId", { ...scopeA, actorId: "  " }],
    ["control character in moduleId", { ...scopeA, moduleId: "m\u0000" }],
    ["over-long tenantId", { ...scopeA, tenantId: "t".repeat(129) }],
    ["non-string tenantId", { ...scopeA, tenantId: 1 as unknown as string }]
  ])("rejects an invalid scope (%s)", (_label, scope) => {
    let caught: unknown;
    try {
      new GuardedMemoryPort({ ...base(), scope });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(MemoryAccessError);
    expect((caught as MemoryAccessError).code).toBe("MEMORY_INVALID_SCOPE");
  });

  it("rejects a missing scope", () => {
    expect(() => new GuardedMemoryPort({ ...base(), scope: undefined as never })).toThrow(MemoryAccessError);
  });

  it("rejects missing or malformed dependencies", () => {
    expect(() => new GuardedMemoryPort({ ...base(), store: {} as never })).toThrow(TypeError);
    expect(() => new GuardedMemoryPort({ ...base(), policy: {} as never })).toThrow(TypeError);
    expect(() => new GuardedMemoryPort({ ...base(), audit: {} as never })).toThrow(TypeError);
    expect(() => new GuardedMemoryPort({ ...base(), audit: new InMemoryEventBus() as never })).toThrow(TypeError);
    expect(() => new GuardedMemoryPort(undefined as never)).toThrow(TypeError);
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects maxValueBytes = %s",
    (maxValueBytes) => {
      expect(() => new GuardedMemoryPort({ ...base(), maxValueBytes })).toThrow(TypeError);
    }
  );

  it("rejects accessor-backed option records without invoking getters", () => {
    let storeReads = 0;
    let policyReads = 0;
    let auditReads = 0;
    const store = new InMemoryMemoryStore();
    const policy = allowAll;
    const events = new InMemoryEventBus();
    events.subscribe(MEMORY_ACCESS_DECIDED_EVENT, () => undefined);
    const audit = createAuditPort(events);
    const options = {
      get store() {
        storeReads += 1;
        return storeReads === 1 ? store : ({} as MemoryPort);
      },
      get policy() {
        policyReads += 1;
        return policyReads === 1 ? policy : ({} as PolicyEngine);
      },
      get audit() {
        auditReads += 1;
        return auditReads === 1 ? audit : ({} as MemoryAuditPort);
      },
      scope: scopeA
    } as GuardedMemoryPortOptions;

    expect(() => new GuardedMemoryPort(options)).toThrow(TypeError);
    expect(storeReads).toBe(0);
    expect(policyReads).toBe(0);
    expect(auditReads).toBe(0);
    expect(store.size).toBe(0);
  });

  it("freezes the shared prototype so guarded methods cannot be replaced", async () => {
    const { guard } = setup();

    expect(Object.isFrozen(GuardedMemoryPort.prototype)).toBe(true);
    expect(Reflect.set(GuardedMemoryPort.prototype, "write", async () => undefined)).toBe(false);
    await expect(guard.write({ namespace: "n", key: "k" }, "still guarded")).resolves.toBeUndefined();
  });

  it("keeps capability internals private and prevents instance method replacement", async () => {
    const { guard } = setup();
    const exposed = guard as unknown as Record<string, unknown>;

    expect(Object.isFrozen(guard)).toBe(true);
    expect(Reflect.ownKeys(guard)).toEqual([]);
    expect("store" in exposed).toBe(false);
    expect("policy" in exposed).toBe(false);
    expect("audit" in exposed).toBe(false);
    expect(Reflect.set(exposed, "store", new InMemoryMemoryStore())).toBe(false);
    expect(Reflect.set(exposed, "write", async () => undefined)).toBe(false);
    await expect(guard.write({ namespace: "n", key: "k" }, "still guarded")).resolves.toBeUndefined();
  });

  it("snapshots the scope so later mutation of the caller's object has no effect", async () => {
    const mutable = { ...scopeA };
    const store = new InMemoryMemoryStore();
    const events = new InMemoryEventBus();
    events.subscribe(MEMORY_ACCESS_DECIDED_EVENT, () => undefined);
    const guard = new GuardedMemoryPort({ ...base(), store, audit: createAuditPort(events), scope: mutable });

    mutable.tenantId = "tenant-b";
    await guard.write({ namespace: "n", key: "k" }, 1);

    expect(store.addresses()[0]?.namespace.startsWith("tenant-a/")).toBe(true);
  });

  it("rejects accessor-backed scope records without invoking getters", () => {
    let tenantReads = 0;
    const scope = {
      get tenantId() {
        tenantReads += 1;
        return tenantReads === 1 ? "tenant-a" : "invalid\\ntenant";
      },
      actorId: "actor-1",
      moduleId: "module-x"
    } as MemoryScope;
    const store = new InMemoryMemoryStore();
    const events = new InMemoryEventBus();
    events.subscribe(MEMORY_ACCESS_DECIDED_EVENT, () => undefined);
    expect(() => new GuardedMemoryPort({
      ...base(),
      store,
      audit: createAuditPort(events),
      scope
    })).toThrowError(expect.objectContaining({ code: "MEMORY_INVALID_SCOPE" }));

    expect(tenantReads).toBe(0);
    expect(store.size).toBe(0);
  });
});

describe("GuardedMemoryPort — Core Engine integration", () => {
  it("is usable as the module memory capability under a real policy", async () => {
    const store = new InMemoryMemoryStore();
    const publicEvents = new InMemoryEventBus();
    const auditBus = new InMemoryEventBus();
    const publicAuditSpy = vi.fn();
    publicEvents.subscribe(MEMORY_ACCESS_DECIDED_EVENT, publicAuditSpy);
    auditBus.subscribe(MEMORY_ACCESS_DECIDED_EVENT, () => undefined);
    const policy: PolicyEngine = {
      evaluate: async (request) =>
        request.action === "memory.write" || request.action === "memory.read"
          ? { effect: "allow", reason: "module memory permitted" }
          : { effect: "deny", reason: "not permitted" }
    };
    const engine = new CoreEngine({
      events: publicEvents,
      policy,
      memory: (moduleId) =>
        new GuardedMemoryPort({
          store,
          policy,
          audit: createAuditPort(auditBus),
          scope: { ...scopeA, moduleId }
        })
    });
    const observed: unknown[] = [];

    engine.register({
      id: "notes",
      version: "1.0.0",
      initialize: async (context) => {
        await context.memory?.write({ namespace: "notes", key: "greeting" }, { text: "hello" });
      },
      start: async (context) => {
        observed.push(await context.memory?.read({ namespace: "notes", key: "greeting" }));
        observed.push(await codeOf(context.memory!.delete({ namespace: "notes", key: "greeting" })));
      }
    });

    await engine.initialize();
    await engine.start();
    await engine.stop();

    expect(observed).toEqual([{ text: "hello" }, "MEMORY_ACCESS_DENIED"]);
    expect(publicAuditSpy).not.toHaveBeenCalled();
  });
});


describe("GuardedMemoryPort policy decision trust boundary", () => {
  it("rejects accessor-backed policy decisions without invoking getters or touching the store", async () => {
    let getterCalls = 0;
    const decision = Object.defineProperties({}, {
      effect: {
        enumerable: true,
        get() {
          getterCalls += 1;
          return "allow";
        }
      },
      reason: {
        enumerable: true,
        get() {
          getterCalls += 1;
          return "hostile allow";
        }
      }
    });
    const store: MemoryPort = {
      read: vi.fn(async () => null),
      write: vi.fn(async () => undefined),
      delete: vi.fn(async () => undefined)
    };
    const policy: PolicyEngine = { evaluate: async () => decision as never };
    const { guard, decided } = setup({ store, policy });

    expect(await codeOf(guard.write({ namespace: "n", key: "k" }, "v")))
      .toBe("MEMORY_ACCESS_DENIED");
    expect(getterCalls).toBe(0);
    expect(store.write).not.toHaveBeenCalled();
    expect(decided).toHaveLength(1);
    expect(decided[0]?.decision).toBe("deny");
  });

  it("rejects a cyclic Proxy prototype chain when capturing backing-store methods", () => {
    const target = {};
    let cyclic!: MemoryPort;
    cyclic = new Proxy(target, { getPrototypeOf: () => cyclic }) as MemoryPort;
    expect(() => setup({ store: cyclic })).toThrow(/stable data methods/i);
  });

  it("fails closed on hostile decision Proxy reflection and unexpected own keys", async () => {
    const hostile = new Proxy(
      { effect: "allow", reason: "must not pass" },
      {
        getPrototypeOf() {
          throw new Error("hostile prototype trap");
        }
      }
    );
    const symbolDecision = Object.assign(
      { effect: "allow", reason: "unexpected symbol" },
      { [Symbol("extra")]: true }
    );

    for (const result of [hostile, symbolDecision]) {
      const store: MemoryPort = {
        read: vi.fn(async () => null),
        write: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      };
      const policy: PolicyEngine = { evaluate: async () => result as never };
      const { guard, decided } = setup({ store, policy });

      expect(await codeOf(guard.write({ namespace: "n", key: "k" }, "v")))
        .toBe("MEMORY_ACCESS_DENIED");
      expect(store.write).not.toHaveBeenCalled();
      expect(decided[0]?.decision).toBe("deny");
    }
  });
});


describe("GuardedMemoryPort memory value snapshot boundary", () => {
  it("rejects accessor values without invoking getters or calling policy/backend", async () => {
    let getterCalls = 0;
    const value = Object.defineProperty({}, "secret", {
      enumerable: true,
      get() {
        getterCalls += 1;
        return "should never be read";
      }
    });
    const evaluate = vi.fn(async () => ({ effect: "allow" as const, reason: "allow" }));
    const store: MemoryPort = {
      read: vi.fn(async () => null),
      write: vi.fn(async () => undefined),
      delete: vi.fn(async () => undefined)
    };
    const { guard } = setup({ store, policy: { evaluate } });

    expect(await codeOf(guard.write({ namespace: "n", key: "k" }, value)))
      .toBe("MEMORY_INVALID_VALUE");
    expect(getterCalls).toBe(0);
    expect(evaluate).not.toHaveBeenCalled();
    expect(store.write).not.toHaveBeenCalled();
  });

  it("rejects hostile Proxies and executable toJSON hooks before serialization", async () => {
    let trapCalls = 0;
    let toJSONCalls = 0;
    const hostile = new Proxy({}, {
      getPrototypeOf() {
        trapCalls += 1;
        throw new Error("hostile value proxy");
      }
    });
    const executable = {
      toJSON() {
        toJSONCalls += 1;
        return { effect: "allow" };
      }
    };
    const { guard } = setup();

    expect(await codeOf(guard.write({ namespace: "n", key: "proxy" }, hostile)))
      .toBe("MEMORY_INVALID_VALUE");
    expect(await codeOf(guard.write({ namespace: "n", key: "json" }, executable)))
      .toBe("MEMORY_INVALID_VALUE");
    expect(trapCalls).toBeGreaterThan(0);
    expect(toJSONCalls).toBe(0);
  });
});


describe("GuardedMemoryPort — bounded backing-store reads", () => {
  it("rejects a stored string that exceeds the configured byte limit before parsing", async () => {
    const read = vi.fn(async () => JSON.stringify("x".repeat(128)));
    const store: MemoryPort = {
      read,
      write: async () => undefined,
      delete: async () => undefined
    };
    const { guard, failed } = setup({ store, maxValueBytes: 64 });

    expect(await codeOf(guard.read({ namespace: "n", key: "oversized" })))
      .toBe("MEMORY_BACKEND_FAILED");
    expect(read).toHaveBeenCalledTimes(1);
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ operation: "read", errorName: "TypeError" });
  });

  it("rejects valid JSON that exceeds the structured-data depth bound", async () => {
    let stored = "null";
    for (let depth = 0; depth < 34; depth += 1) {
      stored = `{"nested":${stored}}`;
    }
    const store: MemoryPort = {
      read: async () => stored,
      write: async () => undefined,
      delete: async () => undefined
    };
    const { guard, failed } = setup({ store });

    expect(await codeOf(guard.read({ namespace: "n", key: "deep" })))
      .toBe("MEMORY_BACKEND_FAILED");
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ operation: "read", errorName: "TypeError" });
  });
});
