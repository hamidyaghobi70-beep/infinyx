import { describe, expect, it, vi } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";

describe("CoreEngine", () => {
  it("rejects event bus adapters without an explicit drain capability", () => {
    const incompleteEventBus = {
      subscribe: () => () => undefined,
      publish: async () => undefined
    };
    expect(() => new CoreEngine({ events: incompleteEventBus as never }))
      .toThrow(/missing a required method/i);
  });

  it("shuts down the policy runtime during startup rollback", async () => {
    const shutdown = vi.fn(async () => undefined);
    const engine = new CoreEngine({
      policy: {
        evaluate: async () => ({ effect: "allow" as const, reason: "test" }),
        shutdown
      }
    });
    engine.register({
      id: "startup-failure",
      version: "1.0.0",
      start: () => { throw new Error("startup failure"); }
    });

    await engine.initialize();
    await expect(engine.start()).rejects.toThrow(/module startup failed/i);
    expect(shutdown).toHaveBeenCalledOnce();
    expect(engine.state).toBe("failed");
  });

  it("drains event deliveries before module cleanup during startup rollback", async () => {
    const engine = new CoreEngine({
      policyShutdownTimeoutMs: 10,
      protectedOperationDrainTimeoutMs: 10
    });
    let release!: () => void;
    let started!: () => void;
    const began = new Promise<void>((resolve) => { started = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const cleanup = vi.fn();
    engine.events.subscribe("startup.rollback", async () => {
      started();
      await gate;
    });
    engine.register({
      id: "rollback-worker",
      version: "1.0.0",
      start: async (context) => {
        void context.events.publish("startup.rollback", {});
        await began;
        throw new Error("startup failed after dispatch");
      },
      stop: cleanup
    });
    await engine.initialize();

    await expect(engine.start()).rejects.toThrow(/startup and rollback failed/i);
    expect(engine.state).toBe("unresolved");
    expect(cleanup).not.toHaveBeenCalled();

    release();
    await engine.stop();
    expect(cleanup).toHaveBeenCalledOnce();
    expect(engine.state).toBe("stopped");
  });


  it("marks shutdown unresolved while admitted event handlers remain active", async () => {
    const engine = new CoreEngine({
      policyShutdownTimeoutMs: 10,
      protectedOperationDrainTimeoutMs: 10
    });
    let release!: () => void;
    let started!: () => void;
    const began = new Promise<void>((resolve) => { started = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const cleanup = vi.fn();
    engine.events.subscribe("shutdown.event", async () => {
      started();
      await gate;
    });
    engine.register({ id: "event-worker", version: "1.0.0", stop: cleanup });
    await engine.initialize();
    await engine.start();

    const publication = engine.events.publish("shutdown.event", {});
    await began;
    await expect(engine.stop()).rejects.toMatchObject({
      code: "EVENT_DISPATCH_DRAIN_TIMEOUT"
    });
    expect(engine.state).toBe("unresolved");
    expect(cleanup).not.toHaveBeenCalled();
    await expect(engine.events.publish("shutdown.event", {})).rejects.toThrow(/closed/i);

    release();
    await publication;
    await engine.stop();
    expect(cleanup).toHaveBeenCalledOnce();
    expect(engine.state).toBe("stopped");
  });


  it("initializes and starts modules in dependency order, then stops in reverse", async () => {
    const engine = new CoreEngine();
    const calls: string[] = [];

    engine.register({
      id: "api",
      version: "1.0.0",
      dependencies: ["platform"],
      initialize: () => { calls.push("initialize:api"); },
      start: () => { calls.push("start:api"); },
      stop: () => { calls.push("stop:api"); }
    });
    engine.register({
      id: "platform",
      version: "1.0.0",
      initialize: () => { calls.push("initialize:platform"); },
      start: () => { calls.push("start:platform"); },
      stop: () => { calls.push("stop:platform"); }
    });

    await engine.initialize();
    expect(engine.state).toBe("initialized");
    await engine.start();
    expect(engine.state).toBe("running");
    await engine.stop();

    expect(engine.state).toBe("stopped");
    expect(calls).toEqual([
      "initialize:platform",
      "initialize:api",
      "start:platform",
      "start:api",
      "stop:api",
      "stop:platform"
    ]);
  });

  it("rolls back initialized modules when a module fails to start", async () => {
    const engine = new CoreEngine();
    const stopped: string[] = [];
    engine.register({
      id: "platform",
      version: "1.0.0",
      stop: () => { stopped.push("platform"); }
    });
    engine.register({
      id: "worker",
      version: "1.0.0",
      dependencies: ["platform"],
      start: () => { throw new Error("startup failure"); },
      stop: () => { stopped.push("worker"); }
    });

    await engine.initialize();
    await expect(engine.start()).rejects.toThrow(/startup failed/i);
    expect(engine.state).toBe("failed");
    expect(stopped).toEqual(["worker", "platform"]);
  });

  it("cleans up a module whose initialization fails after partial setup", async () => {
    const engine = new CoreEngine();
    const stopped: string[] = [];
    engine.register({
      id: "platform",
      version: "1.0.0",
      stop: () => { stopped.push("platform"); }
    });
    engine.register({
      id: "broken",
      version: "1.0.0",
      dependencies: ["platform"],
      initialize: () => { throw new Error("partial initialization failure"); },
      stop: () => { stopped.push("broken"); }
    });

    await expect(engine.initialize()).rejects.toThrow(/initialization failed/i);
    expect(stopped).toEqual(["broken", "platform"]);
    expect(engine.getModuleStates().get("broken")).toBe("failed");
  });

  it("does not deadlock when a module cleanup attempts a re-entrant stop", async () => {
    const engine = new CoreEngine();
    engine.register({
      id: "worker",
      version: "1.0.0",
      stop: async () => {
        await expect(engine.stop()).rejects.toThrow(/re-entrant stop/i);
      }
    });

    await engine.initialize();
    await engine.stop();

    expect(engine.state).toBe("stopped");
    expect(engine.getModuleStates().get("worker")).toBe("stopped");
  });

  it("shares the exact stop promise between independent consumers", async () => {
    const engine = new CoreEngine();
    let releaseCleanup!: () => void;
    const cleanupGate = new Promise<void>((resolve) => { releaseCleanup = resolve; });
    let cleanupCalls = 0;

    engine.register({
      id: "worker",
      version: "1.0.0",
      stop: async () => {
        cleanupCalls += 1;
        await cleanupGate;
      }
    });

    await engine.initialize();
    const promiseA = engine.stop();
    const promiseB = engine.stop();

    expect(promiseA).toBe(promiseB);
    releaseCleanup();
    await Promise.all([promiseA, promiseB]);

    expect(cleanupCalls).toBe(1);
    expect(engine.state).toBe("stopped");
  });

  it("keeps a timer created inside an active cleanup hook in the re-entrant context", async () => {
    const engine = new CoreEngine();
    let reentrantRejected = false;

    engine.register({
      id: "worker",
      version: "1.0.0",
      stop: async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        await expect(engine.stop()).rejects.toThrow(/re-entrant stop/i);
        reentrantRejected = true;
      }
    });

    await engine.initialize();
    await engine.stop();

    expect(reentrantRejected).toBe(true);
    expect(engine.state).toBe("stopped");
  });

  it("allows a timer callback after its cleanup hook settles to join the active shutdown", async () => {
    const engine = new CoreEngine();
    let releaseBlocker!: () => void;
    const blockerGate = new Promise<void>((resolve) => { releaseBlocker = resolve; });
    let detachedStop: Promise<void> | undefined;
    let observedTimer!: () => void;
    const timerObserved = new Promise<void>((resolve) => { observedTimer = resolve; });
    let blockerCalls = 0;
    let timerHookCalls = 0;

    // Cleanup is reverse registration order: timer hook first, blocker second.
    engine.register({
      id: "blocker",
      version: "1.0.0",
      stop: async () => {
        blockerCalls += 1;
        await blockerGate;
      }
    });
    engine.register({
      id: "timer",
      version: "1.0.0",
      stop: () => {
        timerHookCalls += 1;
        setTimeout(() => {
          detachedStop = engine.stop();
          observedTimer();
        }, 0);
      }
    });

    await engine.initialize();
    const shutdown = engine.stop();
    await timerObserved;

    expect(detachedStop).toBe(shutdown);
    releaseBlocker();
    await shutdown;

    expect(timerHookCalls).toBe(1);
    expect(blockerCalls).toBe(1);
    expect(engine.state).toBe("stopped");
  });

  it("retries only failed cleanup hooks after an explicit stop call", async () => {
    const engine = new CoreEngine();
    const calls = { stable: 0, flaky: 0 };
    engine.register({
      id: "stable",
      version: "1.0.0",
      stop: () => { calls.stable += 1; }
    });
    engine.register({
      id: "flaky",
      version: "1.0.0",
      stop: () => {
        calls.flaky += 1;
        if (calls.flaky === 1) throw new Error("temporary cleanup failure");
      }
    });

    await engine.initialize();
    await expect(engine.stop()).rejects.toThrow(/failed to stop/i);
    expect(calls).toEqual({ stable: 1, flaky: 1 });
    expect(engine.getModuleStates().get("stable")).toBe("stopped");
    expect(engine.getModuleStates().get("flaky")).toBe("failed");

    await engine.stop();

    expect(calls).toEqual({ stable: 1, flaky: 2 });
    expect(engine.getModuleStates().get("flaky")).toBe("stopped");
    expect(engine.state).toBe("stopped");
  });

  it("marks shutdown unresolved on handler drain timeout and retries after the handler settles", async () => {
    const engine = new CoreEngine({ protectedOperationDrainTimeoutMs: 5, policy: { evaluate: async () => ({ effect: "allow" as const, reason: "test" }) } });
    let release!: () => void;
    let handlerStarted!: () => void;
    const started = new Promise<void>((resolve) => { handlerStarted = resolve; });
    const cleanup = vi.fn();
    const operation = engine.registerProtectedOperation({
      id: "drain-timeout", action: "record.write", resource: "record:timeout",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async () => { handlerStarted(); await new Promise<void>((resolve) => { release = resolve; }); return "done"; }
    });
    engine.register({ id: "cleanup-probe", version: "1.0.0", stop: cleanup });
    await engine.initialize();
    await engine.start();
    const pending = engine.protectedOperations.execute(operation, { actorId: "timeout-test" }, "input");
    await started;

    await expect(engine.stop()).rejects.toMatchObject({ code: "PROTECTED_OPERATION_DRAIN_TIMEOUT" });
    expect(engine.state).toBe("unresolved");
    expect(cleanup).not.toHaveBeenCalled();

    release();
    expect(await pending).toEqual({ status: "executed", value: "done" });
    await engine.stop();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(engine.state).toBe("stopped");
  });

  it("drains concurrent handlers independently and keeps cleanup blocked until all settle", async () => {
    const engine = new CoreEngine({
      protectedOperationDrainTimeoutMs: 20,
      policy: { evaluate: async () => ({ effect: "allow" as const, reason: "test" }) }
    });
    const started: Array<() => void> = [];
    const gates: Array<() => void> = [];
    const startPromises = [0, 1].map(() => new Promise<void>((resolve) => { started.push(resolve); }));
    const cleanup = vi.fn();
    const handles = [0, 1].map((index) => engine.registerProtectedOperation({
      id: `concurrent-${index}`,
      action: "record.write",
      resource: `record:${index}`,
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async () => {
        started[index]();
        await new Promise<void>((resolve) => { gates[index] = resolve; });
        return index;
      }
    }));
    engine.register({ id: "cleanup-probe", version: "1.0.0", stop: cleanup });

    await engine.initialize();
    await engine.start();
    const executions = handles.map((handle, index) => engine.protectedOperations.execute(
      handle,
      { actorId: `concurrent-caller-${index}` },
      "input"
    ));
    await Promise.all(startPromises);

    gates[0]();
    expect(await executions[0]).toEqual({ status: "executed", value: 0 });
    expect(cleanup).not.toHaveBeenCalled();

    await expect(engine.stop()).rejects.toMatchObject({
      code: "PROTECTED_OPERATION_DRAIN_TIMEOUT"
    });
    expect(engine.state).toBe("unresolved");
    expect(cleanup).not.toHaveBeenCalled();

    gates[1]();
    expect(await executions[1]).toEqual({ status: "executed", value: 1 });
    await engine.stop();

    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(engine.state).toBe("stopped");
  });

  it("does not authorize actions without an explicit policy", async () => {
    const engine = new CoreEngine();
    const decision = await engine.policy.evaluate({
      actorId: "system",
      action: "tool.execute",
      resource: "tool:example"
    });

    expect(decision.effect).toBe("deny");
  });

  it("prevents registration after initialization", async () => {
    const engine = new CoreEngine();
    await engine.initialize();

    expect(() => engine.register({ id: "late", version: "1.0.0" }))
      .toThrow(/only be registered before initialization/);
  });
});


describe("multi-level dependency cleanup retry", () => {
  it("preserves dependencies after a leaf cleanup failure and retries in dependent-first order", async () => {
    const engine = new CoreEngine();
    const calls: string[] = [];
    let leafAttempts = 0;

    engine.register({
      id: "foundation",
      version: "1.0.0",
      stop: () => { calls.push("foundation"); }
    });
    engine.register({
      id: "service",
      version: "1.0.0",
      dependencies: ["foundation"],
      stop: () => { calls.push("service"); }
    });
    engine.register({
      id: "worker",
      version: "1.0.0",
      dependencies: ["service"],
      stop: () => {
        leafAttempts += 1;
        calls.push("worker:" + leafAttempts);
        if (leafAttempts === 1) throw new Error("temporary leaf cleanup failure");
      }
    });

    await engine.initialize();
    await expect(engine.stop()).rejects.toThrow(/failed to stop/i);

    // A failed dependent blocks cleanup of every dependency below it.
    expect(calls).toEqual(["worker:1"]);
    expect(engine.getModuleStates().get("foundation")).toBe("initialized");
    expect(engine.getModuleStates().get("service")).toBe("initialized");
    expect(engine.getModuleStates().get("worker")).toBe("failed");

    // Retry starts at the failed leaf, then proceeds toward its dependencies.
    await engine.stop();
    expect(calls).toEqual(["worker:1", "worker:2", "service", "foundation"]);
    expect(engine.getModuleStates().get("worker")).toBe("stopped");
    expect(engine.getModuleStates().get("service")).toBe("stopped");
    expect(engine.getModuleStates().get("foundation")).toBe("stopped");
    expect(engine.state).toBe("stopped");

    // A further stop is idempotent; successful cleanup hooks never rerun.
    await engine.stop();
    expect(calls).toEqual(["worker:1", "worker:2", "service", "foundation"]);
  });
});


describe("CoreEngine guarded memory composition", () => {
  it("rejects a raw MemoryPort supplied as a module memory capability", async () => {
    const { InMemoryMemoryStore } = await import("../../src/core/in-memory-memory-store.js");
    const raw = new InMemoryMemoryStore();
    const engine = new CoreEngine({
      memory: (() => raw) as unknown as (moduleId: string) => import("../../src/core/guarded-memory-port.js").GuardedMemoryPort
    });
    engine.register({
      id: "worker",
      version: "1.0.0",
      initialize: () => undefined
    });

    await expect(engine.initialize()).rejects.toMatchObject({
      code: "MODULE_INITIALIZATION_FAILED",
      cause: expect.objectContaining({ code: "INVALID_MEMORY_CAPABILITY" })
    });
  });

  it("creates and reuses a guarded memory capability bound to each module", async () => {
    const { GuardedMemoryPort } = await import("../../src/core/guarded-memory-port.js");
    const { InMemoryMemoryStore } = await import("../../src/core/in-memory-memory-store.js");
    const { DefaultDenyPolicyEngine } = await import("../../src/core/default-policy-engine.js");
    const store = new InMemoryMemoryStore();
    const audit = { publishDecision: async () => true, publishFailure: async () => undefined };
    const issued: string[] = [];
    const engine = new CoreEngine({
      memory: (moduleId) => {
        issued.push(moduleId);
        return new GuardedMemoryPort({
          store,
          policy: new DefaultDenyPolicyEngine(),
          audit,
          scope: { tenantId: "tenant", actorId: "actor", moduleId }
        });
      }
    });
    let first: unknown;
    let second: unknown;
    engine.register({
      id: "alpha",
      version: "1.0.0",
      initialize: (context) => { first = context.memory; }
    });
    engine.register({
      id: "beta",
      version: "1.0.0",
      initialize: (context) => { second = context.memory; }
    });

    await engine.initialize();
    expect(issued).toEqual(["alpha", "beta"]);
    expect(first).toBeInstanceOf(GuardedMemoryPort);
    expect(second).toBeInstanceOf(GuardedMemoryPort);
    expect(first).not.toBe(second);
  });
});

describe("CoreEngine constructor options trust boundary", () => {
  it("rejects Proxy options before invoking reflection traps", () => {
    let trapCalls = 0;
    const trap = () => {
      trapCalls += 1;
      throw new Error("Options Proxy trap must not execute");
    };
    const options = new Proxy({}, {
      get: trap,
      ownKeys: trap,
      getOwnPropertyDescriptor: trap,
      getPrototypeOf: trap
    });
    expect(() => new CoreEngine(options as never)).toThrow(/plain data object/i);
    expect(trapCalls).toBe(0);

    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    expect(() => new CoreEngine(revoked.proxy as never)).toThrow(/plain data object/i);
  });

  it("rejects accessor-backed and unknown constructor options without invoking getters", () => {
    let getterCalls = 0;
    const accessorOptions = Object.defineProperty({}, "policyTimeoutMs", {
      enumerable: true,
      get() {
        getterCalls += 1;
        return 100;
      }
    });
    const unknownOptions = { unexpected: true };
    expect(() => new CoreEngine(accessorOptions as never)).toThrow(/data properties/i);
    expect(() => new CoreEngine(unknownOptions as never)).toThrow(/unsupported property/i);
    expect(getterCalls).toBe(0);
  });

  it("accepts a frozen plain data options record", () => {
    const options = Object.freeze({ policyTimeoutMs: 100 });
    expect(() => new CoreEngine(options)).not.toThrow();
  });
});

describe("CoreEngine adapter trust boundaries", () => {
  it("rejects proxied event bus adapters before reflection traps", () => {
    let trapCalls = 0;
    const trap = () => {
      trapCalls += 1;
      throw new Error("event bus adapter Proxy trap must not execute");
    };
    const adapter = new Proxy({}, {
      ownKeys: trap,
      getOwnPropertyDescriptor: trap,
      getPrototypeOf: trap
    });
    expect(() => new CoreEngine({ events: adapter as never })).toThrow(/event bus adapter/i);
    expect(trapCalls).toBe(0);
  });

  it("rejects proxied event bus methods and memory factories", () => {
    const proxiedMethod = new Proxy(() => undefined, {
      apply() {
        throw new Error("event bus method Proxy must not execute");
      }
    });
    const adapter = {
      subscribe: proxiedMethod,
      publish: async () => undefined,
      closeAndDrain: async () => undefined
    };
    expect(() => new CoreEngine({ events: adapter as never })).toThrow(/non-Proxy functions/i);

    const incompleteAdapter = {
      subscribe: () => () => undefined,
      publish: async () => undefined
    };
    expect(() => new CoreEngine({ events: incompleteAdapter as never }))
      .toThrow(/missing a required method/i);

    const proxiedFactory = new Proxy(() => undefined, {});
    expect(() => new CoreEngine({ memory: proxiedFactory as never })).toThrow(/memory factory/i);
  });

  it("validates the policy timeout at construction", () => {
    expect(() => new CoreEngine({ policyTimeoutMs: 0 })).toThrow(/policyTimeoutMs/i);
    expect(() => new CoreEngine({ policyTimeoutMs: 2_147_483_648 })).toThrow(/policyTimeoutMs/i);
  });
});

describe("CoreEngine bounded module shutdown", () => {
  it("marks an unsettled stop hook unresolved and retries without invoking it twice", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let stopCalls = 0;
    const engine = new CoreEngine({
      policyShutdownTimeoutMs: 25,
      protectedOperationDrainTimeoutMs: 25
    });
    engine.register({
      id: "slow-worker",
      version: "1.0.0",
      stop: () => {
        stopCalls += 1;
        return gate;
      }
    });
    await engine.initialize();
    await engine.start();

    await expect(engine.stop()).rejects.toMatchObject({ code: "MODULE_STOP_TIMEOUT" });
    expect(engine.state).toBe("unresolved");
    expect(stopCalls).toBe(1);

    release();
    await engine.stop();
    expect(engine.state).toBe("stopped");
    expect(stopCalls).toBe(1);
  });
});

describe("CoreEngine guarded memory shutdown", () => {
  it("revokes module memory immediately and waits for admitted operations before retry", async () => {
    let release!: () => void;
    let markStarted!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    const { GuardedMemoryPort } = await import("../../src/core/guarded-memory-port.js");
    const { MemoryAccessError } = await import("../../src/core/memory-error.js");
    const memory = new GuardedMemoryPort({
      store: {
        read: async () => null,
        write: async () => {
          markStarted();
          await gate;
        },
        delete: async () => undefined
      },
      policy: { evaluate: async () => ({ effect: "allow", reason: "test allow" }) },
      audit: { publishDecision: async () => true, publishFailure: async () => undefined },
      scope: { tenantId: "tenant-1", actorId: "actor-1", moduleId: "memory-worker" }
    });
    const engine = new CoreEngine({
      memory: () => memory,
      policyShutdownTimeoutMs: 20,
      protectedOperationDrainTimeoutMs: 20
    });
    let moduleMemory: typeof memory | undefined;
    engine.register({
      id: "memory-worker",
      version: "1.0.0",
      initialize: (context) => { moduleMemory = context.memory as typeof memory; }
    });
    await engine.initialize();
    await engine.start();

    const pendingWrite = memory.write({ namespace: "notes", key: "one" }, { value: 1 });
    await started;
    await expect(engine.stop()).rejects.toMatchObject({ code: "MODULE_MEMORY_DRAIN_TIMEOUT" });
    expect(engine.state).toBe("unresolved");
    await expect(moduleMemory!.read({ namespace: "notes", key: "one" }))
      .rejects.toBeInstanceOf(MemoryAccessError);

    release();
    await pendingWrite;
    await engine.stop();
    expect(engine.state).toBe("stopped");
  });
});

describe("CoreEngine guarded memory capability identity", () => {
  it("rejects proxied capabilities without invoking their traps", async () => {
    const { GuardedMemoryPort } = await import("../../src/core/guarded-memory-port.js");
    const { InMemoryMemoryStore } = await import("../../src/core/in-memory-memory-store.js");
    const store = new InMemoryMemoryStore();
    const capability = new GuardedMemoryPort({
      store,
      policy: { evaluate: async () => ({ effect: "deny", reason: "deny" }) },
      audit: { publishDecision: async () => true, publishFailure: async () => undefined },
      scope: { tenantId: "tenant", actorId: "actor", moduleId: "worker" }
    });
    let trapCalls = 0;
    const trap = () => {
      trapCalls += 1;
      throw new Error("memory capability Proxy trap must not execute");
    };
    const proxied = new Proxy(capability, {
      get: trap,
      getPrototypeOf: trap
    });
    const engine = new CoreEngine({ memory: () => proxied as never });
    engine.register({
      id: "worker",
      version: "1.0.0",
      initialize: () => undefined
    });
    await expect(engine.initialize()).rejects.toMatchObject({
      code: "MODULE_INITIALIZATION_FAILED",
      cause: expect.objectContaining({ code: "INVALID_MEMORY_CAPABILITY" })
    });
    expect(trapCalls).toBe(0);
  });
});

describe("CoreEngine mis-scoped memory rollback", () => {
  it("revokes a valid capability returned for the wrong module", async () => {
    const { GuardedMemoryPort } = await import("../../src/core/guarded-memory-port.js");
    const { InMemoryMemoryStore } = await import("../../src/core/in-memory-memory-store.js");
    const { MemoryAccessError } = await import("../../src/core/memory-error.js");
    const capability = new GuardedMemoryPort({
      store: new InMemoryMemoryStore(),
      policy: { evaluate: async () => ({ effect: "deny", reason: "deny" }) },
      audit: { publishDecision: async () => true, publishFailure: async () => undefined },
      scope: { tenantId: "tenant", actorId: "actor", moduleId: "wrong-module" }
    });
    const engine = new CoreEngine({ memory: () => capability });
    engine.register({
      id: "worker",
      version: "1.0.0",
      initialize: () => undefined
    });
    await expect(engine.initialize()).rejects.toMatchObject({ code: "MODULE_INITIALIZATION_FAILED" });
    await expect(capability.read({ namespace: "n", key: "k" })).rejects.toBeInstanceOf(MemoryAccessError);
  });
});

describe("CoreEngine memory revocation after stop timeout", () => {
  it("closes a module memory capability when its stop hook exceeds the deadline", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const { GuardedMemoryPort } = await import("../../src/core/guarded-memory-port.js");
    const { InMemoryMemoryStore } = await import("../../src/core/in-memory-memory-store.js");
    const { MemoryAccessError } = await import("../../src/core/memory-error.js");
    const memory = new GuardedMemoryPort({
      store: new InMemoryMemoryStore(),
      policy: { evaluate: async () => ({ effect: "allow", reason: "allow" }) },
      audit: { publishDecision: async () => true, publishFailure: async () => undefined },
      scope: { tenantId: "tenant", actorId: "actor", moduleId: "slow-worker" }
    });
    const engine = new CoreEngine({
      memory: () => memory,
      policyShutdownTimeoutMs: 20,
      protectedOperationDrainTimeoutMs: 20
    });
    engine.register({
      id: "slow-worker",
      version: "1.0.0",
      initialize: () => undefined,
      stop: () => gate
    });
    await engine.initialize();
    await engine.start();

    await expect(engine.stop()).rejects.toMatchObject({ code: "MODULE_STOP_TIMEOUT" });
    await expect(memory.read({ namespace: "n", key: "k" })).rejects.toBeInstanceOf(MemoryAccessError);
    release();
    await engine.stop();
    expect(engine.state).toBe("stopped");
  });
});
