import { afterEach, describe, expect, it, vi } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import { InMemoryEventBus } from "../../src/core/event-bus.js";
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

  it("denies a late Allow when shutdown starts during policy evaluation", async () => {
    let signalPolicyStarted!: () => void;
    const policyStarted = new Promise<void>((resolve) => { signalPolicyStarted = resolve; });
    let release!: (decision: PolicyDecision) => void;
    let evaluatorSignal: AbortSignal | undefined;
    const { engine, operation, handler } = makeEngine((_request, options) => {
      evaluatorSignal = options?.signal;
      signalPolicyStarted();
      return new Promise<PolicyDecision>((resolve) => { release = resolve; });
    });

    await ensureStarted(engine);
    const pending = engine.protectedOperations.execute(
      operation,
      { actorId: "shutdown-during-policy" },
      { value: "x" }
    );
    await policyStarted;

    const stopping = engine.stop();
    expect(evaluatorSignal?.aborted).toBe(true);

    // Resolve with Allow after shutdown has closed admission and cancelled evaluation.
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


  it("assigns a distinct operationId to every invocation of one registration", async () => {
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

  it("aborts and drains an already-admitted handler before module cleanup", async () => {
    let release!: (value: string) => void;
    let signalHandlerStarted!: () => void;
    const handlerStarted = new Promise<void>((resolve) => { signalHandlerStarted = resolve; });
    let handlerSignal: AbortSignal | undefined;
    const engine = new CoreEngine({
      policy: { evaluate: async () => allow },
      protectedOperationShutdown: { drainDeadlineMs: 10 }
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
    const moduleStop = vi.fn(async () => undefined);
    engine.register({ id: "cleanup-probe", version: "1.0.0", stop: moduleStop });
    await ensureStarted(engine);
    const pending = engine.protectedOperations.execute(operation, { actorId: "in-flight" }, "work");
    await handlerStarted;
    expect(handler).toHaveBeenCalledTimes(1);

    const stopping = engine.stop();
    await expect(stopping).rejects.toMatchObject({ code: "PROTECTED_OPERATION_DRAIN_TIMEOUT" });
    expect(handlerSignal?.aborted).toBe(true);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(moduleStop).not.toHaveBeenCalled();

    release("completed");
    expect(await pending).toEqual({ status: "executed", value: "completed" });
    await engine.stop();
    expect(moduleStop).toHaveBeenCalledTimes(1);
    expect(engine.state).toBe("stopped");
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


});



describe("ENG-002 error classification", () => {
  it("keeps handler failure as an operation result and module cleanup failure as a CoreError", async () => {
    let cleanupCalls = 0;
    const engine = new CoreEngine({ policy: { evaluate: async () => allow } });
    const operation = engine.registerProtectedOperation({
      id: "records.fail",
      action: "record.write",
      resource: "record:1",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async () => { throw new Error("handler failure"); }
    });
    await ensureStarted(engine);
    const result = await engine.protectedOperations.execute(operation, { actorId: "handler-failure" }, "x");
    expect(result).toMatchObject({ status: "failed" });
    await expect(engine.stop()).resolves.toBeUndefined();

    const cleanupEngine = new CoreEngine();
    cleanupEngine.register({ id: "cleanup-worker", version: "1.0.0", stop: () => {
      cleanupCalls += 1;
      throw new Error("module cleanup failure");
    }});
    await cleanupEngine.initialize();
    await expect(cleanupEngine.stop()).rejects.toMatchObject({ code: "MODULE_STOP_FAILED" });
    expect(cleanupCalls).toBe(1);
  });
});

describe("ENG-002 invocation identity", () => {
  it("creates a distinct UUID for each handler invocation, not the registration ID", async () => {
    const seen: string[] = [];
    const engine = new CoreEngine({ policy: { evaluate: async () => allow } });
    const operation = engine.registerProtectedOperation({
      id: "records.read",
      action: "record.read",
      resource: "record:1",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async (_input, context) => { seen.push(context.operationId); return context.operationId; }
    });
    await ensureStarted(engine);
    const first = await engine.protectedOperations.execute(operation, { actorId: "caller-a" }, "one");
    const second = await engine.protectedOperations.execute(operation, { actorId: "caller-b" }, "two");
    expect(first.status).toBe("executed");
    expect(second.status).toBe("executed");
    expect(seen).toHaveLength(2);
    expect(seen[0]).not.toBe("records.read");
    expect(seen[1]).not.toBe("records.read");
    expect(seen[0]).not.toBe(seen[1]);
    await engine.stop();
  });
});



describe("ENG-002 cancellation provenance", () => {
  it("preserves first and subsequent cancellation causes through runtime shutdown", async () => {
    vi.useFakeTimers();
    let handlerStarted!: () => void;
    let release!: () => void;
    let readProvenance!: () => readonly { readonly code: string }[];
    const started = new Promise<void>((resolve) => { handlerStarted = resolve; });
    const callerSignal = new AbortController();
    const parentSignal = new AbortController();
    const engine = new CoreEngine({
      policy: { evaluate: async () => allow },
      protectedOperationShutdown: { drainDeadlineMs: 5 }
    });
    const operation = engine.registerProtectedOperation({
      id: "records.cancel-provenance",
      action: "record.write",
      resource: "record:cancel",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: (_input, context) => {
        readProvenance = context.getCancellationProvenance;
        handlerStarted();
        return new Promise<void>((resolve) => { release = resolve; });
      }
    });
    await ensureStarted(engine);
    const execution = engine.protectedOperations.execute(
      operation, { actorId: "cancel-provenance" }, "x",
      { signal: callerSignal.signal, parentSignal: parentSignal.signal }
    );
    await started;

    callerSignal.abort();
    parentSignal.abort();
    const stopping = engine.stop();
    await vi.advanceTimersByTimeAsync(5);
    await expect(stopping).rejects.toMatchObject({ code: "PROTECTED_OPERATION_DRAIN_TIMEOUT" });
    expect(readProvenance().map((cause) => cause.code)).toEqual([
      "CALLER_CANCELLED", "PARENT_CANCELLED", "RUNTIME_SHUTDOWN"
    ]);

    release();
    await execution;
    await engine.stop();
  });
});


describe("ENG-002 invocation lifecycle correlation", () => {
  it("emits correlated intent and terminal outcome lifecycle events", async () => {
    const events = new InMemoryEventBus();
    const moduleEvents = new InMemoryEventBus();
    let moduleObservedPrivateEvent = false;
    let resolveIntent!: () => void;
    let resolveOutcome!: () => void;
    const intentSeen = new Promise<void>((resolve) => { resolveIntent = resolve; });
    const outcomeSeen = new Promise<void>((resolve) => { resolveOutcome = resolve; });
    let intentPayload: Record<string, unknown> | undefined;
    let outcomePayload: Record<string, unknown> | undefined;
    events.subscribe("protected-operation.intent", (event) => {
      intentPayload = event.payload as Record<string, unknown>;
      resolveIntent();
    });
    events.subscribe("protected-operation.outcome", (event) => {
      outcomePayload = event.payload as Record<string, unknown>;
      resolveOutcome();
    });
    const engine = new CoreEngine({
      events: moduleEvents,
      protectedOperationLifecycleEvents: events,
      policy: { evaluate: async () => allow }
    });
    engine.register({
      id: "lifecycle-event-isolation",
      version: "1.0.0",
      initialize: (context) => {
        context.events.subscribe("protected-operation.intent", () => { moduleObservedPrivateEvent = true; });
      }
    });
    const operation = engine.registerProtectedOperation({
      id: "records.event-correlation",
      action: "record.write",
      resource: "record:event",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async () => "ok"
    });
    await ensureStarted(engine);
    await engine.protectedOperations.execute(operation, { actorId: "event-correlation" }, "x");
    await Promise.all([intentSeen, outcomeSeen]);
    expect(intentPayload).toMatchObject({
      operationDefinitionId: operation.id,
      lifecycleState: "ADMITTED"
    });
    expect(outcomePayload).toMatchObject({
      operationDefinitionId: operation.id,
      lifecycleState: "SETTLED_SUCCEEDED"
    });
    expect(intentPayload?.operationId).toBe(outcomePayload?.operationId);
    expect(moduleObservedPrivateEvent).toBe(false);
  });
});


describe("ENG-002 child capability boundary", () => {
  it("provides only invocation and registered-child tracking capabilities, not raw Runtime resources", async () => {
    let contextKeys: string[] = [];
    const engine = new CoreEngine({ policy: { evaluate: async () => allow } });
    const operation = engine.registerProtectedOperation({
      id: "records.capability-boundary",
      action: "record.read",
      resource: "record:capability",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: (_input, context) => {
        contextKeys = Object.keys(context).sort();
        return "ok";
      }
    });
    await ensureStarted(engine);
    await engine.protectedOperations.execute(operation, { actorId: "capability-boundary" }, "x");
    expect(contextKeys).toEqual([
      "getCancellationProvenance", "operationDefinitionId", "operationId", "runChildActivity", "signal"
    ]);
    await engine.stop();
  });
});


describe("ENG-002 registered child activity drain", () => {
  it("keeps module cleanup blocked until a detached child activity settles", async () => {
    const engine = new CoreEngine({
      policy: { evaluate: async () => allow },
      protectedOperationShutdown: { drainDeadlineMs: 5 }
    });
    let childSignal: AbortSignal | undefined;
    let releaseChild!: () => void;
    let signalChildStarted!: () => void;
    const childStarted = new Promise<void>((resolve) => { signalChildStarted = resolve; });
    const childGate = new Promise<void>((resolve) => { releaseChild = resolve; });
    let childWork!: Promise<string>;
    const moduleStop = vi.fn();

    engine.register({
      id: "child-drain-probe",
      version: "1.0.0",
      stop: moduleStop
    });
    const operation = engine.registerProtectedOperation({
      id: "records.detached-child-drain",
      action: "record.write",
      resource: "record:child-drain",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: (_input, context) => {
        childWork = context.runChildActivity(async (signal) => {
          childSignal = signal;
          signalChildStarted();
          await childGate;
          return "child-settled";
        });
        return "parent-settled";
      }
    });

    await ensureStarted(engine);
    const parentResult = await engine.protectedOperations.execute(
      operation,
      { actorId: "child-drain-test" },
      "input"
    );
    await childStarted;

    expect(parentResult).toEqual({ status: "executed", value: "parent-settled" });
    expect(moduleStop).not.toHaveBeenCalled();

    const stopping = engine.stop();
    expect(childSignal?.aborted).toBe(true);
    await expect(stopping).rejects.toMatchObject({
      code: "PROTECTED_OPERATION_DRAIN_TIMEOUT"
    });
    expect(moduleStop).not.toHaveBeenCalled();

    releaseChild();
    await expect(childWork).resolves.toBe("child-settled");
    await engine.stop();

    expect(moduleStop).toHaveBeenCalledTimes(1);
    expect(engine.state).toBe("stopped");
  });
});
