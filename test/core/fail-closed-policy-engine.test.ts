import { afterEach, describe, expect, it, vi } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import { FailClosedPolicyEngine, snapshotPolicyDecision } from "../../src/core/fail-closed-policy-engine.js";
import type { PolicyRequest } from "../../src/core/contracts.js";

const request: PolicyRequest = {
  actorId: "test-actor",
  action: "record.read",
  resource: "record:123"
};

afterEach(() => {
  vi.useRealTimers();
});

describe("FailClosedPolicyEngine", () => {
  it("rejects proxied records before invoking reflection traps in the public request validator", async () => {
    const { isValidPolicyRequest } = await import("../../src/core/fail-closed-policy-engine.js");
    let trapCalls = 0;
    const trap = () => {
      trapCalls += 1;
      throw new Error("Proxy trap must not execute");
    };
    const hostile = new Proxy({ ...request }, {
      get: trap,
      ownKeys: trap,
      getOwnPropertyDescriptor: trap,
      getPrototypeOf: trap
    });
    expect(isValidPolicyRequest(hostile)).toBe(false);
    expect(trapCalls).toBe(0);
  });

  it("preserves an explicit allow decision from the evaluator", async () => {
    const policy = new FailClosedPolicyEngine({
      evaluate: async () => ({ effect: "allow", reason: "Explicit test grant." })
    });
    await expect(policy.evaluate(request)).resolves.toEqual({
      effect: "allow",
      reason: "Explicit test grant."
    });
  });

  it("converts synchronous throws and rejected evaluations into deny decisions", async () => {
    const synchronous = new FailClosedPolicyEngine({
      evaluate: () => { throw new Error("sync evaluator failure"); }
    });
    const asynchronous = new FailClosedPolicyEngine({
      evaluate: async () => { throw new Error("async evaluator failure"); }
    });
    await expect(synchronous.evaluate(request)).resolves.toMatchObject({ effect: "deny" });
    await expect(asynchronous.evaluate(request)).resolves.toMatchObject({ effect: "deny" });
  });

  it("denies when an evaluator does not complete before the configured timeout", async () => {
    vi.useFakeTimers();
    const policy = new FailClosedPolicyEngine({
      evaluate: () => new Promise<never>(() => undefined)
    }, 25);
    const decision = policy.evaluate(request);
    await vi.advanceTimersByTimeAsync(25);
    await expect(decision).resolves.toEqual({
      effect: "deny",
      reason: "Policy evaluation timed out; access denied."
    });
  });

  it("applies the fail-closed boundary to an injected CoreEngine policy", async () => {
    const engine = new CoreEngine({
      policy: { evaluate: async () => { throw new Error("policy unavailable"); } }
    });
    await expect(engine.policy.evaluate(request)).resolves.toMatchObject({ effect: "deny" });
  });

  it("rejects an invalid timeout configuration", () => {
    expect(() => new FailClosedPolicyEngine({ evaluate: async () => ({
      effect: "deny",
      reason: "unused"
    }) }, 0)).toThrow(/positive safe integer/);
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["invalid effect", { effect: "permit", reason: "not a valid effect" }],
    ["missing effect", { reason: "missing effect" }],
    ["missing reason", { effect: "allow" }],
    ["empty reason", { effect: "allow", reason: "   " }],
    ["array", []],
    ["primitive", "allow"]
  ])("converts %s evaluator output into deny", async (_label, output) => {
    const policy = new FailClosedPolicyEngine({
      evaluate: async () => output as never
    });
    await expect(policy.evaluate(request)).resolves.toMatchObject({ effect: "deny" });
  });

  it.each([
    ["missing actor", { action: "record.read", resource: "record:123" }],
    ["blank actor", { actorId: "  ", action: "record.read", resource: "record:123" }],
    ["missing action", { actorId: "actor-1", resource: "record:123" }],
    ["blank action", { actorId: "actor-1", action: " ", resource: "record:123" }],
    ["missing resource", { actorId: "actor-1", action: "record.read" }],
    ["blank resource", { actorId: "actor-1", action: "record.read", resource: " " }],
    ["null context", { actorId: "actor-1", action: "record.read", resource: "record:123", context: null }],
    ["array context", { actorId: "actor-1", action: "record.read", resource: "record:123", context: [] }],
    ["array attributes", { actorId: "actor-1", action: "record.read", resource: "record:123", context: { attributes: [] } }],
    ["blank attribute key", { actorId: "actor-1", action: "record.read", resource: "record:123", context: { attributes: { " ": "value" } } }]
  ])("denies malformed policy request: %s", async (_label, invalidRequest) => {
    let evaluatorCalls = 0;
    const policy = new FailClosedPolicyEngine({
      evaluate: async () => {
        evaluatorCalls += 1;
        return { effect: "allow", reason: "should not be reached" };
      }
    });
    await expect(policy.evaluate(invalidRequest as never)).resolves.toMatchObject({ effect: "deny" });
    expect(evaluatorCalls).toBe(0);
  });

  it("accepts the documented context envelope with opaque attributes", async () => {
    const evaluator = vi.fn(async () => ({ effect: "allow" as const, reason: "context accepted" }));
    const policy = new FailClosedPolicyEngine({ evaluate: evaluator });
    const contextualRequest: PolicyRequest = {
      ...request,
      context: { attributes: { tenant: "tenant-a", clearance: 3 } }
    };
    await expect(policy.evaluate(contextualRequest)).resolves.toEqual({
      effect: "allow",
      reason: "context accepted"
    });
    expect(evaluator).toHaveBeenCalledWith(expect.objectContaining({ actorId: contextualRequest.actorId }), expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });
});


describe("Policy snapshot and cancellation regressions", () => {
  it("passes a detached deeply immutable request snapshot", async () => {
    const original: PolicyRequest = {
      ...request,
      context: { attributes: { nested: { level: 1 } } }
    };
    let received: PolicyRequest | undefined;
    const policy = new FailClosedPolicyEngine({
      evaluate: async (input) => {
        received = input;
        return { effect: "allow", reason: "snapshot accepted" };
      }
    });
    const evaluation = policy.evaluate(original);
    (original.context!.attributes!.nested as { level: number }).level = 99;
    await expect(evaluation).resolves.toMatchObject({ effect: "allow" });
    expect(received?.context?.attributes?.nested).toEqual({ level: 1 });
    expect(Object.isFrozen(received)).toBe(true);
    expect(Object.isFrozen(received?.context)).toBe(true);
    expect(Object.isFrozen(received?.context?.attributes?.nested)).toBe(true);
  });

  it("snapshots an evaluator decision immediately when the evaluator settles", async () => {
    const mutable = { effect: "allow" as const, reason: "approved" };
    const policy = new FailClosedPolicyEngine({ evaluate: async () => mutable });
    const decision = await policy.evaluate(request);
    mutable.effect = "deny";
    mutable.reason = "changed later";
    expect(decision).toEqual({ effect: "allow", reason: "approved" });
    expect(Object.isFrozen(decision)).toBe(true);
  });

  it("aborts the delegate signal at timeout before returning deny", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const policy = new FailClosedPolicyEngine({
      evaluate: (_input, options) => {
        signal = options!.signal;
        return new Promise<never>(() => undefined);
      }
    }, 25);
    const result = policy.evaluate(request);
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(25);
    await expect(result).resolves.toMatchObject({
      effect: "deny",
      reason: "Policy evaluation timed out; access denied."
    });
    expect(signal?.aborted).toBe(true);
  });

  it("denies unsupported mutable values instead of passing them through", async () => {
    const evaluator = vi.fn(async () => ({ effect: "allow" as const, reason: "unexpected" }));
    const policy = new FailClosedPolicyEngine({ evaluate: evaluator });
    const invalid = {
      ...request,
      context: { attributes: { map: new Map([["key", "value"]]) } }
    };
    await expect(policy.evaluate(invalid)).resolves.toMatchObject({ effect: "deny" });
    expect(evaluator).not.toHaveBeenCalled();
  });
});


describe("cooperative evaluator cancellation", () => {
  it("stops evaluator work after the AbortSignal is aborted by the deadline", async () => {
    vi.useFakeTimers();
    let workTicks = 0;
    let stoppedByAbort = false;
    let signal: AbortSignal | undefined;
    let evaluatorStarted!: () => void;
    const started = new Promise<void>((resolve) => { evaluatorStarted = resolve; });

    const policy = new FailClosedPolicyEngine({
      evaluate: (_input, options) => {
        signal = options!.signal;
        return new Promise<{ effect: "deny"; reason: string }>((resolve) => {
          const interval = setInterval(() => { workTicks += 1; }, 1);
          evaluatorStarted();
          signal!.addEventListener("abort", () => {
            stoppedByAbort = true;
            clearInterval(interval);
            resolve({ effect: "deny", reason: "Evaluator cooperatively stopped." });
          }, { once: true });
        });
      }
    }, 25);

    const decision = policy.evaluate(request);
    await started;
    await vi.advanceTimersByTimeAsync(25);
    await expect(decision).resolves.toEqual({
      effect: "deny",
      reason: "Policy evaluation timed out; access denied."
    });

    expect(signal?.aborted).toBe(true);
    expect(stoppedByAbort).toBe(true);
    const ticksAtSettlement = workTicks;
    await vi.advanceTimersByTimeAsync(100);
    expect(workTicks).toBe(ticksAtSettlement);
  });
});


describe("FailClosedPolicyEngine caller and parent cancellation", () => {
  it("does not invoke the evaluator when caller cancellation precedes evaluation", async () => {
    const controller = new AbortController();
    controller.abort();
    const evaluator = vi.fn(async () => ({
      effect: "allow" as const,
      reason: "must not execute"
    }));
    const policy = new FailClosedPolicyEngine({ evaluate: evaluator });
    await expect(policy.evaluate(request, { signal: controller.signal }))
      .resolves.toMatchObject({ effect: "deny" });
    expect(evaluator).not.toHaveBeenCalled();
  });

  it("propagates caller cancellation to a cooperative evaluator", async () => {
    const controller = new AbortController();
    let observedSignal: AbortSignal | undefined;
    let evaluatorStarted!: () => void;
    const started = new Promise<void>((resolve) => { evaluatorStarted = resolve; });
    const policy = new FailClosedPolicyEngine({
      evaluate: (_input, options) => new Promise((resolve) => {
        observedSignal = options?.signal;
        evaluatorStarted();
        observedSignal?.addEventListener("abort", () => {
          resolve({ effect: "deny", reason: "cooperatively stopped" });
        }, { once: true });
      })
    });

    const decision = policy.evaluate(request, { signal: controller.signal });
    await started;
    controller.abort();
    await expect(decision).resolves.toMatchObject({ effect: "deny" });
    expect(observedSignal?.aborted).toBe(true);
  });

  it("does not allow cancellation after a settled result to rewrite that result", async () => {
    const controller = new AbortController();
    const policy = new FailClosedPolicyEngine({
      evaluate: async () => ({ effect: "allow", reason: "completed first" })
    });
    const result = await policy.evaluate(request, { signal: controller.signal });
    controller.abort();
    expect(result).toEqual({ effect: "allow", reason: "completed first" });
  });

  it("denies an expired parent deadline without invoking the evaluator", async () => {
    const evaluator = vi.fn(async () => ({
      effect: "allow" as const,
      reason: "must not execute"
    }));
    const policy = new FailClosedPolicyEngine({ evaluate: evaluator });
    await expect(policy.evaluate(request, { deadlineAt: performance.now() - 1 }))
      .resolves.toMatchObject({ effect: "deny" });
    expect(evaluator).not.toHaveBeenCalled();
  });

  it("distinguishes parent cancellation from caller cancellation", async () => {
    const parent = new AbortController();
    const policy = new FailClosedPolicyEngine({
      evaluate: (_input, options) => new Promise((resolve) => {
        options?.signal?.addEventListener("abort", () => {
          resolve({ effect: "deny", reason: "stopped" });
        }, { once: true });
      })
    });
    const decision = policy.evaluate(request, { parentSignal: parent.signal });
    parent.abort();
    await expect(decision).resolves.toMatchObject({
      effect: "deny",
      reason: "Parent operation cancelled policy evaluation; access denied."
    });
  });


  it("ignores a late Allow from an evaluator after caller cancellation", async () => {
    const controller = new AbortController();
    let release!: (decision: { effect: "allow"; reason: string }) => void;
    let evaluatorStarted!: () => void;
    const started = new Promise<void>((resolve) => { evaluatorStarted = resolve; });
    let observedSignal: AbortSignal | undefined;
    const policy = new FailClosedPolicyEngine({
      evaluate: (_input, options) => {
        observedSignal = options?.signal;
        evaluatorStarted();
        return new Promise((resolve) => { release = resolve; });
      }
    });

    const pending = policy.evaluate(request, { signal: controller.signal });
    await started;
    controller.abort();

    await expect(pending).resolves.toEqual({
      effect: "deny",
      reason: "Policy evaluation cancelled by caller; access denied."
    });
    expect(observedSignal?.aborted).toBe(true);

    // The evaluator is deliberately non-cooperative and resolves after cancellation.
    release({ effect: "allow", reason: "late grant must be ignored" });
    await Promise.resolve();
    await Promise.resolve();
  });


  it("waits for actual non-cooperative evaluator settlement during shutdown", async () => {
    let release!: (decision: { effect: "allow"; reason: string }) => void;
    let evaluatorStarted!: () => void;
    const started = new Promise<void>((resolve) => { evaluatorStarted = resolve; });
    let observedSignal: AbortSignal | undefined;
    let delegateShutdownCalls = 0;
    const delegate = {
      evaluate: (_input: typeof request, options?: { signal?: AbortSignal }) => {
        observedSignal = options?.signal;
        evaluatorStarted();
        return new Promise<{ effect: "allow"; reason: string }>((resolve) => {
          release = resolve;
        });
      },
      shutdown: async () => { delegateShutdownCalls += 1; }
    };
    const policy = new FailClosedPolicyEngine(delegate);
    const inFlight = policy.evaluate(request);
    await started;

    let shutdownSettled = false;
    const shutdown = policy.shutdown().then(() => { shutdownSettled = true; });
    await expect(inFlight).resolves.toEqual({
      effect: "deny",
      reason: "Runtime shutdown cancelled policy evaluation; access denied."
    });
    expect(observedSignal?.aborted).toBe(true);
    expect(delegateShutdownCalls).toBe(0);
    await Promise.resolve();
    expect(shutdownSettled).toBe(false);

    // The caller-facing result is already deny, but shutdown waits for delegate settlement.
    release({ effect: "allow", reason: "late grant must remain ignored" });
    await shutdown;
    expect(shutdownSettled).toBe(true);
    expect(delegateShutdownCalls).toBe(1);
  });

  it("blocks new evaluations and cancels active work during policy runtime shutdown", async () => {
    let evaluatorStarted!: () => void;
    const started = new Promise<void>((resolve) => { evaluatorStarted = resolve; });
    let observedSignal: AbortSignal | undefined;
    const delegate = {
      evaluate: (_input: typeof request, options?: { signal?: AbortSignal }) =>
        new Promise<{ effect: "deny"; reason: string }>((resolve) => {
          observedSignal = options?.signal;
          evaluatorStarted();
          observedSignal?.addEventListener("abort", () => {
            resolve({ effect: "deny", reason: "stopped" });
          }, { once: true });
        }),
      shutdown: async () => undefined
    };
    const policy = new FailClosedPolicyEngine(delegate);
    const inFlight = policy.evaluate(request);
    await started;
    await policy.shutdown();
    await expect(inFlight).resolves.toMatchObject({ effect: "deny" });
    expect(observedSignal?.aborted).toBe(true);
    await expect(policy.evaluate(request)).resolves.toMatchObject({
      effect: "deny",
      reason: "Policy runtime is shutting down; access denied."
    });
  });

});


describe("Policy decision trust boundary", () => {
  it("rejects a Proxy decision before running reflection traps", () => {
    let trapCalls = 0;
    const trap = () => {
      trapCalls += 1;
      return undefined;
    };
    const decision = new Proxy(
      { effect: "allow" as const, reason: "untrusted" },
      { get: trap, getPrototypeOf: trap, ownKeys: trap, getOwnPropertyDescriptor: trap }
    );
    expect(snapshotPolicyDecision(decision)).toBeUndefined();
    expect(trapCalls).toBe(0);
  });

  it("rejects accessor-backed decisions without invoking getters", async () => {
    let getterCalls = 0;
    const decision = {
      get effect() {
        getterCalls += 1;
        return "allow";
      },
      reason: "untrusted"
    };
    const policy = new FailClosedPolicyEngine({
      evaluate: async () => decision as never
    });
    await expect(policy.evaluate(request)).resolves.toMatchObject({ effect: "deny" });
    expect(getterCalls).toBe(0);
  });
});

describe("Policy cancellation reason trust boundary", () => {
  it("does not execute Proxy traps supplied as AbortController reasons", async () => {
    const controller = new AbortController();
    let trapCalls = 0;
    const trap = () => {
      trapCalls += 1;
      throw new Error("Abort reason Proxy trap must not execute");
    };
    const hostileReason = new Proxy({ code: "RUNTIME_SHUTDOWN" }, {
      get: trap,
      has: trap,
      getOwnPropertyDescriptor: trap,
      getPrototypeOf: trap
    });
    const policy = new FailClosedPolicyEngine({
      evaluate: () => new Promise<never>(() => undefined)
    }, 5_000);

    const decision = policy.evaluate(request, { signal: controller.signal });
    controller.abort(hostileReason);

    await expect(decision).resolves.toEqual({
      effect: "deny",
      reason: "Policy evaluation cancelled by caller; access denied."
    });
    expect(trapCalls).toBe(0);
  });

  it("does not invoke an accessor on a caller-supplied AbortController reason", async () => {
    const controller = new AbortController();
    let getterCalls = 0;
    const hostileReason = Object.defineProperty({}, "code", {
      enumerable: true,
      get() {
        getterCalls += 1;
        throw new Error("Abort reason getter must not execute");
      }
    });
    const policy = new FailClosedPolicyEngine({
      evaluate: () => new Promise<never>(() => undefined)
    }, 5_000);

    const decision = policy.evaluate(request, { signal: controller.signal });
    controller.abort(hostileReason);

    await expect(decision).resolves.toEqual({
      effect: "deny",
      reason: "Policy evaluation cancelled by caller; access denied."
    });
    expect(getterCalls).toBe(0);
  });
});

describe("Public policy request validator trust boundary", () => {
  it("rejects accessor-backed request and nested context fields without invoking getters", async () => {
    const { isValidPolicyRequest } = await import("../../src/core/fail-closed-policy-engine.js");
    let getterCalls = 0;
    const accessorRequest = Object.defineProperties({}, {
      actorId: {
        enumerable: true,
        get() {
          getterCalls += 1;
          return "actor-1";
        }
      },
      action: { enumerable: true, value: "record.read" },
      resource: { enumerable: true, value: "record:123" }
    });
    const nestedContext = Object.defineProperty({}, "attributes", {
      enumerable: true,
      get() {
        getterCalls += 1;
        return { role: "admin" };
      }
    });
    const nestedAccessorRequest = {
      actorId: "actor-1",
      action: "record.read",
      resource: "record:123",
      context: nestedContext
    };

    expect(isValidPolicyRequest(accessorRequest)).toBe(false);
    expect(isValidPolicyRequest(nestedAccessorRequest)).toBe(false);
    expect(getterCalls).toBe(0);
  });
});

describe("Policy decision resource boundary", () => {
  it("rejects oversized decision reasons and converts them to deny", async () => {
    const oversized = {
      effect: "allow",
      reason: "x".repeat(16_385)
    };
    expect(snapshotPolicyDecision(oversized)).toBeUndefined();

    const policy = new FailClosedPolicyEngine({
      evaluate: async () => oversized as never
    });
    await expect(policy.evaluate(request)).resolves.toMatchObject({ effect: "deny" });
  });
});

describe("Policy evaluation options trust boundary", () => {
  it("denies Proxy and accessor-backed options without executing traps or getters", async () => {
    let trapCalls = 0;
    const trap = () => {
      trapCalls += 1;
      throw new Error("Policy options Proxy trap must not execute");
    };
    const proxied = new Proxy({}, {
      get: trap,
      ownKeys: trap,
      getOwnPropertyDescriptor: trap,
      getPrototypeOf: trap
    });
    let getterCalls = 0;
    const accessor = Object.defineProperty({}, "deadlineAt", {
      enumerable: true,
      get() {
        getterCalls += 1;
        return performance.now() + 1_000;
      }
    });
    const delegate = { evaluate: vi.fn(async () => ({ effect: "allow", reason: "allowed" } as const)) };
    const policy = new FailClosedPolicyEngine(delegate);

    await expect(policy.evaluate(request, proxied as never)).resolves.toMatchObject({ effect: "deny" });
    await expect(policy.evaluate(request, accessor as never)).resolves.toMatchObject({ effect: "deny" });
    expect(trapCalls).toBe(0);
    expect(getterCalls).toBe(0);
    expect(delegate.evaluate).not.toHaveBeenCalled();
  });

  it("accepts a plain data options object containing a native AbortSignal", async () => {
    const controller = new AbortController();
    const policy = new FailClosedPolicyEngine({
      evaluate: async () => ({ effect: "allow", reason: "allowed" })
    });
    await expect(policy.evaluate(request, { signal: controller.signal }))
      .resolves.toEqual({ effect: "allow", reason: "allowed" });
  });
});

describe("Policy delegate adapter trust boundary", () => {
  it("rejects proxied delegates before invoking reflection traps", () => {
    let trapCalls = 0;
    const trap = () => {
      trapCalls += 1;
      throw new Error("Policy delegate Proxy trap must not execute");
    };
    const delegate = new Proxy({
      evaluate: async () => ({ effect: "allow", reason: "allowed" })
    }, {
      get: trap,
      ownKeys: trap,
      getOwnPropertyDescriptor: trap,
      getPrototypeOf: trap
    });
    expect(() => new FailClosedPolicyEngine(delegate as never)).toThrow(/non-Proxy object/i);
    expect(trapCalls).toBe(0);
  });

  it("rejects accessor-backed delegate methods without invoking getters", () => {
    let getterCalls = 0;
    const delegate = Object.defineProperty({}, "evaluate", {
      enumerable: true,
      get() {
        getterCalls += 1;
        return async () => ({ effect: "allow", reason: "allowed" });
      }
    });
    expect(() => new FailClosedPolicyEngine(delegate as never)).toThrow(/data properties/i);
    expect(getterCalls).toBe(0);
  });
});

describe("AbortSignal intrinsic access boundary", () => {
  it("does not invoke caller-overridden signal accessors or listener methods", async () => {
    const controller = new AbortController();
    let hostileReads = 0;
    for (const key of ["aborted", "reason", "addEventListener", "removeEventListener"]) {
      Object.defineProperty(controller.signal, key, {
        configurable: true,
        get() {
          hostileReads += 1;
          throw new Error("overridden AbortSignal property must not execute");
        }
      });
    }
    const policy = new FailClosedPolicyEngine({
      evaluate: () => new Promise<never>(() => undefined)
    }, 5_000);
    const pending = policy.evaluate(request, { signal: controller.signal });
    controller.abort({ code: "CALLER_CANCELLED" });
    await expect(pending).resolves.toMatchObject({ effect: "deny" });
    expect(hostileReads).toBe(0);
  });
});

describe("FailClosedPolicyEngine capacity", () => {
  it("bounds active delegate evaluations and cancels admitted work on shutdown", async () => {
    const delegate = {
      evaluate: vi.fn((_request: PolicyRequest, options?: { readonly signal?: AbortSignal }) =>
        new Promise<{ effect: "allow" | "deny"; reason: string }>((resolve) => {
          const signal = options?.signal;
          if (!signal || signal.aborted) {
            resolve({ effect: "deny", reason: "cancelled" });
            return;
          }
          signal.addEventListener("abort", () => {
            resolve({ effect: "deny", reason: "cancelled" });
          }, { once: true });
        })
      )
    };
    const policy = new FailClosedPolicyEngine(delegate, 60_000);
    const pending = Array.from({ length: 256 }, () => policy.evaluate(request));
    await expect(policy.evaluate(request)).resolves.toMatchObject({
      effect: "deny",
      reason: expect.stringMatching(/capacity/i)
    });
    expect(delegate.evaluate).toHaveBeenCalledTimes(256);
    await policy.shutdown();
    const decisions = await Promise.all(pending);
    expect(decisions).toHaveLength(256);
    expect(decisions.every((decision) => decision.effect === "deny")).toBe(true);
  });
});


describe("Policy delegate cannot forge its internal AbortSignal state", () => {
  it("preserves caller cancellation when the delegate shadows its signal aborted property", async () => {
    const caller = new AbortController();
    let evaluatorStarted!: () => void;
    const started = new Promise<void>((resolve) => { evaluatorStarted = resolve; });
    const policy = new FailClosedPolicyEngine({
      evaluate: (_input, options) => {
        Object.defineProperty(options!.signal!, "aborted", {
          configurable: true,
          value: true
        });
        evaluatorStarted();
        return new Promise<never>(() => undefined);
      }
    }, 1_000);

    const pending = policy.evaluate(request, { signal: caller.signal });
    await started;
    caller.abort();

    await expect(pending).resolves.toEqual({
      effect: "deny",
      reason: "Policy evaluation cancelled by caller; access denied."
    });
  });
});

describe("AbortSignal native brand validation", () => {
  it("rejects prototype-forged signal objects without throwing", async () => {
    const fakeSignal = Object.create(AbortSignal.prototype) as AbortSignal;
    const evaluator = vi.fn(async () => ({ effect: "allow" as const, reason: "must not run" }));
    const policy = new FailClosedPolicyEngine({ evaluate: evaluator });
    await expect(policy.evaluate(request, { signal: fakeSignal })).resolves.toMatchObject({ effect: "deny" });
    expect(evaluator).not.toHaveBeenCalled();
  });
});
