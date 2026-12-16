import { afterEach, describe, expect, it, vi } from "vitest";
import { ProtectedOperationExecutor } from "../../src/core/protected-operation-executor.js";
import { CoreEngine } from "../../src/core/core-engine.js";
import type {
  PolicyDecision,
  PolicyRequest,
  ProtectedOperationChildContext,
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
    const engine = new CoreEngine({ policy: { evaluate: async () => allow } });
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
    engine.register({
      id: "cleanup-probe",
      version: "1.0.0",
      stop: moduleStop
    });
    await ensureStarted(engine);
    const pending = engine.protectedOperations.execute(operation, { actorId: "in-flight" }, "work");
    await handlerStarted;
    expect(handler).toHaveBeenCalledTimes(1);
    let stopSettled = false;
    const stopping = engine.stop().then(() => { stopSettled = true; });
    await Promise.resolve();
    expect(handlerSignal?.aborted).toBe(true);
    expect(stopSettled).toBe(false);
    expect(moduleStop).not.toHaveBeenCalled();
    release("completed");
    await stopping;
    expect(stopSettled).toBe(true);
    expect(await pending).toEqual({ status: "executed", value: "completed" });
    expect(moduleStop).toHaveBeenCalledTimes(1);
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

describe("ProtectedOperationExecutor trust boundaries", () => {
  it("rejects Proxy and accessor-backed registrations without invoking traps or getters", () => {
    const engine = new CoreEngine();
    let trapCalls = 0;
    let getterCalls = 0;
    const trap = () => {
      trapCalls += 1;
      throw new Error("registration Proxy trap must not execute");
    };
    const proxied = new Proxy({
      id: "records.proxy",
      action: "record.read",
      resource: "record:proxy",
      validateInput: () => true,
      handler: () => undefined
    }, {
      ownKeys: trap,
      getOwnPropertyDescriptor: trap,
      getPrototypeOf: trap
    });
    const accessor = Object.defineProperty({
      action: "record.read",
      resource: "record:accessor",
      validateInput: () => true,
      handler: () => undefined
    }, "id", {
      enumerable: true,
      get() {
        getterCalls += 1;
        return "records.accessor";
      }
    });
    expect(() => engine.registerProtectedOperation(proxied as never)).toThrow(/non-Proxy data record/i);
    expect(() => engine.registerProtectedOperation(accessor as never)).toThrow(/own enumerable data properties/i);
    expect(trapCalls).toBe(0);
    expect(getterCalls).toBe(0);
  });

  it("rejects Proxy and accessor-backed callers before policy evaluation", async () => {
    const evaluate = vi.fn(async () => allow);
    const { engine, operation } = makeEngine(evaluate);
    await engine.initialize();
    await engine.start();
    let trapCalls = 0;
    let getterCalls = 0;
    const trap = () => {
      trapCalls += 1;
      throw new Error("caller Proxy trap must not execute");
    };
    const proxied = new Proxy({ actorId: "caller-1" }, {
      ownKeys: trap,
      getOwnPropertyDescriptor: trap,
      getPrototypeOf: trap
    });
    const accessor = Object.defineProperty({}, "actorId", {
      enumerable: true,
      get() {
        getterCalls += 1;
        return "caller-1";
      }
    });
    await expect(engine.protectedOperations.execute(operation, proxied as never, { value: "x" }))
      .resolves.toMatchObject({ status: "denied" });
    await expect(engine.protectedOperations.execute(operation, accessor as never, { value: "x" }))
      .resolves.toMatchObject({ status: "denied" });
    expect(trapCalls).toBe(0);
    expect(getterCalls).toBe(0);
    expect(evaluate).not.toHaveBeenCalled();
    await engine.stop();
  });

  it("rejects Proxy, accessor-backed input, and unsafe options before policy evaluation", async () => {
    const evaluate = vi.fn(async () => allow);
    const { engine, operation } = makeEngine(evaluate);
    await engine.initialize();
    await engine.start();
    let trapCalls = 0;
    let getterCalls = 0;
    const trap = () => {
      trapCalls += 1;
      throw new Error("input Proxy trap must not execute");
    };
    const proxiedInput = new Proxy({ value: "x" }, {
      ownKeys: trap,
      getOwnPropertyDescriptor: trap,
      getPrototypeOf: trap
    });
    const accessorInput = Object.defineProperty({}, "value", {
      enumerable: true,
      get() {
        getterCalls += 1;
        return "x";
      }
    });
    const proxiedOptions = new Proxy({}, {
      ownKeys: trap,
      getOwnPropertyDescriptor: trap,
      getPrototypeOf: trap
    });
    await expect(engine.protectedOperations.execute(operation, { actorId: "caller-1" }, proxiedInput as never))
      .resolves.toMatchObject({ status: "denied" });
    await expect(engine.protectedOperations.execute(operation, { actorId: "caller-1" }, accessorInput as never))
      .resolves.toMatchObject({ status: "denied" });
    await expect(engine.protectedOperations.execute(operation, { actorId: "caller-1" }, { value: "x" }, proxiedOptions as never))
      .resolves.toMatchObject({ status: "denied" });
    expect(trapCalls).toBe(0);
    expect(getterCalls).toBe(0);
    expect(evaluate).not.toHaveBeenCalled();
    await engine.stop();
  });
});

describe("ProtectedOperationExecutor bounded registration and validation", () => {
  it("fails closed when a runtime validator returns a Promise instead of true", async () => {
    const evaluate = vi.fn(async () => allow);
    const handler = vi.fn(async () => "should-not-run");
    const engine = new CoreEngine({ policy: { evaluate } });
    const operation = engine.registerProtectedOperation({
      id: "records.async-validator",
      action: "record.read",
      resource: "record:fixed",
      validateInput: (() => Promise.resolve(true)) as unknown as (value: unknown) => value is { value: string },
      handler
    });
    await ensureStarted(engine);
    const result = await engine.protectedOperations.execute(
      operation, { actorId: "caller-async-validator" }, { value: "x" }
    );
    expect(result).toMatchObject({ status: "denied" });
    expect(evaluate).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
    await engine.stop();
  });

  it("bounds operation registration and rejects malformed action metadata", () => {
    const engine = new CoreEngine();
    const definition = (id: string) => ({
      id,
      action: "record.read",
      resource: "record:fixed",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: (value: string) => value
    });
    for (let index = 0; index < 1_024; index += 1) {
      engine.registerProtectedOperation(definition(`records.operation-${index}`));
    }
    expect(() => engine.registerProtectedOperation(definition("records.operation-overflow")))
      .toThrow(/capacity/i);
    expect(() => engine.registerProtectedOperation({
      ...definition("records.invalid-action"),
      action: " record.read"
    })).toThrow(/registration is invalid/i);
    expect(() => engine.registerProtectedOperation({
      ...definition("records.control-action"),
      action: "record." + String.fromCharCode(0) + "read"
    })).toThrow(/registration is invalid/i);
  });
});

describe("ProtectedOperationExecutor capacity", () => {
  it("bounds concurrent policy-and-handler admission and drains admitted requests", async () => {
    const { engine, operation, handler } = makeEngine((_request, options) =>
      new Promise<PolicyDecision>((resolve) => {
        const signal = options?.signal;
        if (!signal || signal.aborted) {
          resolve(deny);
          return;
        }
        signal.addEventListener("abort", () => resolve(deny), { once: true });
      })
    );
    await ensureStarted(engine);
    const pending = Array.from({ length: 256 }, (_, index) =>
      engine.protectedOperations.execute(
        operation,
        { actorId: `capacity-${index}` },
        { value: "x" }
      )
    );
    const overflow = await engine.protectedOperations.execute(
      operation,
      { actorId: "capacity-overflow" },
      { value: "x" }
    );
    expect(overflow).toMatchObject({ status: "denied", reason: expect.stringMatching(/capacity/i) });
    await engine.stop();
    const results = await Promise.all(pending);
    expect(results).toHaveLength(256);
    expect(results.every((result) => result.status === "denied")).toBe(true);
    expect(handler).not.toHaveBeenCalled();
  });
});

describe("ProtectedOperationExecutor child activity lifecycle", () => {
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
    let capturedContext: ProtectedOperationChildContext | undefined;
    let lateChildStarted = false;
    const { engine } = makeEngine();
    const operation = engine.registerProtectedOperation({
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
    await expect(engine.protectedOperations.execute(
      operation, { actorId: "closed-child-scope" }, "work"
    )).resolves.toEqual({ status: "executed", value: "finished" });
    await expect(capturedContext?.runChild(() => {
      lateChildStarted = true;
    })).rejects.toThrow(/scope is already closed/i);
    expect(lateChildStarted).toBe(false);
    await engine.stop();
  });

  it("rejects child activity beyond the per-operation concurrency limit", async () => {
    let releaseChildren!: () => void;
    const childGate = new Promise<void>((resolve) => { releaseChildren = resolve; });
    let signalRegistered!: () => void;
    const registered = new Promise<void>((resolve) => { signalRegistered = resolve; });
    const engine = new CoreEngine({ policy: { evaluate: async () => allow } });
    const operation = engine.registerProtectedOperation({
      id: "records.child-limit",
      action: "record.write",
      resource: "record:bounded",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async (_input, context) => {
        const children = Array.from({ length: 1_024 }, () =>
          context.runChild(async () => childGate)
        );
        await expect(context.runChild(async () => undefined))
          .rejects.toThrow(/concurrency limit/i);
        signalRegistered();
        await Promise.all(children);
        return "bounded";
      }
    });
    await ensureStarted(engine);

    const pending = engine.protectedOperations.execute(
      operation, { actorId: "child-limit" }, "ok"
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
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async (_input, context) => {
        const descend = async (scope: ProtectedOperationChildContext, depth: number): Promise<void> => {
          if (depth === 64) {
            await expect(scope.runChild(async () => undefined)).rejects.toThrow(/nesting limit/i);
            return;
          }
          await scope.runChild(async (childScope) => descend(childScope, depth + 1));
        };
        await descend(context, 0);
        return "bounded";
      }
    });
    await ensureStarted(engine);
    await expect(engine.protectedOperations.execute(
      operation, { actorId: "child-depth" }, "ok"
    )).resolves.toEqual({ status: "executed", value: "bounded" });
    await engine.stop();
  });
});

describe("ProtectedOperationExecutor process-wide admission budgets", () => {
  it("caps admitted operations across executor instances", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let signalAllStarted!: () => void;
    const allStarted = new Promise<void>((resolve) => { signalAllStarted = resolve; });
    let startedCount = 0;
    const pending: Promise<unknown>[] = [];

    for (let index = 0; index < 256; index += 1) {
      const executor = new ProtectedOperationExecutor({ evaluate: async () => allow }, () => true);
      const operation = executor.register({
        id: `records.global-${index}`,
        action: "record.write",
        resource: "record:global",
        validateInput: (value: unknown): value is undefined => value === undefined,
        handler: async () => {
          startedCount += 1;
          if (startedCount === 256) signalAllStarted();
          await gate;
          return "complete";
        }
      });
      pending.push(executor.execute(operation, { actorId: `global-${index}` }, undefined));
    }
    await allStarted;

    const overflowExecutor = new ProtectedOperationExecutor({ evaluate: async () => allow }, () => true);
    const overflowOperation = overflowExecutor.register({
      id: "records.global-overflow",
      action: "record.write",
      resource: "record:global",
      validateInput: (value: unknown): value is undefined => value === undefined,
      handler: async () => "must-not-run"
    });
    await expect(overflowExecutor.execute(
      overflowOperation, { actorId: "global-overflow" }, undefined
    )).resolves.toMatchObject({ status: "denied", reason: expect.stringMatching(/concurrency limit/i) });

    release();
    const results = await Promise.all(pending);
    expect(results).toHaveLength(256);
    expect(results.every((result) => (result as { status?: string }).status === "executed")).toBe(true);
  });

  it("caps detached child work across executor instances and releases the budget on settlement", async () => {
    let releaseChildren!: () => void;
    const childGate = new Promise<void>((resolve) => { releaseChildren = resolve; });
    let signalAllStarted!: () => void;
    const allStarted = new Promise<void>((resolve) => { signalAllStarted = resolve; });
    let startedCount = 0;
    const parents: Promise<unknown>[] = [];

    for (let index = 0; index < 4; index += 1) {
      const executor = new ProtectedOperationExecutor({ evaluate: async () => allow }, () => true);
      const operation = executor.register({
        id: `records.child-global-${index}`,
        action: "record.write",
        resource: "record:child-global",
        validateInput: (value: unknown): value is undefined => value === undefined,
        handler: (_value, context) => {
          for (let child = 0; child < 1_024; child += 1) {
            void context.runChild(() => {
              startedCount += 1;
              if (startedCount === 4_096) signalAllStarted();
              return childGate;
            });
          }
          return "parent-returned";
        }
      });
      parents.push(executor.execute(operation, { actorId: `child-parent-${index}` }, undefined));
    }
    await allStarted;

    const overflowExecutor = new ProtectedOperationExecutor({ evaluate: async () => allow }, () => true);
    const overflowOperation = overflowExecutor.register({
      id: "records.child-global-overflow",
      action: "record.write",
      resource: "record:child-global",
      validateInput: (value: unknown): value is undefined => value === undefined,
      handler: async (_value, context) => {
        await expect(context.runChild(() => undefined)).rejects.toThrow(/global child activity concurrency limit/i);
        return "overflow-parent";
      }
    });
    await expect(overflowExecutor.execute(
      overflowOperation, { actorId: "child-overflow" }, undefined
    )).resolves.toEqual({ status: "executed", value: "overflow-parent" });

    releaseChildren();
    const results = await Promise.all(parents);
    expect(results).toHaveLength(4);
    expect(results.every((result) => (result as { status?: string }).status === "executed")).toBe(true);

    let retryCalls = 0;
    const retryOperation = overflowExecutor.register({
      id: "records.child-global-retry",
      action: "record.write",
      resource: "record:child-global",
      validateInput: (value: unknown): value is undefined => value === undefined,
      handler: async (_value, context) => {
        await context.runChild(() => { retryCalls += 1; });
        return "retried";
      }
    });
    await expect(overflowExecutor.execute(
      retryOperation, { actorId: "child-retry" }, undefined
    )).resolves.toEqual({ status: "executed", value: "retried" });
    expect(retryCalls).toBe(1);
  });
});


describe("Protected operation AbortSignal intrinsic boundary", () => {
  it("does not let a policy delegate forge an un-aborted state after caller cancellation", async () => {
    const controller = new AbortController();
    const handler = vi.fn(async (input: { readonly value: string }) => input.value);
    const executor = new ProtectedOperationExecutor({
      evaluate: (_request, options) => new Promise<PolicyDecision>((resolve) => {
        options!.signal!.addEventListener("abort", () => {
          Object.defineProperty(options!.signal!, "aborted", {
            configurable: true,
            value: false
          });
          resolve(allow);
        }, { once: true });
      })
    }, () => true);
    const operation = executor.register({
      id: "records.abort-signal-forgery",
      action: "record.read",
      resource: "record:forgery",
      validateInput: isRecordInput,
      handler
    });
    const pending = executor.execute(
      operation, caller, { value: "must-not-run" }, { signal: controller.signal }
    );
    await Promise.resolve();
    controller.abort();
    const result = await pending;
    expect(result).toMatchObject({ status: "denied" });
    expect(handler).not.toHaveBeenCalled();
  });
});

describe("Protected operation native AbortSignal brand validation", () => {
  it("rejects prototype-forged caller signals without invoking the handler", async () => {
    const fakeSignal = Object.create(AbortSignal.prototype) as AbortSignal;
    const handler = vi.fn(async (input: { readonly value: string }) => input.value);
    const executor = new ProtectedOperationExecutor({ evaluate: async () => allow }, () => true);
    const operation = executor.register({
      id: "records.fake-abort-signal",
      action: "record.read",
      resource: "record:fake-signal",
      validateInput: isRecordInput,
      handler
    });
    const result = await executor.execute(operation, caller, { value: "no" }, { signal: fakeSignal });
    expect(result).toMatchObject({ status: "denied" });
    expect(handler).not.toHaveBeenCalled();
  });
});
