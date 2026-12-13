import { performance } from "node:perf_hooks";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import { CoreError } from "../../src/core/core-error.js";

afterEach(() => vi.useRealTimers());

describe("CoreEngine", () => {
  it("selects the primary recovery blocker by precedence and exposes every blocker as immutable sanitized details", async () => {
    const engine = new CoreEngine();
    const internal = engine as unknown as { enterRecovery: (error: CoreError) => void };
    internal.enterRecovery(new CoreError("PROTECTED_OPERATION_SHUTDOWN_FAILED", "executor-private-message"));
    internal.enterRecovery(new CoreError("PROTECTED_OPERATION_DRAIN_TIMEOUT", "handler-drain-private-message"));
    internal.enterRecovery(new CoreError("POLICY_EVALUATION_DRAIN_TIMEOUT", "policy-drain-private-message"));
    internal.enterRecovery(new CoreError("POLICY_SHUTDOWN_FAILED", "policy-private-message"));

    const failure = await engine.stop().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(CoreError);
    const recoveryError = failure as CoreError;
    expect(recoveryError.code).toBe("POLICY_SHUTDOWN_FAILED");
    expect(recoveryError.details).toEqual({
      blockerCodes: [
        "POLICY_SHUTDOWN_FAILED",
        "PROTECTED_OPERATION_SHUTDOWN_FAILED",
        "POLICY_EVALUATION_DRAIN_TIMEOUT",
        "PROTECTED_OPERATION_DRAIN_TIMEOUT"
      ]
    });
    expect(Object.isFrozen(recoveryError.details)).toBe(true);
    expect(Object.isFrozen(recoveryError.details?.blockerCodes)).toBe(true);
    expect(JSON.stringify(recoveryError.details)).not.toContain("private-message");
    expect(Object.keys(recoveryError.details ?? {})).toEqual(["blockerCodes"]);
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

  it("does not start later modules after shutdown interrupts initialization", async () => {
    const engine = new CoreEngine();
    let releaseInitialize!: () => void;
    let initializeObserved!: () => void;
    const initializeGate = new Promise<void>((resolve) => { releaseInitialize = resolve; });
    const initialized = new Promise<void>((resolve) => { initializeObserved = resolve; });
    const laterInitialize = vi.fn();
    engine.register({
      id: "first",
      version: "1.0.0",
      initialize: async () => {
        initializeObserved();
        await initializeGate;
      },
      stop: vi.fn()
    });
    engine.register({
      id: "second",
      version: "1.0.0",
      initialize: laterInitialize
    });

    const initializing = engine.initialize();
    await initialized;
    engine.requestShutdown("test_shutdown");
    releaseInitialize();
    await initializing;

    expect(engine.state).toBe("unresolved");
    expect(laterInitialize).not.toHaveBeenCalled();
    await engine.stop();
    expect(engine.state).toBe("stopped");
  });

  it("does not mark a late successful start as running after shutdown is requested", async () => {
    const engine = new CoreEngine();
    let releaseStart!: () => void;
    let startObserved!: () => void;
    const startGate = new Promise<void>((resolve) => { releaseStart = resolve; });
    const started = new Promise<void>((resolve) => { startObserved = resolve; });
    const stop = vi.fn();
    engine.register({
      id: "worker",
      version: "1.0.0",
      start: async (context) => {
        startObserved();
        await startGate;
        expect(context.shutdownSignal?.aborted).toBe(true);
      },
      stop
    });

    await engine.initialize();
    const starting = engine.start();
    await started;
    engine.requestShutdown("test_shutdown");
    releaseStart();
    await starting;

    expect(engine.state).toBe("unresolved");
    expect(engine.getModuleStates().get("worker")).toBe("stopping");
    expect(stop).not.toHaveBeenCalled();

    await engine.stop();
    expect(stop).toHaveBeenCalledOnce();
    expect(engine.state).toBe("stopped");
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

  it("finishes safe module cleanup after a late required-operation drain settles", async () => {
    const engine = new CoreEngine({
      protectedOperationDrainTimeoutMs: 5,
      policy: { evaluate: async () => ({ effect: "allow" as const, reason: "test" }) }
    });
    let releaseHandler!: () => void;
    let handlerStarted!: () => void;
    const handlerGate = new Promise<void>((resolve) => { releaseHandler = resolve; });
    const started = new Promise<void>((resolve) => { handlerStarted = resolve; });
    let cleanupStarted!: () => void;
    const cleanupDone = new Promise<void>((resolve) => { cleanupStarted = resolve; });
    engine.register({
      id: "late-drain-worker",
      version: "1.0.0",
      stop: () => { cleanupStarted(); }
    });
    const operation = engine.registerProtectedOperation({
      id: "late-drain-operation",
      action: "record.write",
      resource: "record:late-drain",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async () => {
        handlerStarted();
        await handlerGate;
        return "done";
      }
    });

    await engine.initialize();
    await engine.start();
    const pending = engine.protectedOperations.execute(
      operation,
      { actorId: "late-drain-test" },
      "input"
    );
    await started;

    const deadlineAtMonotonic = performance.now() + 5;
    engine.requestShutdown("late_drain_test", deadlineAtMonotonic);
    await expect(engine.stop({
      deadlineAtMonotonic,
      allowCleanupAfterDeadline: true
    })).rejects.toMatchObject({ code: "PROTECTED_OPERATION_DRAIN_TIMEOUT" });

    releaseHandler();
    await pending;
    await cleanupDone;
    await engine.stop();
    expect(engine.state).toBe("stopped");
  });

  it("keeps shutdown stopping on handler drain timeout and retries observation after settlement", async () => {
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
    expect(engine.state).toBe("stopping");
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
    expect(engine.state).toBe("stopping");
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



describe("ENG-002 protected-operation shutdown drain", () => {
  it("tracks active invocation counts through concurrent admission and terminal settlement", async () => {
    const engine = new CoreEngine({
      policy: { evaluate: async () => ({ effect: "allow", reason: "test allow" }) }
    });
    const executor = (engine as unknown as {
      protectedOperationExecutor: { activeInvocationCount: number };
    }).protectedOperationExecutor;
    const releases: Array<() => void> = [];
    const started: Array<() => void> = [];
    const startSignals = [0, 1].map(() => new Promise<void>((resolve) => { started.push(resolve); }));
    const gates = [0, 1].map(() => new Promise<void>((resolve) => { releases.push(resolve); }));
    const operations = [0, 1].map((index) => engine.registerProtectedOperation({
      id: `invocation-count-${index}`,
      action: "record.write",
      resource: `record:${index}`,
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async () => {
        started[index]();
        await gates[index];
        return index;
      }
    }));

    expect(executor.activeInvocationCount).toBe(0);
    await engine.initialize();
    await engine.start();
    const executions = operations.map((operation, index) =>
      engine.protectedOperations.execute(operation, { actorId: `count-test-${index}` }, "input")
    );
    await Promise.all(startSignals);
    expect(executor.activeInvocationCount).toBe(2);

    releases[0]!();
    await expect(executions[0]).resolves.toEqual({ status: "executed", value: 0 });
    expect(executor.activeInvocationCount).toBe(1);

    releases[1]!();
    await expect(executions[1]).resolves.toEqual({ status: "executed", value: 1 });
    expect(executor.activeInvocationCount).toBe(0);
    await engine.stop();
  });

  it("waits for an admitted handler to settle before module cleanup", async () => {
    const engine = new CoreEngine({ policy: { evaluate: async () => ({ effect: "allow", reason: "test allow" }) } });
    let release!: () => void;
    let started!: () => void;
    let observedSignal: AbortSignal | undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const handlerStarted = new Promise<void>((resolve) => { started = resolve; });
    let cleanupCalls = 0;
    engine.register({
      id: "worker",
      version: "1.0.0",
      stop: () => { cleanupCalls += 1; }
    });
    const operation = engine.registerProtectedOperation({
      id: "records.write",
      action: "record.write",
      resource: "record:1",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async (_input, context) => {
        observedSignal = context.signal;
        started();
        await gate;
      }
    });
    await engine.initialize();
    await engine.start();
    const execution = engine.protectedOperations.execute(operation, { actorId: "a" }, "x");
    await handlerStarted;

    let stopSettled = false;
    const stopping = engine.stop();
    void stopping.then(() => { stopSettled = true; }, () => { stopSettled = true; });
    const concurrent = engine.stop();
    expect(concurrent).toBe(stopping);
    await Promise.resolve();
    expect(observedSignal?.aborted).toBe(true);
    expect(stopSettled).toBe(false);
    expect(cleanupCalls).toBe(0);

    release();
    await execution;
    await stopping;
    expect(cleanupCalls).toBe(1);
    expect(engine.state).toBe("stopped");
  });

  it("uses a bounded drain observation and later observes late handler settlement without replay", async () => {
    const engine = new CoreEngine({ policy: { evaluate: async () => ({ effect: "allow", reason: "test allow" }) }, protectedOperationShutdown: { drainDeadlineMs: 10 } });
    let release!: () => void;
    let started!: () => void;
    let handlerCalls = 0;
    let cleanupCalls = 0;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const handlerStarted = new Promise<void>((resolve) => { started = resolve; });
    engine.register({
      id: "worker",
      version: "1.0.0",
      stop: () => { cleanupCalls += 1; }
    });
    const operation = engine.registerProtectedOperation({
      id: "records.write",
      action: "record.write",
      resource: "record:1",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async () => { handlerCalls += 1; started(); await gate; }
    });
    await engine.initialize();
    await engine.start();
    const execution = engine.protectedOperations.execute(operation, { actorId: "a" }, "x");
    await handlerStarted;
    const stopping = engine.stop();
    await vi.waitFor(async () => {
      await expect(stopping).rejects.toMatchObject({ code: "PROTECTED_OPERATION_DRAIN_TIMEOUT" });
    });
    expect(engine.state).toBe("stopping");
    await expect(engine.protectedOperations.execute(operation, { actorId: "after-stop" }, "y"))
      .resolves.toMatchObject({ status: "denied" });
    expect(cleanupCalls).toBe(0);
    expect(handlerCalls).toBe(1);
    const originalDeadline = (engine as unknown as { observationDeadlineAt: number }).observationDeadlineAt;
    const retry = engine.stop();
    await expect(retry).rejects.toMatchObject({ code: "PROTECTED_OPERATION_DRAIN_TIMEOUT" });
    expect((engine as unknown as { observationDeadlineAt: number }).observationDeadlineAt).toBe(originalDeadline);
    expect(cleanupCalls).toBe(0);

    release();
    await execution;
    const observation = engine.stop();
    expect(observation).not.toBe(stopping);
    await observation;
    expect(cleanupCalls).toBe(1);
    expect(handlerCalls).toBe(1);
    expect(engine.state).toBe("stopped");
  });

  it("drains the zero-module path instead of reporting premature success", async () => {
    const engine = new CoreEngine({ policy: { evaluate: async () => ({ effect: "allow", reason: "test allow" }) } });
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const handlerStarted = new Promise<void>((resolve) => { started = resolve; });
    const operation = engine.registerProtectedOperation({
      id: "records.write",
      action: "record.write",
      resource: "record:1",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async () => { started(); await gate; }
    });
    await engine.initialize();
    await engine.start();
    const execution = engine.protectedOperations.execute(operation, { actorId: "a" }, "x");
    await handlerStarted;
    let settled = false;
    const stopping = engine.stop().then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    release();
    await execution;
    await stopping;
    expect(engine.state).toBe("stopped");
  });


  it("aggregates policy-delegate and protected-handler blockers observed at the shared deadline", async () => {
    vi.useFakeTimers();
    let resolveDelegate!: (value: { effect: "allow"; reason: string }) => void;
    let evaluatorStarted!: () => void;
    let activeHandlerStarted!: () => void;
    let releaseHandler!: () => void;
    let delegateShutdownCalls = 0;
    let handlerCalls = 0;
    let cleanupCalls = 0;
    let evaluations = 0;
    const started = new Promise<void>((resolve) => { evaluatorStarted = resolve; });
    const activeStarted = new Promise<void>((resolve) => { activeHandlerStarted = resolve; });
    const handlerGate = new Promise<void>((resolve) => { releaseHandler = resolve; });
    const engine = new CoreEngine({
      protectedOperationShutdown: { drainDeadlineMs: 10 },
      policy: {
        evaluate: () => {
          evaluations += 1;
          if (evaluations === 1) return Promise.resolve({ effect: "allow", reason: "active handler authorization" });
          evaluatorStarted();
          return new Promise<{ effect: "allow"; reason: string }>((resolve) => {
            resolveDelegate = resolve;
          });
        },
        shutdown: () => { delegateShutdownCalls += 1; }
      }
    });
    engine.register({ id: "worker", version: "1.0.0", stop: () => { cleanupCalls += 1; } });
    const activeOperation = engine.registerProtectedOperation({
      id: "records.active",
      action: "record.read",
      resource: "record:active",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async () => {
        activeHandlerStarted();
        await handlerGate;
        return "settled";
      }
    });
    const pendingOperation = engine.registerProtectedOperation({
      id: "records.pending",
      action: "record.read",
      resource: "record:pending",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: () => { handlerCalls += 1; return "must-not-run"; }
    });
    await engine.initialize();
    await engine.start();
    const activeExecution = engine.protectedOperations.execute(activeOperation, { actorId: "active" }, "x");
    await activeStarted;
    const pendingExecution = engine.protectedOperations.execute(pendingOperation, { actorId: "pending" }, "y");
    await started;
    const stopping = engine.stop();
    await expect(pendingExecution).resolves.toMatchObject({ status: "denied" });
    await vi.advanceTimersByTimeAsync(10);
    const deadlineFailure = await stopping.catch((error: unknown) => error);
    expect(deadlineFailure).toMatchObject({
      code: "POLICY_EVALUATION_DRAIN_TIMEOUT",
      details: {
        blockerCodes: [
          "POLICY_EVALUATION_DRAIN_TIMEOUT",
          "PROTECTED_OPERATION_DRAIN_TIMEOUT"
        ]
      }
    });
    const deadlineDetails = (deadlineFailure as CoreError).details;
    expect(Object.isFrozen(deadlineDetails)).toBe(true);
    expect(Object.isFrozen(deadlineDetails?.blockerCodes)).toBe(true);
    expect(cleanupCalls).toBe(0);
    expect(delegateShutdownCalls).toBe(1);
    expect(handlerCalls).toBe(0);

    releaseHandler();
    resolveDelegate({ effect: "allow", reason: "late allow" });
    await activeExecution;
    await engine.stop();
    expect(cleanupCalls).toBe(1);
    expect(delegateShutdownCalls).toBe(1);
    expect(handlerCalls).toBe(0);
    expect(engine.state).toBe("stopped");
    vi.useRealTimers();
  });

  it("attempts policy shutdown after executor initiation failure, retains active records, and makes recovery sticky", async () => {
    let policyShutdownCalls = 0;
    let cleanupCalls = 0;
    let release!: () => void;
    let started!: () => void;
    let handlerSignal: AbortSignal | undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const handlerStarted = new Promise<void>((resolve) => { started = resolve; });
    const engine = new CoreEngine({
      policy: {
        evaluate: async () => ({ effect: "allow", reason: "ok" }),
        shutdown: () => { policyShutdownCalls += 1; }
      }
    });
    engine.register({ id: "worker", version: "1.0.0", stop: () => { cleanupCalls += 1; } });
    const operation = engine.registerProtectedOperation({
      id: "records.write",
      action: "record.write",
      resource: "record:1",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async (_input, context) => { handlerSignal = context.signal; started(); await gate; }
    });
    await engine.initialize();
    await engine.start();
    const execution = engine.protectedOperations.execute(operation, { actorId: "a" }, "x");
    await handlerStarted;

    const executor = (engine as unknown as {
      protectedOperationExecutor: { beginShutdown: () => void };
    }).protectedOperationExecutor;
    const originalInitiation = executor.beginShutdown.bind(executor);
    const initiation = vi.spyOn(executor, "beginShutdown").mockImplementation(() => {
      originalInitiation();
      throw new Error("executor initiation failed after partial side effects");
    });

    await expect(engine.stop()).rejects.toMatchObject({
      code: "PROTECTED_OPERATION_SHUTDOWN_FAILED"
    });
    expect(policyShutdownCalls).toBe(1);
    expect(handlerSignal?.aborted).toBe(true);
    expect(cleanupCalls).toBe(0);
    release();
    await execution;
    await expect(engine.stop()).rejects.toMatchObject({
      code: "PROTECTED_OPERATION_SHUTDOWN_FAILED"
    });
    expect(initiation).toHaveBeenCalledTimes(1);
    expect(policyShutdownCalls).toBe(1);
    expect(cleanupCalls).toBe(0);
  });



  it("captures the configured deadline and ignores later config mutation and wall-clock jumps", async () => {
    vi.useFakeTimers();
    const config = { drainDeadlineMs: 50 };
    const engine = new CoreEngine({ policy: { evaluate: async () => ({ effect: "allow", reason: "test allow" }) }, protectedOperationShutdown: config });
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const handlerStarted = new Promise<void>((resolve) => { started = resolve; });
    const operation = engine.registerProtectedOperation({
      id: "records.read",
      action: "record.read",
      resource: "record:1",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async () => { started(); await gate; }
    });
    await engine.initialize();
    await engine.start();
    const execution = engine.protectedOperations.execute(operation, { actorId: "a" }, "x");
    await handlerStarted;
    config.drainDeadlineMs = 1;
    const stopping = engine.stop();
    let settled = false;
    void stopping.then(() => { settled = true; }, () => { settled = true; });
    vi.setSystemTime(new Date(Date.now() + 24 * 60 * 60 * 1000));
    await vi.advanceTimersByTimeAsync(10);
    expect(settled).toBe(false);
    release();
    await execution;
    await stopping;
    expect(engine.state).toBe("stopped");
  });

  it("drains every concurrently admitted handler before cleanup", async () => {
    const engine = new CoreEngine({ policy: { evaluate: async () => ({ effect: "allow", reason: "test allow" }) } });
    let releaseA!: () => void;
    let releaseB!: () => void;
    let startedA!: () => void;
    let startedB!: () => void;
    let cleanupCalls = 0;
    const gateA = new Promise<void>((resolve) => { releaseA = resolve; });
    const gateB = new Promise<void>((resolve) => { releaseB = resolve; });
    const startedPromiseA = new Promise<void>((resolve) => { startedA = resolve; });
    const startedPromiseB = new Promise<void>((resolve) => { startedB = resolve; });
    engine.register({ id: "worker", version: "1.0.0", stop: () => { cleanupCalls += 1; } });
    const operationA = engine.registerProtectedOperation({
      id: "records.a", action: "record.write", resource: "record:a",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async () => { startedA(); await gateA; }
    });
    const operationB = engine.registerProtectedOperation({
      id: "records.b", action: "record.write", resource: "record:b",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async () => { startedB(); await gateB; }
    });
    await engine.initialize();
    await engine.start();
    const executionA = engine.protectedOperations.execute(operationA, { actorId: "a" }, "x");
    const executionB = engine.protectedOperations.execute(operationB, { actorId: "b" }, "y");
    await Promise.all([startedPromiseA, startedPromiseB]);
    const stopping = engine.stop();
    releaseA();
    await executionA;
    await Promise.resolve();
    expect(cleanupCalls).toBe(0);
    releaseB();
    await executionB;
    await stopping;
    expect(cleanupCalls).toBe(1);
  });

  it("uses one shared monotonic budget for concurrent handler and policy-delegate drains", async () => {
    vi.useFakeTimers();
    let resolvePolicy!: (value: { effect: "allow"; reason: string }) => void;
    let policyStarted!: () => void;
    let handlerStarted!: () => void;
    let releaseHandler!: () => void;
    let cleanupCalls = 0;
    let evaluations = 0;
    const policyGate = new Promise<void>((resolve) => { policyStarted = resolve; });
    const handlerGate = new Promise<void>((resolve) => { releaseHandler = resolve; });
    const engine = new CoreEngine({
      protectedOperationShutdown: { drainDeadlineMs: 10 },
      policy: {
        evaluate: () => {
          evaluations += 1;
          if (evaluations === 1) return Promise.resolve({ effect: "allow", reason: "first" });
          policyStarted();
          return new Promise<{ effect: "allow"; reason: string }>((resolve) => { resolvePolicy = resolve; });
        },
        shutdown: () => undefined
      }
    });
    engine.register({ id: "worker", version: "1.0.0", stop: () => { cleanupCalls += 1; } });
    const makeOperation = (id: string, handler: () => Promise<void> | void) => engine.registerProtectedOperation({
      id,
      action: "record.write",
      resource: "record:" + id,
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler
    });
    const activeHandler = makeOperation("records.active", async () => {
      handlerStarted();
      await handlerGate;
    });
    const pendingPolicy = makeOperation("records.pending", () => "unused");
    const activeStarted = new Promise<void>((resolve) => { handlerStarted = resolve; });
    await engine.initialize();
    await engine.start();
    const activeExecution = engine.protectedOperations.execute(activeHandler, { actorId: "active" }, "x");
    await activeStarted;
    const pendingExecution = engine.protectedOperations.execute(pendingPolicy, { actorId: "pending" }, "y");
    await policyGate;
    const stopping = engine.stop();
    await vi.advanceTimersByTimeAsync(10);
    await expect(stopping).rejects.toMatchObject({ code: "POLICY_EVALUATION_DRAIN_TIMEOUT" });
    expect(cleanupCalls).toBe(0);
    await expect(pendingExecution).resolves.toMatchObject({ status: "denied" });
    releaseHandler();
    resolvePolicy({ effect: "allow", reason: "late allow" });
    await activeExecution;
    await engine.stop();
    expect(cleanupCalls).toBe(1);
    vi.useRealTimers();
  });


  it("aborts handlers before delegate shutdown and keeps delegate failure sticky with active work", async () => {
    let release!: () => void;
    let started!: () => void;
    let handlerSignal: AbortSignal | undefined;
    let shutdownCalls = 0;
    let cleanupCalls = 0;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const handlerStarted = new Promise<void>((resolve) => { started = resolve; });
    const engine = new CoreEngine({
      policy: {
        evaluate: async () => ({ effect: "allow", reason: "ok" }),
        shutdown: () => {
          shutdownCalls += 1;
          expect(handlerSignal?.aborted).toBe(true);
          throw new Error("delegate shutdown failed");
        }
      }
    });
    engine.register({ id: "worker", version: "1.0.0", stop: () => { cleanupCalls += 1; } });
    const operation = engine.registerProtectedOperation({
      id: "records.write",
      action: "record.write",
      resource: "record:1",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async (_input, context) => { handlerSignal = context.signal; started(); await gate; }
    });
    await engine.initialize();
    await engine.start();
    const execution = engine.protectedOperations.execute(operation, { actorId: "a" }, "x");
    await handlerStarted;
    await expect(engine.stop()).rejects.toMatchObject({ code: "POLICY_SHUTDOWN_FAILED" });
    expect(cleanupCalls).toBe(0);
    release();
    await execution;
    await expect(engine.stop()).rejects.toMatchObject({ code: "POLICY_SHUTDOWN_FAILED" });
    expect(shutdownCalls).toBe(1);
    expect(cleanupCalls).toBe(0);
  });


  it("normalizes legacy POLICY_RUNTIME_UNRESOLVED shutdown rejection and preserves its cause", async () => {
    const engine = new CoreEngine({
      policy: { evaluate: async () => ({ effect: "allow", reason: "ok" }) }
    });
    const policy = engine.policy as unknown as { shutdown: (options?: unknown) => Promise<void> };
    const underlying = new CoreError(
      "POLICY_RUNTIME_UNRESOLVED",
      "legacy policy runtime unresolved"
    );
    policy.shutdown = () => Promise.reject(underlying);
    await engine.initialize();
    await engine.start();

    const failure = await engine.stop().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(CoreError);
    expect((failure as CoreError).code).toBe("POLICY_SHUTDOWN_FAILED");
    expect((failure as CoreError).cause).toBe(underlying);

    const repeated = await engine.stop().catch((error: unknown) => error);
    expect(repeated).toBeInstanceOf(CoreError);
    expect((repeated as CoreError).code).toBe("POLICY_SHUTDOWN_FAILED");
    expect((repeated as CoreError).cause).toBe(underlying);
  });

  it("keeps policy delegate shutdown failure sticky and never re-initiates it", async () => {
    let shutdownCalls = 0;
    let cleanupCalls = 0;
    const engine = new CoreEngine({
      policy: {
        evaluate: async () => ({ effect: "allow", reason: "ok" }),
        shutdown: () => { shutdownCalls += 1; throw new Error("delegate shutdown failed"); }
      }
    });
    engine.register({ id: "worker", version: "1.0.0", stop: () => { cleanupCalls += 1; } });
    await engine.initialize();
    await engine.start();
    await expect(engine.stop()).rejects.toMatchObject({ code: "POLICY_SHUTDOWN_FAILED" });
    await expect(engine.stop()).rejects.toMatchObject({ code: "POLICY_SHUTDOWN_FAILED" });
    expect(shutdownCalls).toBe(1);
    expect(cleanupCalls).toBe(0);
    expect(engine.state).toBe("stopping");
  });

  it("honors an earlier host-supplied monotonic shutdown deadline", async () => {
    vi.useFakeTimers();
    let release!: () => void;
    let started!: () => void;
    let cleanupCalls = 0;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const handlerStarted = new Promise<void>((resolve) => { started = resolve; });
    const engine = new CoreEngine({
      policy: { evaluate: async () => ({ effect: "allow", reason: "test allow" }) }
    });
    engine.register({
      id: "worker",
      version: "1.0.0",
      stop: () => { cleanupCalls += 1; }
    });
    const operation = engine.registerProtectedOperation({
      id: "records.read",
      action: "record.read",
      resource: "record:1",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async () => { started(); await gate; }
    });
    await engine.initialize();
    await engine.start();
    const execution = engine.protectedOperations.execute(operation, { actorId: "a" }, "x");
    await handlerStarted;

    const deadlineAtMonotonic = performance.now() + 10;
    const stopping = engine.stop({ deadlineAtMonotonic });
    await vi.advanceTimersByTimeAsync(10);
    await expect(stopping).rejects.toMatchObject({
      code: "PROTECTED_OPERATION_DRAIN_TIMEOUT"
    });
    expect(cleanupCalls).toBe(0);

    release();
    await execution;
    await engine.stop();
    expect(cleanupCalls).toBe(1);
  });
});

describe("ENG-002 drain deadline configuration", () => {
  it.each([
    ["zero", 0],
    ["negative", -1],
    ["fractional", 1.5],
    ["NaN", Number.NaN],
    ["positive infinity", Number.POSITIVE_INFINITY],
    ["negative infinity", Number.NEGATIVE_INFINITY],
    ["null", null],
    ["below range", -2],
    ["above fixed 30 second limit", 30_001],
    ["above timer range", 2_147_483_648],
    ["string", "1000"],
    ["explicit undefined", undefined]
  ])("rejects %s before an engine can run", (_label, value) => {
    const config = { drainDeadlineMs: value };
    let observed: unknown;
    try {
      new CoreEngine({ protectedOperationShutdown: config as never });
    } catch (error) {
      observed = error;
    }
    expect(observed).toMatchObject({ code: "PROTECTED_OPERATION_SHUTDOWN_CONFIG_INVALID" });
  });

  it("caps a later external deadline at the fixed 30 second Core Engine budget", () => {
    const clock = vi.spyOn(performance, "now").mockReturnValue(100);
    const engine = new CoreEngine();
    engine.requestShutdown("test", 60_100);
    expect((engine as unknown as { observationDeadlineAt: number }).observationDeadlineAt).toBe(30_100);
    clock.mockRestore();
  });

  it("preserves an interior drain deadline override without coercion", () => {
    const engine = new CoreEngine({
      protectedOperationShutdown: { drainDeadlineMs: 137 }
    });
    expect((engine as unknown as { drainDeadlineMs: number }).drainDeadlineMs).toBe(137);
  });

  it.each([1, 30_000])("accepts the inclusive boundary %i", async (value) => {
    // The contract concerns the configured inclusive bound, not scheduler
    // latency. Hold the monotonic clock steady so a 1ms budget is deterministic
    // across Linux, macOS and Windows runners.
    const clock = vi.spyOn(performance, "now").mockReturnValue(100);
    try {
      const engine = new CoreEngine({
        protectedOperationShutdown: { drainDeadlineMs: value }
      });
      await expect(engine.stop()).resolves.toBeUndefined();
      expect(engine.state).toBe("stopped");
    } finally {
      clock.mockRestore();
    }
  });


  it("blocks cleanup when the final monotonic check reaches the deadline exactly", async () => {
    const engine = new CoreEngine({ protectedOperationShutdown: { drainDeadlineMs: 10 } });
    let cleanupCalls = 0;
    engine.register({ id: "worker", version: "1.0.0", stop: () => { cleanupCalls += 1; } });
    await engine.initialize();
    await engine.start();

    const clock = vi.spyOn(performance, "now");
    clock.mockReturnValueOnce(100).mockReturnValueOnce(100).mockReturnValueOnce(110);
    await expect(engine.stop()).rejects.toMatchObject({
      code: "PROTECTED_OPERATION_DRAIN_TIMEOUT"
    });
    expect(cleanupCalls).toBe(0);
    clock.mockRestore();

    await engine.stop();
    expect(cleanupCalls).toBe(1);
  });

  it("uses the default when the drainDeadlineMs property is absent", async () => {
    const engine = new CoreEngine({ protectedOperationShutdown: {} });
    await expect(engine.stop()).resolves.toBeUndefined();
    expect(engine.state).toBe("stopped");
  });
});