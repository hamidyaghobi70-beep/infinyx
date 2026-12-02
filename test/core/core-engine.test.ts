import { describe, expect, it, vi } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";

describe("CoreEngine", () => {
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

  it("bounds initialization rollback and permits a later cleanup retry", async () => {
    const engine = new CoreEngine({
      policyShutdownTimeoutMs: 5,
      protectedOperationDrainTimeoutMs: 5
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let stopCalls = 0;

    engine.register({
      id: "broken",
      version: "1.0.0",
      initialize: async () => { throw new Error("initialization failed"); },
      stop: async () => { stopCalls += 1; await gate; }
    });

    await expect(engine.initialize()).rejects.toBeInstanceOf(AggregateError);
    expect(engine.state).toBe("failed");
    expect(stopCalls).toBe(1);

    release();
    await engine.stop();
    expect(stopCalls).toBe(1);
    expect(engine.state).toBe("stopped");
  });

  it("bounds startup rollback and permits a later cleanup retry", async () => {
    const engine = new CoreEngine({
      policyShutdownTimeoutMs: 5,
      protectedOperationDrainTimeoutMs: 5
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let stopCalls = 0;

    engine.register({
      id: "broken",
      version: "1.0.0",
      start: async () => { throw new Error("startup failed"); },
      stop: async () => { stopCalls += 1; await gate; }
    });

    await engine.initialize();
    await expect(engine.start()).rejects.toBeInstanceOf(AggregateError);
    expect(engine.state).toBe("failed");
    expect(stopCalls).toBe(1);

    release();
    await engine.stop();
    expect(stopCalls).toBe(1);
    expect(engine.state).toBe("stopped");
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

  it("marks shutdown unresolved when a module stop hook exceeds the shared deadline and retries without invoking it twice", async () => {
    const engine = new CoreEngine({
      policyShutdownTimeoutMs: 20,
      protectedOperationDrainTimeoutMs: 20
    });
    let release!: () => void;
    let signalStarted!: () => void;
    const started = new Promise<void>((resolve) => { signalStarted = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let stopCalls = 0;

    engine.register({
      id: "slow-cleanup",
      version: "1.0.0",
      stop: async () => {
        stopCalls += 1;
        signalStarted();
        await gate;
      }
    });

    await engine.initialize();
    const stopping = engine.stop();
    await started;

    await expect(stopping).rejects.toMatchObject({ code: "MODULE_STOP_TIMEOUT" });
    expect(engine.state).toBe("unresolved");
    expect(stopCalls).toBe(1);

    release();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await engine.stop();

    expect(stopCalls).toBe(1);
    expect(engine.getModuleStates().get("slow-cleanup")).toBe("stopped");
    expect(engine.state).toBe("stopped");
  });

  it("revokes module memory admission and drains admitted operations before Core reaches stopped", async () => {
    const { GuardedMemoryPort } = await import("../../src/core/guarded-memory-port.js");
    let releaseRead!: () => void;
    let markReadStarted!: () => void;
    const readStarted = new Promise<void>((resolve) => { markReadStarted = resolve; });
    const readGate = new Promise<void>((resolve) => { releaseRead = resolve; });
    const store = {
      read: async () => { markReadStarted(); await readGate; return null; },
      write: async () => undefined,
      delete: async () => undefined
    };
    let memory!: InstanceType<typeof GuardedMemoryPort>;
    const stopHook = vi.fn();
    const engine = new CoreEngine({
      policyShutdownTimeoutMs: 250,
      protectedOperationDrainTimeoutMs: 250,
      memory: (moduleId) => {
        memory = new GuardedMemoryPort({
          store,
          policy: { evaluate: async () => ({ effect: "allow", reason: "test allow" }) },
          audit: { publishDecision: async () => true, publishFailure: async () => undefined },
          scope: { tenantId: "tenant", actorId: "actor", moduleId }
        });
        return memory;
      }
    });
    engine.register({
      id: "memory-worker",
      version: "1.0.0",
      initialize: (context) => { memory = context.memory as InstanceType<typeof GuardedMemoryPort>; },
      stop: stopHook
    });
    await engine.initialize();

    const pendingRead = memory.read({ namespace: "shutdown", key: "pending" });
    await readStarted;

    await expect(engine.stop()).rejects.toMatchObject({ code: "MODULE_MEMORY_DRAIN_TIMEOUT" });
    expect(engine.state).toBe("unresolved");
    await expect(memory.read({ namespace: "shutdown", key: "late" })).rejects.toMatchObject({
      code: "MEMORY_CAPABILITY_REVOKED"
    });

    releaseRead();
    await pendingRead;
    await engine.stop();
    expect(engine.state).toBe("stopped");
    expect(stopHook).toHaveBeenCalledTimes(1);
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

  it("rejects stop during initialization without racing module rollback", async () => {
    const engine = new CoreEngine();
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const stopHook = vi.fn();

    engine.register({
      id: "initializing",
      version: "1.0.0",
      initialize: async () => { entered(); await gate; },
      stop: stopHook
    });

    const initializing = engine.initialize();
    await started;
    await expect(engine.stop()).rejects.toMatchObject({
      code: "INVALID_LIFECYCLE_TRANSITION"
    });
    expect(engine.state).toBe("initializing");
    expect(stopHook).not.toHaveBeenCalled();

    release();
    await initializing;
    expect(engine.state).toBe("initialized");
    await engine.stop();
    expect(stopHook).toHaveBeenCalledTimes(1);
    expect(engine.state).toBe("stopped");
  });

  it("rejects stop during startup without racing startup rollback", async () => {
    const engine = new CoreEngine();
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const stopHook = vi.fn();

    engine.register({
      id: "starting",
      version: "1.0.0",
      start: async () => { entered(); await gate; },
      stop: stopHook
    });

    await engine.initialize();
    const starting = engine.start();
    await started;
    await expect(engine.stop()).rejects.toMatchObject({
      code: "INVALID_LIFECYCLE_TRANSITION"
    });
    expect(engine.state).toBe("starting");
    expect(stopHook).not.toHaveBeenCalled();

    release();
    await starting;
    expect(engine.state).toBe("running");
    await engine.stop();
    expect(stopHook).toHaveBeenCalledTimes(1);
    expect(engine.state).toBe("stopped");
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

describe("CoreEngine options trust boundary", () => {
  it("rejects accessor options without invoking their getters", () => {
    let getterCalls = 0;
    const options = Object.defineProperty({}, "memory", {
      enumerable: true,
      get() {
        getterCalls += 1;
        return () => {
          throw new Error("must not be called");
        };
      }
    });
    expect(() => new CoreEngine(options as never)).toThrow(
      "CoreEngine options could not be safely inspected."
    );
    expect(getterCalls).toBe(0);
  });

  it("rejects proxy reflection failures without leaking the trap error", () => {
    const options = new Proxy({}, {
      ownKeys() {
        throw new Error("sensitive reflection detail");
      }
    });
    expect(() => new CoreEngine(options as never)).toThrow(
      "CoreEngine options could not be safely inspected."
    );
  });

  it("snapshots option values so later caller mutation cannot change shutdown bounds", async () => {
    const options = { policyShutdownTimeoutMs: 1_000 };
    const engine = new CoreEngine(options);
    options.policyShutdownTimeoutMs = 0;
    await engine.initialize();
    await engine.start();
    await engine.stop();
    expect(engine.state).toBe("stopped");
  });
});

describe("CoreEngine event adapter trust boundary", () => {
  it("rejects event adapter accessors without invoking getters", () => {
    let getterCalls = 0;
    const adapter = {
      publish: async () => undefined
    };
    Object.defineProperty(adapter, "subscribe", {
      enumerable: true,
      get() {
        getterCalls += 1;
        return () => () => undefined;
      }
    });
    expect(() => new CoreEngine({ events: adapter as never })).toThrow(
      "CoreEngine event bus adapter could not be safely inspected."
    );
    expect(getterCalls).toBe(0);
  });

  it("captures adapter methods so later property replacement cannot change the capability", async () => {
    let originalCalls = 0;
    const adapter = {
      subscribe: (_type: string, _handler: (payload: unknown) => void) => () => undefined,
      publish: async () => {
        originalCalls += 1;
      }
    };
    const engine = new CoreEngine({ events: adapter });
    adapter.publish = async () => {
      throw new Error("replacement must not be invoked");
    };
    await engine.events.publish("safe.event", {});
    expect(originalCalls).toBe(1);
  });
});
