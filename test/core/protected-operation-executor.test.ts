import { ProtectedOperationExecutor } from "../../src/core/protected-operation-executor.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import type {
  PolicyDecision,
  PolicyRequest,
  ProtectedOperationHandle
} from "../../src/core/contracts.js";

const caller = { actorId: "caller-1" };
const allow: PolicyDecision = { effect: "allow", reason: "explicit grant" };
const deny: PolicyDecision = { effect: "deny", reason: "explicit denial" };

function isRecordInput(value: unknown): value is { readonly value: string } {
  return typeof value === "object" && value !== null &&
    "value" in value && typeof value.value === "string";
}

function makeEngine(
  evaluate: (request: PolicyRequest, options?: { readonly signal?: AbortSignal }) => Promise<PolicyDecision> =
    async () => allow
) {
  const engine = new CoreEngine({ policy: { evaluate } });
  const handler = vi.fn(async (input: { readonly value: string }) => input.value.toUpperCase());
  const operation = engine.registerProtectedOperation({
    id: "records.read",
    action: "record.read",
    resource: "record:fixed",
    validateInput: isRecordInput,
    handler
  });
  return { engine, operation, handler };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const startedEngines = new WeakMap<CoreEngine, Promise<void>>();
async function ensureStarted(engine: CoreEngine): Promise<void> {
  if (engine.state === "running") return;
  let pending = startedEngines.get(engine);
  if (!pending) {
    pending = (async () => { await engine.initialize(); await engine.start(); })();
    startedEngines.set(engine, pending);
  }
  await pending;
}


describe("ProtectedOperationExecutor", () => {
  it("executes a handler only after a valid Allow decision", async () => {
    const { engine, operation, handler } = makeEngine();
    await ensureStarted(engine);
    const result = await engine.protectedOperations.execute(operation, caller, { value: "ok" });
    expect(result).toEqual({ status: "executed", value: "OK" });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("never invokes a handler after Deny", async () => {
    const { engine, operation, handler } = makeEngine(async () => deny);
    await ensureStarted(engine);
    const result = await engine.protectedOperations.execute(operation, caller, { value: "no" });
    expect(result).toMatchObject({ status: "denied" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("converts policy errors into denial without invoking the handler", async () => {
    const { engine, operation, handler } = makeEngine(async () => {
      throw new Error("policy unavailable");
    });
    await ensureStarted(engine);
    const result = await engine.protectedOperations.execute(operation, caller, { value: "no" });
    expect(result).toMatchObject({ status: "denied" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("rejects invalid policy decisions", async () => {
    const { engine, operation, handler } = makeEngine(async () => ({
      effect: "permit",
      reason: "not an Allow/Deny decision"
    } as unknown as PolicyDecision));
    await ensureStarted(engine);
    const result = await engine.protectedOperations.execute(operation, caller, { value: "no" });
    expect(result).toMatchObject({ status: "denied" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("does not invoke a handler when the caller is already cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    const { engine, operation, handler } = makeEngine();
    await ensureStarted(engine);
    const result = await engine.protectedOperations.execute(
      operation, caller, { value: "no" }, { signal: controller.signal }
    );
    expect(result).toMatchObject({ status: "denied" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("fails closed when caller cancellation options or signals have hostile getters", async () => {
    const { engine, operation, handler } = makeEngine();
    await ensureStarted(engine);

    const hostileOptions = new Proxy({}, {
      get() { throw new Error("hostile options getter"); }
    });
    await expect(engine.protectedOperations.execute(
      operation, caller, { value: "no" }, hostileOptions as never
    )).resolves.toMatchObject({ status: "denied" });

    const hostileSignal = new Proxy({ aborted: false }, {
      get(target, property, receiver) {
        if (property === "addEventListener") throw new Error("hostile signal getter");
        return Reflect.get(target, property, receiver);
      }
    });
    await expect(engine.protectedOperations.execute(
      operation, { actorId: "hostile-signal" }, { value: "no" },
      { signal: hostileSignal as unknown as AbortSignal }
    )).resolves.toMatchObject({ status: "denied" });

    expect(handler).not.toHaveBeenCalled();
  });

  it("cancels an in-flight policy evaluation and does not invoke the handler", async () => {
    const controller = new AbortController();
    let evaluatorSignal: AbortSignal | undefined;
    const { engine, operation, handler } = makeEngine((_request, options) => {
      evaluatorSignal = options?.signal;
      return new Promise<PolicyDecision>(() => undefined);
    });
    await ensureStarted(engine);
    const pending = engine.protectedOperations.execute(
      operation, caller, { value: "no" }, { signal: controller.signal }
    );
    await Promise.resolve();
    controller.abort();
    const result = await pending;
    expect(result).toMatchObject({ status: "denied" });
    expect(evaluatorSignal?.aborted).toBe(true);
    expect(handler).not.toHaveBeenCalled();
  });

  it("denies on policy timeout and aborts the evaluator signal", async () => {
    vi.useFakeTimers();
    let evaluatorSignal: AbortSignal | undefined;
    const policy = {
      evaluate: (_request: PolicyRequest, options?: { readonly signal?: AbortSignal }) => {
        evaluatorSignal = options?.signal;
        return new Promise<PolicyDecision>(() => undefined);
      }
    };
    const engine = new CoreEngine({ policy, policyTimeoutMs: 20 });
    const handler = vi.fn(async () => "should-not-run");
    const operation = engine.registerProtectedOperation({
      id: "records.timeout",
      action: "record.read",
      resource: "record:timeout",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler
    });
    await ensureStarted(engine);
    const pending = engine.protectedOperations.execute(operation, caller, "x");
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(20);
    expect(await pending).toMatchObject({ status: "denied" });
    expect(evaluatorSignal?.aborted).toBe(true);
    expect(handler).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("validates input before policy evaluation and handler execution", async () => {
    const evaluator = vi.fn(async () => allow);
    const { engine, operation, handler } = makeEngine(evaluator);
    await ensureStarted(engine);
    const result = await engine.protectedOperations.execute(operation, caller, { value: 7 } as never);
    expect(result).toMatchObject({ status: "denied" });
    expect(evaluator).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it("binds the policy decision to the registered operation identity", async () => {
    let observed: PolicyRequest | undefined;
    const { engine, operation, handler } = makeEngine(async (request) => {
      observed = request;
      return allow;
    });
    await ensureStarted(engine);
    await engine.protectedOperations.execute(operation, {
      actorId: "caller-1",
      context: { attributes: { requestedAction: "admin.delete" } }
    }, { value: "ok" });
    expect(observed?.action).toBe("record.read");
    expect(observed?.resource).toBe("record:fixed");
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("rejects forged or cross-executor operation handles", async () => {
    const first = makeEngine();
    const second = makeEngine();
    await ensureStarted(second.engine);
    const result = await second.engine.protectedOperations.execute(
      first.operation as ProtectedOperationHandle<{ readonly value: string }, string>,
      caller,
      { value: "no" }
    );
    expect(result).toMatchObject({ status: "denied" });
    expect(second.handler).not.toHaveBeenCalled();
  });

  it("prevents concurrent duplicate execution with the same request object", async () => {
    let release!: (decision: PolicyDecision) => void;
    const { engine, operation, handler } = makeEngine(() =>
      new Promise<PolicyDecision>((resolve) => { release = resolve; })
    );
    const sameCaller = { actorId: "caller-duplicate" };
    await ensureStarted(engine);
    const first = engine.protectedOperations.execute(operation, sameCaller, { value: "one" });
    await ensureStarted(engine);
    const second = await engine.protectedOperations.execute(operation, sameCaller, { value: "two" });
    expect(second).toMatchObject({ status: "denied" });
    release(allow);
    expect(await first).toEqual({ status: "executed", value: "ONE" });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("does not expose registration or handler references through the module port", async () => {
    const { engine } = makeEngine();
    expect("register" in engine.protectedOperations).toBe(false);
    expect("registerProtectedOperation" in engine.protectedOperations).toBe(false);
  });

  it("passes a cancellation signal to the handler after authorization", async () => {
    let handlerSignal: AbortSignal | undefined;
    const engine = new CoreEngine({ policy: { evaluate: async () => allow } });
    const operation = engine.registerProtectedOperation({
      id: "records.signal",
      action: "record.read",
      resource: "record:signal",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: (_input, context) => {
        handlerSignal = context.signal;
        return "ok";
      }
    });
    const controller = new AbortController();
    await ensureStarted(engine);
    await engine.protectedOperations.execute(operation, caller, "x", { signal: controller.signal });
    expect(handlerSignal).toBeInstanceOf(AbortSignal);
    expect(handlerSignal?.aborted).toBe(false);
  });


  it("rejects duplicate operation identifiers at registration", () => {
    const { engine } = makeEngine();
    expect(() => engine.registerProtectedOperation({
      id: "records.read",
      action: "record.write",
      resource: "record:other",
      validateInput: isRecordInput,
      handler: async (input) => input.value
    })).toThrow(/already registered/);
  });

  it("denies when the caller cancels after Allow resolves but before handler admission", async () => {
    const controller = new AbortController();
    const { engine, operation, handler } = makeEngine(async () => {
      controller.abort();
      return allow;
    });
    await ensureStarted(engine);
    const result = await engine.protectedOperations.execute(
      operation, caller, { value: "no" }, { signal: controller.signal }
    );
    expect(result).toMatchObject({ status: "denied" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("provides modules with only the central execute-only port", async () => {
    const { engine } = makeEngine();
    let modulePort: unknown;
    engine.register({
      id: "domain",
      version: "1.0.0",
      initialize: (context) => { modulePort = context.protectedOperations; }
    });
    await engine.initialize();
    expect(modulePort).toBe(engine.protectedOperations);
    expect(modulePort).not.toHaveProperty("register");
    expect(modulePort).not.toHaveProperty("registerProtectedOperation");
  });

  it("reports handler failure without turning it into an authorization grant", async () => {
    const engine = new CoreEngine({ policy: { evaluate: async () => allow } });
    const handler = vi.fn(() => { throw new Error("handler failed"); });
    const operation = engine.registerProtectedOperation({
      id: "records.failure",
      action: "record.write",
      resource: "record:failure",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler
    });
    await ensureStarted(engine);
    const result = await engine.protectedOperations.execute(operation, caller, "x");
    expect(result).toMatchObject({ status: "failed" });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("rejects protected operations until CoreEngine is running", async () => {
    const { engine, operation, handler } = makeEngine();
    const result = await engine.protectedOperations.execute(operation, caller, { value: "early" });
    expect(result).toMatchObject({ status: "denied" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("does not expose PolicyEngine through ModuleContext", async () => {
    const { engine } = makeEngine();
    let context: unknown;
    engine.register({ id: "policy-isolation", version: "1.0.0", initialize: (ctx) => { context = ctx; } });
    await engine.initialize();
    expect(context).not.toHaveProperty("policy");
    expect(context).toHaveProperty("protectedOperations");
  });

  it("denies an in-flight policy result if shutdown begins before handler admission", async () => {
    let release!: (decision: PolicyDecision) => void;
    const { engine, operation, handler } = makeEngine(() =>
      new Promise<PolicyDecision>((resolve) => { release = resolve; })
    );
    await ensureStarted(engine);
    const pending = engine.protectedOperations.execute(operation, { actorId: "race" }, { value: "x" });
    await Promise.resolve();
    const stopping = engine.stop();
    release(allow);
    expect(await pending).toMatchObject({ status: "denied" });
    expect(handler).not.toHaveBeenCalled();
    await stopping;
  });

  it("passes a detached deeply frozen context snapshot to asynchronous policy", async () => {
    let release!: (decision: PolicyDecision) => void;
    let observed: PolicyRequest | undefined;
    const { engine, operation } = makeEngine(async (request) => {
      observed = request;
      return new Promise<PolicyDecision>((resolve) => { release = resolve; });
    });
    await ensureStarted(engine);
    const attributes = { nested: { label: "before" } };
    const mutableCaller = { actorId: "snapshot", context: { attributes } };
    await ensureStarted(engine);
    const pending = engine.protectedOperations.execute(operation, mutableCaller, { value: "ok" });
    await Promise.resolve();
    attributes.nested.label = "after";
    release(allow);
    await pending;
    expect(observed?.context?.attributes?.nested).toEqual({ label: "before" });
    expect(Object.isFrozen(observed?.context)).toBe(true);
    expect(Object.isFrozen(observed?.context?.attributes)).toBe(true);
    expect(Object.isFrozen(observed?.context?.attributes?.nested)).toBe(true);
  });

  it("fails closed for cyclic policy context before calling PolicyEngine", async () => {
    const evaluator = vi.fn(async () => allow);
    const { engine, operation, handler } = makeEngine(evaluator);
    await ensureStarted(engine);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    await ensureStarted(engine);
    const result = await engine.protectedOperations.execute(
      operation, { actorId: "cycle", context: { attributes: cyclic } }, { value: "x" }
    );
    expect(result).toMatchObject({ status: "denied" });
    expect(evaluator).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it("documents identity-only duplicate suppression: a new caller object is distinct", async () => {
    const { engine, operation, handler } = makeEngine();
    await ensureStarted(engine);
    const firstCaller = { actorId: "same-fields" };
    expect(await engine.protectedOperations.execute(operation, firstCaller, { value: "a" }))
      .toMatchObject({ status: "executed" });
    expect(await engine.protectedOperations.execute(operation, firstCaller, { value: "b" }))
      .toMatchObject({ status: "denied" });
    expect(await engine.protectedOperations.execute(operation, { actorId: "same-fields" }, { value: "c" }))
      .toMatchObject({ status: "executed" });
    expect(handler).toHaveBeenCalledTimes(2);
  });


  it("assigns distinct invocation IDs to repeated executions of one registration", async () => {
    const { engine, operation, handler } = makeEngine();
    await ensureStarted(engine);
    await engine.protectedOperations.execute(operation, { actorId: "first" }, { value: "one" });
    await engine.protectedOperations.execute(operation, { actorId: "second" }, { value: "two" });
    const firstContext = handler.mock.calls[0]?.[1];
    const secondContext = handler.mock.calls[1]?.[1];
    expect(firstContext?.operationId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );
    expect(secondContext?.operationId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );
    expect(firstContext?.operationId).not.toBe(secondContext?.operationId);
  });

  it("drains an admitted handler before allowing module cleanup", async () => {
    let release!: (value: string) => void;
    let signalHandlerStarted!: () => void;
    const handlerStarted = new Promise<void>((resolve) => { signalHandlerStarted = resolve; });
    let handlerSignal: AbortSignal | undefined;
    let moduleStopped = false;
    const engine = new CoreEngine({ policy: { evaluate: async () => allow } });
    engine.register({
      id: "resource-owner",
      version: "1.0.0",
      stop: () => { moduleStopped = true; }
    });
    const handler = vi.fn((_input: string, context: { operationId: string; signal: AbortSignal }) => {
      handlerSignal = context.signal;
      signalHandlerStarted();
      return new Promise<string>((resolve) => { release = resolve; });
    });
    const operation = engine.registerProtectedOperation({
      id: "records.in-flight",
      action: "record.write",
      resource: "record:in-flight",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler
    });
    await ensureStarted(engine);
    const pending = engine.protectedOperations.execute(operation, { actorId: "in-flight" }, "work");
    await handlerStarted;
    expect(handler).toHaveBeenCalledTimes(1);
    const stopping = engine.stop();
    expect(handlerSignal?.aborted).toBe(true);
    expect(moduleStopped).toBe(false);
    release("completed");
    await stopping;
    expect(moduleStopped).toBe(true);
    expect(await pending).toEqual({ status: "executed", value: "completed" });
  });


  it("waits for every concurrently admitted handler before module cleanup", async () => {
    const releases = new Map<string, (value: string) => void>();
    const started = new Set<string>();
    let signalStarted!: () => void;
    const allStarted = new Promise<void>((resolve) => { signalStarted = resolve; });
    let moduleStops = 0;
    const engine = new CoreEngine({ policy: { evaluate: async () => allow } });
    engine.register({
      id: "concurrent-resource-owner",
      version: "1.0.0",
      stop: () => { moduleStops += 1; }
    });
    const operation = engine.registerProtectedOperation({
      id: "records.concurrent",
      action: "record.write",
      resource: "record:concurrent",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: (value) => new Promise<string>((resolve) => {
        releases.set(value, resolve);
        started.add(value);
        if (started.size === 2) signalStarted();
      })
    });
    await ensureStarted(engine);
    const first = engine.protectedOperations.execute(
      operation, { actorId: "concurrent-first" }, "first"
    );
    const second = engine.protectedOperations.execute(
      operation, { actorId: "concurrent-second" }, "second"
    );
    await allStarted;

    const stopping = engine.stop();
    expect(moduleStops).toBe(0);
    releases.get("first")?.("first-done");
    await Promise.resolve();
    expect(moduleStops).toBe(0);

    releases.get("second")?.("second-done");
    await stopping;
    expect(await first).toEqual({ status: "executed", value: "first-done" });
    expect(await second).toEqual({ status: "executed", value: "second-done" });
    expect(moduleStops).toBe(1);
  });

  it("blocks cleanup after a handler drain deadline and observes late settlement without replay", async () => {
    let release!: (value: string) => void;
    let signalHandlerStarted!: () => void;
    const handlerStarted = new Promise<void>((resolve) => { signalHandlerStarted = resolve; });
    let handlerCalls = 0;
    let moduleStops = 0;
    const engine = new CoreEngine({
      policy: { evaluate: async () => allow },
      policyShutdownTimeoutMs: 1_000,
      protectedOperationDrainTimeoutMs: 5
    });
    engine.register({
      id: "resource-owner",
      version: "1.0.0",
      stop: () => { moduleStops += 1; }
    });
    const operation = engine.registerProtectedOperation({
      id: "records.pending",
      action: "record.write",
      resource: "record:pending",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: () => {
        handlerCalls += 1;
        signalHandlerStarted();
        return new Promise<string>((resolve) => { release = resolve; });
      }
    });
    await ensureStarted(engine);
    const pending = engine.protectedOperations.execute(operation, { actorId: "pending" }, "work");
    await handlerStarted;
    await expect(engine.stop()).rejects.toMatchObject({
      code: "PROTECTED_OPERATION_DRAIN_TIMEOUT"
    });
    expect(moduleStops).toBe(0);
    release("late-completion");
    await pending;
    await engine.stop();
    expect(handlerCalls).toBe(1);
    expect(moduleStops).toBe(1);
  });

  it("keeps an unresolved delegate evaluation tracked after wrapper cancellation", async () => {
    let release!: (decision: typeof allow) => void;
    let moduleStops = 0;
    const engine = new CoreEngine({
      policy: {
        evaluate: () => new Promise((resolve) => { release = resolve; })
      },
      policyTimeoutMs: 5_000,
      policyShutdownTimeoutMs: 5,
      protectedOperationDrainTimeoutMs: 1_000
    });
    engine.register({
      id: "policy-resource",
      version: "1.0.0",
      stop: () => { moduleStops += 1; }
    });
    const operation = engine.registerProtectedOperation({
      id: "records.policy-pending",
      action: "record.read",
      resource: "record:policy-pending",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: (value) => value
    });
    await ensureStarted(engine);
    const pending = engine.protectedOperations.execute(
      operation, { actorId: "policy-pending" }, "value"
    );
    await Promise.resolve();
    await expect(engine.stop()).rejects.toMatchObject({
      code: "POLICY_SHUTDOWN_TIMEOUT"
    });
    expect(moduleStops).toBe(0);
    release(allow);
    expect(await pending).toMatchObject({ status: "denied" });
    await engine.stop();
    expect(moduleStops).toBe(1);
  });

  it("fails closed for non-cloneable context values before PolicyEngine", async () => {
    const evaluator = vi.fn(async () => allow);
    const { engine, operation, handler } = makeEngine(evaluator);
    await ensureStarted(engine);
    const result = await engine.protectedOperations.execute(
      operation,
      { actorId: "non-cloneable", context: { attributes: { invalid: new Date() } } },
      { value: "x" }
    );
    expect(result).toMatchObject({ status: "denied" });
    expect(evaluator).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });


  it("rejects new requests after shutdown begins without invoking PolicyEngine", async () => {
    const evaluator = vi.fn(async () => allow);
    const { engine, operation, handler } = makeEngine(evaluator);
    await ensureStarted(engine);
    await engine.stop();
    const result = await engine.protectedOperations.execute(operation, { actorId: "after-stop" }, { value: "x" });
    expect(result).toMatchObject({ status: "denied" });
    expect(evaluator).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it("propagates parent cancellation to policy evaluation and blocks the handler", async () => {
    const controller = new AbortController();
    let evaluatorSignal: AbortSignal | undefined;
    const { engine, operation, handler } = makeEngine((_request, options) => {
      evaluatorSignal = options?.signal;
      return new Promise<PolicyDecision>(() => undefined);
    });
    await ensureStarted(engine);
    const pending = engine.protectedOperations.execute(
      operation, caller, { value: "no" }, { parentSignal: controller.signal }
    );
    await Promise.resolve();
    controller.abort();
    const result = await pending;
    expect(result).toMatchObject({ status: "denied" });
    expect(evaluatorSignal?.aborted).toBe(true);
    expect(handler).not.toHaveBeenCalled();
  });


  it("drains detached and nested child activities before module cleanup", async () => {
    let releaseNested!: () => void;
    let signalNestedStarted!: () => void;
    const nestedStarted = new Promise<void>((resolve) => { signalNestedStarted = resolve; });
    let moduleStops = 0;
    const engine = new CoreEngine({ policy: { evaluate: async () => allow } });
    engine.register({
      id: "child-resource-owner",
      version: "1.0.0",
      stop: () => { moduleStops += 1; }
    });
    const operation = engine.registerProtectedOperation({
      id: "records.child-activity",
      action: "record.write",
      resource: "record:child-activity",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: (_value, context) => {
        // Deliberately detached: the operation scope, not the handler's await
        // chain, owns this work and its nested descendant.
        void context.runChild(async (childContext) => {
          await childContext.runChild(() => new Promise<void>((resolve) => {
            releaseNested = resolve;
            signalNestedStarted();
          }));
        });
        return "handler-returned";
      }
    });
    await ensureStarted(engine);
    const pending = engine.protectedOperations.execute(
      operation, { actorId: "child-activity" }, "work"
    );
    await nestedStarted;

    const stopping = engine.stop();
    expect(moduleStops).toBe(0);
    releaseNested();
    await stopping;

    expect(await pending).toEqual({ status: "executed", value: "handler-returned" });
    expect(moduleStops).toBe(1);
  });

  it("reports detached child failure only after the child settles", async () => {
    let rejectChild!: (error: Error) => void;
    let signalChildStarted!: () => void;
    const childStarted = new Promise<void>((resolve) => { signalChildStarted = resolve; });
    let moduleStops = 0;
    const engine = new CoreEngine({ policy: { evaluate: async () => allow } });
    engine.register({
      id: "child-failure-resource",
      version: "1.0.0",
      stop: () => { moduleStops += 1; }
    });
    const operation = engine.registerProtectedOperation({
      id: "records.child-failure",
      action: "record.write",
      resource: "record:child-failure",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: (_value, context) => {
        void context.runChild(() => new Promise<void>((_resolve, reject) => {
          rejectChild = reject;
          signalChildStarted();
        }));
        return "handler-returned";
      }
    });
    await ensureStarted(engine);
    const pending = engine.protectedOperations.execute(
      operation, { actorId: "child-failure" }, "work"
    );
    await childStarted;

    const stopping = engine.stop();
    expect(moduleStops).toBe(0);
    rejectChild(new Error("private child failure detail"));
    await stopping;

    expect(await pending).toEqual({
      status: "failed",
      reason: "Protected operation handler or child activity failed."
    });
    expect(moduleStops).toBe(1);
  });


  it("closes child registration scopes when their owning task settles", async () => {
    let capturedContext: import("../../src/core/contracts.js").ProtectedOperationChildContext | undefined;
    let lateChildStarted = false;
    const { engine, operation } = makeEngine(async () => allow);
    const scopedOperation = engine.registerProtectedOperation({
      id: "records.closed-child-scope",
      action: "record.write",
      resource: "record:closed-child-scope",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: (_value, context) => {
        capturedContext = context;
        return "finished";
      }
    });
    await ensureStarted(engine);
    const result = await engine.protectedOperations.execute(
      scopedOperation, { actorId: "closed-child-scope" }, "work"
    );
    expect(result).toEqual({ status: "executed", value: "finished" });
    await expect(capturedContext?.runChild(() => {
      lateChildStarted = true;
    })).rejects.toThrow("Child activity scope is already closed.");
    expect(lateChildStarted).toBe(false);
    await engine.stop();
  });


  it("passes the same detached immutable snapshot to validation and the handler", async () => {
    let validatedInput: unknown;
    let handledInput: unknown;
    const original = { value: "before", nested: { label: "stable" } };
    const engine = new CoreEngine({ policy: { evaluate: async () => allow } });
    const operation = engine.registerProtectedOperation({
      id: "records.input-snapshot",
      action: "record.write",
      resource: "record:snapshot",
      validateInput: (value: unknown): value is typeof original => {
        validatedInput = value;
        return typeof value === "object" && value !== null &&
          "value" in value && typeof value.value === "string";
      },
      handler: (value) => {
        handledInput = value;
        return value.value;
      }
    });
    await ensureStarted(engine);
    const result = await engine.protectedOperations.execute(
      operation, { actorId: "snapshot-input" }, original
    );
    original.value = "mutated";
    original.nested.label = "mutated";

    expect(result).toEqual({ status: "executed", value: "before" });
    expect(validatedInput).toBe(handledInput);
    expect(handledInput).not.toBe(original);
    expect(handledInput).toEqual({ value: "before", nested: { label: "stable" } });
    expect(Object.isFrozen(handledInput)).toBe(true);
    expect(Object.isFrozen((handledInput as typeof original).nested)).toBe(true);
  });

  it("fails closed when the validator attempts to mutate the immutable snapshot", async () => {
    const handler = vi.fn(async () => "must-not-run");
    const evaluator = vi.fn(async () => allow);
    const engine = new CoreEngine({ policy: { evaluate: evaluator } });
    const operation = engine.registerProtectedOperation({
      id: "records.mutating-validator",
      action: "record.write",
      resource: "record:mutation",
      validateInput: (value: unknown): value is { value: string } => {
        Object.assign(value as object, { value: "tampered" });
        return true;
      },
      handler
    });
    await ensureStarted(engine);
    const result = await engine.protectedOperations.execute(
      operation, { actorId: "mutating-validator" }, { value: "original" }
    );

    expect(result).toMatchObject({ status: "denied" });
    expect(evaluator).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it("rejects a cyclic operation input before validation and policy", async () => {
    const validator = vi.fn((value: unknown): value is object => true);
    const evaluator = vi.fn(async () => allow);
    const handler = vi.fn(async () => "must-not-run");
    const engine = new CoreEngine({ policy: { evaluate: evaluator } });
    const operation = engine.registerProtectedOperation({
      id: "records.invalid-snapshot",
      action: "record.write",
      resource: "record:invalid",
      validateInput: validator,
      handler
    });
    await ensureStarted(engine);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const result = await engine.protectedOperations.execute(
      operation, { actorId: "invalid-snapshot" }, cyclic
    );

    expect(result).toMatchObject({ status: "denied" });
    expect(validator).not.toHaveBeenCalled();
    expect(evaluator).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it("preserves undefined as a valid protected-operation input", async () => {
    const engine = new CoreEngine({ policy: { evaluate: async () => allow } });
    const handler = vi.fn(async (value: undefined) => value === undefined ? "valid" : "invalid");
    const operation = engine.registerProtectedOperation({
      id: "records.undefined-input",
      action: "record.read",
      resource: "record:undefined",
      validateInput: (value: unknown): value is undefined => value === undefined,
      handler
    });
    await ensureStarted(engine);
    const result = await engine.protectedOperations.execute(
      operation, { actorId: "undefined-input" }, undefined
    );
    expect(result).toEqual({ status: "executed", value: "valid" });
  });
});


describe("protected executor policy decision trust boundary", () => {
  it("does not invoke policy decision getters after authorization", async () => {
    let getterCalls = 0;
    const hostileDecision = Object.defineProperties({}, {
      effect: {
        enumerable: true,
        get() {
          getterCalls += 1;
          throw new Error("decision getter must not execute");
        }
      },
      reason: { enumerable: true, value: "malicious decision" }
    });
    const handler = vi.fn(async () => "must-not-run");
    const executor = new ProtectedOperationExecutor({
      evaluate: async () => hostileDecision as never
    }, () => true);
    const operation = executor.register({
      id: "security.hostile-policy-decision",
      action: "record.read",
      resource: "record:hostile",
      validateInput: (value: unknown): value is { value: string } =>
        typeof value === "object" && value !== null &&
        "value" in value && typeof value.value === "string",
      handler
    });

    const result = await executor.execute(
      operation,
      { actorId: "hostile-policy-test" },
      { value: "safe input" }
    );

    expect(result).toMatchObject({ status: "denied" });
    expect(getterCalls).toBe(0);
    expect(handler).not.toHaveBeenCalled();
  });
});


describe("protected executor caller snapshot trust boundary", () => {
  it("rejects accessor-backed caller identity without invoking its getter", async () => {
    let getterCalls = 0;
    const caller = Object.defineProperty({}, "actorId", {
      enumerable: true,
      get() {
        getterCalls += 1;
        throw new Error("caller getter must not execute");
      }
    });
    const policy = vi.fn(async () => allow);
    const handler = vi.fn(async () => "must-not-run");
    const executor = new ProtectedOperationExecutor({
      evaluate: policy
    }, () => true);
    const operation = executor.register({
      id: "security.hostile-caller",
      action: "record.read",
      resource: "record:caller",
      validateInput: (value: unknown): value is { value: string } =>
        typeof value === "object" && value !== null &&
        "value" in value && typeof value.value === "string",
      handler
    });

    const result = await executor.execute(operation, caller as never, { value: "input" });

    expect(result).toMatchObject({ status: "denied" });
    expect(getterCalls).toBe(0);
    expect(policy).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });
});


describe("protected-operation cancellation cleanup hardening", () => {
  it("denies a non-finite deadline before policy evaluation", async () => {
    const evaluator = vi.fn(async () => allow);
    const { engine, operation, handler } = makeEngine(evaluator);
    await ensureStarted(engine);

    const result = await engine.protectedOperations.execute(
      operation,
      { actorId: "invalid-deadline" },
      { value: "no" },
      { deadlineAt: Number.POSITIVE_INFINITY }
    );

    expect(result).toMatchObject({ status: "denied" });
    expect(evaluator).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
    await engine.stop();
  });

  it("cleans up the parent listener even when caller listener cleanup throws", async () => {
    let parentCleanupCalls = 0;
    const callerSignal = {
      aborted: false,
      addEventListener: () => undefined,
      removeEventListener: () => { throw new Error("caller cleanup failed"); }
    } as unknown as AbortSignal;
    const parentSignal = {
      aborted: false,
      addEventListener: () => undefined,
      removeEventListener: () => { parentCleanupCalls += 1; }
    } as unknown as AbortSignal;
    const { engine, operation } = makeEngine();
    await ensureStarted(engine);

    const result = await engine.protectedOperations.execute(
      operation,
      { actorId: "independent-cleanup" },
      { value: "ok" },
      { signal: callerSignal, parentSignal }
    );

    expect(result).toEqual({ status: "executed", value: "OK" });
    expect(parentCleanupCalls).toBe(1);
    await engine.stop();
  });
});


describe("process-wide child activity budget", () => {
  it("caps concurrent children across executor instances and retains reservations after parent handlers return", async () => {
    let releaseChildren!: () => void;
    const childGate = new Promise<void>((resolve) => { releaseChildren = resolve; });
    let signalAllStarted!: () => void;
    const allStarted = new Promise<void>((resolve) => { signalAllStarted = resolve; });
    let startedCount = 0;
    const pendingExecutions: Promise<unknown>[] = [];

    for (let executorIndex = 0; executorIndex < 4; executorIndex += 1) {
      const executor = new ProtectedOperationExecutor({ evaluate: async () => allow }, () => true);
      const operation = executor.register({
        id: `global-child-budget-${executorIndex}`,
        action: "record.write",
        resource: "record:global-child-budget",
        validateInput: (value: unknown): value is undefined => value === undefined,
        handler: (_value, context) => {
          for (let childIndex = 0; childIndex < 1024; childIndex += 1) {
            void context.runChild(() => {
              startedCount += 1;
              if (startedCount === 4096) signalAllStarted();
              return childGate;
            });
          }
          return "parent-handler-returned";
        }
      });
      pendingExecutions.push(executor.execute(
        operation, { actorId: `global-budget-parent-${executorIndex}` }, undefined
      ));
    }

    await allStarted;
    expect(startedCount).toBe(4096);

    let overflowCallbackCalls = 0;
    let signalOverflowAttempt!: () => void;
    const overflowAttempt = new Promise<void>((resolve) => { signalOverflowAttempt = resolve; });
    let overflowChild!: Promise<void>;
    const overflowExecutor = new ProtectedOperationExecutor({ evaluate: async () => allow }, () => true);
    const overflowOperation = overflowExecutor.register({
      id: "global-child-budget-overflow",
      action: "record.write",
      resource: "record:global-child-budget",
      validateInput: (value: unknown): value is undefined => value === undefined,
      handler: (_value, context) => {
        overflowChild = context.runChild(() => {
          overflowCallbackCalls += 1;
        });
        signalOverflowAttempt();
        return "overflow-parent-returned";
      }
    });
    const overflowExecution = overflowExecutor.execute(
      overflowOperation, { actorId: "global-budget-overflow" }, undefined
    );

    await overflowAttempt;
    await expect(overflowChild).rejects.toThrow(/global child activity concurrency limit/i);
    await expect(overflowExecution).resolves.toMatchObject({ status: "executed" });
    expect(overflowCallbackCalls).toBe(0);
    expect(startedCount).toBe(4096);

    let parentsFinished = false;
    void Promise.all(pendingExecutions).then(() => { parentsFinished = true; });
    await Promise.resolve();
    expect(parentsFinished).toBe(false);

    releaseChildren();
    const results = await Promise.all(pendingExecutions);
    expect(results).toHaveLength(4);
    expect(results.every((result) => (result as { status?: string }).status === "executed")).toBe(true);

    // A rejected admission is not queued or replayed; a new explicit request
    // can use the capacity only after the original child Promises settle.
    let retryCallbackCalls = 0;
    const retryOperation = overflowExecutor.register({
      id: "global-child-budget-explicit-retry",
      action: "record.write",
      resource: "record:global-child-budget",
      validateInput: (value: unknown): value is undefined => value === undefined,
      handler: async (_value, context) => {
        await context.runChild(() => { retryCallbackCalls += 1; });
        return "retried-explicitly";
      }
    });
    await expect(overflowExecutor.execute(
      retryOperation, { actorId: "global-budget-explicit-retry" }, undefined
    )).resolves.toEqual({ status: "executed", value: "retried-explicitly" });
    expect(retryCallbackCalls).toBe(1);
  });

  it("releases reservations exactly once after synchronous throws and asynchronous rejection", async () => {
    const executor = new ProtectedOperationExecutor({ evaluate: async () => allow }, () => true);
    const failingOperation = executor.register({
      id: "global-child-budget-failure",
      action: "record.write",
      resource: "record:global-child-budget",
      validateInput: (value: unknown): value is undefined => value === undefined,
      handler: (_value, context) => {
        void context.runChild(() => { throw new Error("synchronous child failure"); });
        void context.runChild(() => Promise.reject(new Error("asynchronous child failure")));
        return "handler-returned";
      }
    });

    await expect(executor.execute(
      failingOperation, { actorId: "global-budget-failure" }, undefined
    )).resolves.toMatchObject({ status: "failed" });

    let callbackCalls = 0;
    const recoveryOperation = executor.register({
      id: "global-child-budget-recovery",
      action: "record.write",
      resource: "record:global-child-budget",
      validateInput: (value: unknown): value is undefined => value === undefined,
      handler: async (_value, context) => {
        await context.runChild(() => { callbackCalls += 1; });
        return "capacity-recovered";
      }
    });
    await expect(executor.execute(
      recoveryOperation, { actorId: "global-budget-recovery" }, undefined
    )).resolves.toEqual({ status: "executed", value: "capacity-recovered" });
    expect(callbackCalls).toBe(1);
  });
});


describe("protected-operation child activity resource bounds", () => {
  it("rejects child activity beyond the per-operation concurrency limit", async () => {
    let releaseChildren!: () => void;
    const childGate = new Promise<void>((resolve) => { releaseChildren = resolve; });
    let childrenRegistered!: () => void;
    const registered = new Promise<void>((resolve) => { childrenRegistered = resolve; });
    const engine = new CoreEngine({ policy: { evaluate: async () => allow } });
    const operation = engine.registerProtectedOperation({
      id: "records.child-limit",
      action: "record.write",
      resource: "record:bounded",
      validateInput: isRecordInput,
      handler: async (_input, context) => {
        const children = Array.from({ length: 1024 }, () =>
          context.runChild(async () => childGate)
        );
        await expect(context.runChild(async () => undefined))
          .rejects.toThrow(/concurrency limit/i);
        childrenRegistered();
        await Promise.all(children);
        return "bounded";
      }
    });
    await ensureStarted(engine);

    const pending = engine.protectedOperations.execute(
      operation, { actorId: "child-limit" }, { value: "ok" }
    );
    await registered;
    releaseChildren();
    await expect(pending).resolves.toEqual({ status: "executed", value: "bounded" });
    await engine.stop();
  });

  it("rejects child activity beyond the maximum nesting depth", async () => {
    const engine = new CoreEngine({ policy: { evaluate: async () => allow } });
    const operation = engine.registerProtectedOperation({
      id: "records.child-depth",
      action: "record.write",
      resource: "record:depth",
      validateInput: isRecordInput,
      handler: async (_input, context) => {
        const descend = async (scope: typeof context, depth: number): Promise<void> => {
          await scope.runChild(async (childScope) => {
            if (depth === 63) {
              await expect(childScope.runChild(async () => undefined))
                .rejects.toThrow(/nesting limit/i);
              return;
            }
            await descend(childScope, depth + 1);
          });
        };
        await descend(context, 0);
        return "bounded";
      }
    });
    await ensureStarted(engine);

    await expect(engine.protectedOperations.execute(
      operation, { actorId: "child-depth" }, { value: "ok" }
    )).resolves.toEqual({ status: "executed", value: "bounded" });
    await engine.stop();
  });
});


describe("global protected-operation admission bound", () => {
  it("caps admitted handlers across the entire Core Engine", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let allStarted!: () => void;
    const started = new Promise<void>((resolve) => { allStarted = resolve; });
    let startedCount = 0;
    const handler = async () => {
      startedCount += 1;
      if (startedCount === 256) allStarted();
      await gate;
      return "complete";
    };
    const engine = new CoreEngine({ policy: { evaluate: async () => allow } });
    const operation = engine.registerProtectedOperation({
      id: "records.global-limit",
      action: "record.write",
      resource: "record:global",
      validateInput: (value: unknown): value is undefined => value === undefined,
      handler
    });
    await ensureStarted(engine);

    const active = Array.from({ length: 256 }, (_, index) =>
      engine.protectedOperations.execute(
        operation, { actorId: "global-limit-" + index }, undefined
      )
    );
    await started;

    const overflow = await engine.protectedOperations.execute(
      operation, { actorId: "global-limit-overflow" }, undefined
    );
    expect(overflow).toMatchObject({ status: "denied" });
    expect(startedCount).toBe(256);

    release();
    const results = await Promise.all(active);
    expect(results).toHaveLength(256);
    expect(results.every((result) => result.status === "executed")).toBe(true);
    await engine.stop();
  });
});


describe("synchronous child callback failure", () => {
  it("observes a detached child rejection when its callback throws synchronously", async () => {
    const engine = new CoreEngine({ policy: { evaluate: async () => allow } });
    const operation = engine.registerProtectedOperation({
      id: "records.sync-child-throw",
      action: "record.write",
      resource: "record:sync-child-throw",
      validateInput: isRecordInput,
      handler: (_input, context) => {
        void context.runChild(() => {
          throw new Error("synchronous child failure");
        });
        return "handler-completed";
      }
    });
    await ensureStarted(engine);

    await expect(engine.protectedOperations.execute(
      operation, { actorId: "sync-child-throw" }, { value: "ok" }
    )).resolves.toEqual({
      status: "failed",
      reason: "Protected operation handler or child activity failed."
    });
    await engine.stop();
  });
});


describe("child registration after cancellation", () => {
  it("rejects new descendants after the parent operation is cancelled", async () => {
    const callerController = new AbortController();
    let releaseChild!: () => void;
    const childGate = new Promise<void>((resolve) => { releaseChild = resolve; });
    let childStarted!: () => void;
    const started = new Promise<void>((resolve) => { childStarted = resolve; });
    const nestedHandler = vi.fn(async () => "must-not-run");

    const engine = new CoreEngine({ policy: { evaluate: async () => allow } });
    const operation = engine.registerProtectedOperation({
      id: "records.cancelled-child-registration",
      action: "record.write",
      resource: "record:cancelled",
      validateInput: isRecordInput,
      handler: async (_input, context) => {
        const child = context.runChild(async (childContext) => {
          childStarted();
          await childGate;
          await expect(childContext.runChild(nestedHandler))
            .rejects.toThrow(/closed after cancellation/i);
        });
        await child;
        return "completed";
      }
    });
    await ensureStarted(engine);

    const pending = engine.protectedOperations.execute(
      operation,
      { actorId: "cancelled-child-registration" },
      { value: "ok" },
      { signal: callerController.signal }
    );
    await started;
    callerController.abort();
    releaseChild();

    await expect(pending).resolves.toEqual({ status: "executed", value: "completed" });
    expect(nestedHandler).not.toHaveBeenCalled();
    await engine.stop();
  });
});


describe("protected-operation registration trust boundary", () => {
  it("rejects accessor-backed registration fields without invoking getters", () => {
    let getterCalls = 0;
    const definition = {
      id: "security.accessor-registration",
      action: "record.read",
      resource: "record:accessor",
      validateInput: (value: unknown): value is string => typeof value === "string",
      get handler() {
        getterCalls += 1;
        throw new Error("handler getter must not run");
      }
    };
    const executor = new ProtectedOperationExecutor({ evaluate: async () => allow }, () => true);
    expect(() => executor.register(definition as never)).toThrow(/registration is invalid/i);
    expect(getterCalls).toBe(0);
  });

  it("pins registration fields against mutation after registration", async () => {
    const executor = new ProtectedOperationExecutor({ evaluate: async () => allow }, () => true);
    const originalHandler = vi.fn(async () => "original");
    const replacementHandler = vi.fn(async () => "replacement");
    const definition = {
      id: "security.pinned-registration",
      action: "record.read",
      resource: "record:pinned",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: originalHandler
    };
    const operation = executor.register(definition);
    definition.action = "admin.delete";
    definition.resource = "record:mutated";
    definition.handler = replacementHandler;
    const result = await executor.execute(operation, { actorId: "pinned" }, "input");
    expect(result).toEqual({ status: "executed", value: "original" });
    expect(originalHandler).toHaveBeenCalledTimes(1);
    expect(replacementHandler).not.toHaveBeenCalled();
  });
});


describe("ProtectedOperationExecutor invocation identity", () => {
  it("preserves the registered operation identity separately from each unique invocation", async () => {
    const observedIds: string[] = [];
    const observedDefinitionIds: string[] = [];
    const engine = new CoreEngine({ policy: { evaluate: async () => allow } });
    const operation = engine.registerProtectedOperation({
      id: "records.unique-id",
      action: "record.read",
      resource: "record:unique",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async (_input, context) => {
        observedIds.push(context.operationId);
        observedDefinitionIds.push(context.operationDefinitionId);
        return "ok";
      }
    });
    await ensureStarted(engine);
    await engine.protectedOperations.execute(operation, { actorId: "one" }, "a");
    await engine.protectedOperations.execute(operation, { actorId: "two" }, "b");
    expect(observedIds).toHaveLength(2);
    expect(observedIds[0]).not.toBe(observedIds[1]);
    expect(observedIds.every((id) => id !== operation.id)).toBe(true);
    expect(observedDefinitionIds).toEqual([operation.id, operation.id]);
    await engine.stop();
  });
});


describe("process-wide protected-operation admission bound", () => {
  it("caps admitted handlers across multiple executor instances and retains capacity until child work settles", async () => {
    let releaseHandlers!: () => void;
    const handlerGate = new Promise<void>((resolve) => { releaseHandlers = resolve; });
    let releaseChild!: () => void;
    const childGate = new Promise<void>((resolve) => { releaseChild = resolve; });
    let allStarted!: () => void;
    const started = new Promise<void>((resolve) => { allStarted = resolve; });
    let childStarted!: () => void;
    const childIsStarted = new Promise<void>((resolve) => { childStarted = resolve; });
    let parentSettled!: () => void;
    const parentHasSettled = new Promise<void>((resolve) => { parentSettled = resolve; });
    let startedCount = 0;
    let firstExecutionCompleted = false;
    const pending: Promise<unknown>[] = [];

    try {
      for (let executorIndex = 0; executorIndex < 4; executorIndex += 1) {
        const executor = new ProtectedOperationExecutor(
          { evaluate: async () => allow },
          () => true
        );
        const operation = executor.register({
          id: `records.process-wide-limit-${executorIndex}`,
          action: "record.write",
          resource: "record:process-wide",
          validateInput: (value: unknown): value is undefined => value === undefined,
          handler: async (_value, context) => {
            startedCount += 1;
            if (startedCount === 256) allStarted();
            if (executorIndex === 0 && startedCount === 1) {
              void context.runChild(async () => {
                childStarted();
                await childGate;
              });
              parentSettled();
              return "parent-settled-before-child";
            }
            await handlerGate;
            return "complete";
          }
        });

        for (let operationIndex = 0; operationIndex < 64; operationIndex += 1) {
          const execution = executor.execute(
            operation,
            { actorId: `process-wide-${executorIndex}-${operationIndex}` },
            undefined
          );
          if (executorIndex === 0 && operationIndex === 0) {
            void execution.then(() => { firstExecutionCompleted = true; });
          }
          pending.push(execution);
        }
      }

      await Promise.all([allStarted, childIsStarted, parentHasSettled]);
      await Promise.resolve();
      expect(startedCount).toBe(256);
      expect(firstExecutionCompleted).toBe(false);

      const overflowExecutor = new ProtectedOperationExecutor(
        { evaluate: async () => allow },
        () => true
      );
      const overflowHandler = vi.fn(async () => "must-not-run");
      const overflowOperation = overflowExecutor.register({
        id: "records.process-wide-overflow",
        action: "record.write",
        resource: "record:process-wide",
        validateInput: (value: unknown): value is undefined => value === undefined,
        handler: overflowHandler
      });

      const overflow = await overflowExecutor.execute(
        overflowOperation,
        { actorId: "process-wide-257" },
        undefined
      );
      expect(overflow).toMatchObject({ status: "denied" });
      expect(overflowHandler).not.toHaveBeenCalled();
      expect(startedCount).toBe(256);

      releaseChild();
      releaseHandlers();
      const results = await Promise.all(pending);
      expect(results).toHaveLength(256);
      expect(results.every((result) => result.status === "executed")).toBe(true);
      expect(firstExecutionCompleted).toBe(true);

      const retry = await overflowExecutor.execute(
        overflowOperation,
        { actorId: "process-wide-after-release" },
        undefined
      );
      expect(retry).toEqual({ status: "executed", value: "must-not-run" });
      expect(overflowHandler).toHaveBeenCalledTimes(1);
      expect(startedCount).toBe(256);
    } finally {
      // Always release blocked handlers and child work so a failed assertion
      // cannot leak reservations or affect later tests.
      releaseChild();
      releaseHandlers();
      await Promise.allSettled(pending);
    }
  });

  it("releases the process-wide reservation after a handler failure", async () => {
    const executor = new ProtectedOperationExecutor(
      { evaluate: async () => allow },
      () => true
    );
    const failing = executor.register({
      id: "records.process-wide-handler-failure",
      action: "record.write",
      resource: "record:process-wide-failure",
      validateInput: (value: unknown): value is undefined => value === undefined,
      handler: () => { throw new Error("handler failed"); }
    });
    await expect(executor.execute(
      failing, { actorId: "process-wide-handler-failure" }, undefined
    )).resolves.toMatchObject({ status: "failed" });

    const recovery = executor.register({
      id: "records.process-wide-handler-recovery",
      action: "record.write",
      resource: "record:process-wide-recovery",
      validateInput: (value: unknown): value is undefined => value === undefined,
      handler: async () => "capacity-recovered"
    });
    await expect(executor.execute(
      recovery, { actorId: "process-wide-handler-recovery" }, undefined
    )).resolves.toEqual({ status: "executed", value: "capacity-recovered" });
  });
});

describe("process-wide protected-operation admission across executor instances", () => {
  it("caps admitted handlers across multiple executor instances and releases capacity after settlement", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let signalAllStarted!: () => void;
    const allStarted = new Promise<void>((resolve) => { signalAllStarted = resolve; });
    let startedCount = 0;
    const pending: Promise<unknown>[] = [];
    const executors: ProtectedOperationExecutor[] = [];

    const releaseGateAndSettle = async (): Promise<void> => {
      release();
      await Promise.allSettled(pending);
    };

    try {
      for (let executorIndex = 0; executorIndex < 4; executorIndex += 1) {
        const executor = new ProtectedOperationExecutor({ evaluate: async () => allow }, () => true);
        executors.push(executor);
        const operation = executor.register({
          id: `multi-executor-global-limit-${executorIndex}`,
          action: "record.write",
          resource: "record:multi-executor-global-limit",
          validateInput: (value: unknown): value is undefined => value === undefined,
          handler: async () => {
            startedCount += 1;
            if (startedCount === 256) signalAllStarted();
            await gate;
            return "complete";
          }
        });

        for (let operationIndex = 0; operationIndex < 64; operationIndex += 1) {
          pending.push(executor.execute(
            operation,
            { actorId: `multi-executor-${executorIndex}-${operationIndex}` },
            undefined
          ));
        }
      }

      await allStarted;
      expect(startedCount).toBe(256);
      expect(executors.reduce((total, executor) => total + executor.activeHandlerCount, 0)).toBe(256);

      const fifthExecutor = new ProtectedOperationExecutor({ evaluate: async () => allow }, () => true);
      const overflowHandler = vi.fn(async () => "must-not-run");
      const overflowOperation = fifthExecutor.register({
        id: "multi-executor-global-limit-overflow",
        action: "record.write",
        resource: "record:multi-executor-global-limit",
        validateInput: (value: unknown): value is undefined => value === undefined,
        handler: overflowHandler
      });

      const overflow = await fifthExecutor.execute(
        overflowOperation,
        { actorId: "multi-executor-overflow" },
        undefined
      );
      expect(overflow).toMatchObject({ status: "denied" });
      expect(overflowHandler).not.toHaveBeenCalled();
      expect(startedCount).toBe(256);

      await releaseGateAndSettle();
      expect(pending).toHaveLength(256);
      expect((await Promise.all(pending)).every(
        (result) => (result as { status?: string }).status === "executed"
      )).toBe(true);
      expect(executors.reduce((total, executor) => total + executor.activeHandlerCount, 0)).toBe(0);

      const recovery = await fifthExecutor.execute(
        overflowOperation,
        { actorId: "multi-executor-after-release" },
        undefined
      );
      expect(recovery).toEqual({ status: "executed", value: "must-not-run" });
      expect(overflowHandler).toHaveBeenCalledTimes(1);
    } finally {
      await releaseGateAndSettle();
    }
  });
});

describe("process-wide protected-operation admission release paths", () => {
  it("releases global capacity after synchronous and asynchronous handler failures", async () => {
    const executor = new ProtectedOperationExecutor({ evaluate: async () => allow }, () => true);
    const syncFailure = executor.register({
      id: "global-admission-sync-handler-failure",
      action: "record.write",
      resource: "record:failure",
      validateInput: (value: unknown): value is undefined => value === undefined,
      handler: () => { throw new Error("sync handler failure"); }
    });
    const asyncFailure = executor.register({
      id: "global-admission-async-handler-failure",
      action: "record.write",
      resource: "record:failure",
      validateInput: (value: unknown): value is undefined => value === undefined,
      handler: async () => { throw new Error("async handler failure"); }
    });
    const recovery = executor.register({
      id: "global-admission-handler-failure-recovery",
      action: "record.write",
      resource: "record:failure",
      validateInput: (value: unknown): value is undefined => value === undefined,
      handler: async () => "capacity-recovered"
    });

    await expect(executor.execute(syncFailure, { actorId: "sync-failure" }, undefined))
      .resolves.toMatchObject({ status: "failed" });
    await expect(executor.execute(asyncFailure, { actorId: "async-failure" }, undefined))
      .resolves.toMatchObject({ status: "failed" });
    await expect(executor.execute(recovery, { actorId: "failure-recovery" }, undefined))
      .resolves.toEqual({ status: "executed", value: "capacity-recovered" });
    expect(executor.activeHandlerCount).toBe(0);
  });

  it("retains admission while a cancelled handler's registered child remains unsettled", async () => {
    const controller = new AbortController();
    let releaseChild!: () => void;
    const childGate = new Promise<void>((resolve) => { releaseChild = resolve; });
    let signalChildStarted!: () => void;
    const childStarted = new Promise<void>((resolve) => { signalChildStarted = resolve; });
    const executor = new ProtectedOperationExecutor({ evaluate: async () => allow }, () => true);
    const operation = executor.register({
      id: "global-admission-cancelled-child-retention",
      action: "record.write",
      resource: "record:child-retention",
      validateInput: (value: unknown): value is undefined => value === undefined,
      handler: (_input, context) => {
        void context.runChild(async () => {
          signalChildStarted();
          await childGate;
        });
        return "handler-returned";
      }
    });

    let settled = false;
    const pending = executor.execute(
      operation,
      { actorId: "cancelled-child-retention" },
      undefined,
      { signal: controller.signal }
    ).then((result) => {
      settled = true;
      return result;
    });

    try {
      await childStarted;
      controller.abort();
      await Promise.resolve();
      expect(executor.activeHandlerCount).toBe(1);
      expect(settled).toBe(false);
    } finally {
      releaseChild();
    }

    await expect(pending).resolves.toEqual({ status: "executed", value: "handler-returned" });
    expect(executor.activeHandlerCount).toBe(0);
  });
});
