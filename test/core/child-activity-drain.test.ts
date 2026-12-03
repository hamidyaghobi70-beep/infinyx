import { afterEach, describe, expect, it, vi } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("ENG-002 registered child activity drain", () => {
  it("registers child work before it starts and blocks cleanup after the parent handler returns", async () => {
    let releaseChild!: () => void;
    let childStarted!: () => void;
    let handlerReturned!: () => void;
    let cleanupCalls = 0;
    const childGate = new Promise<void>((resolve) => { releaseChild = resolve; });
    const childStart = new Promise<void>((resolve) => { childStarted = resolve; });
    const parentReturned = new Promise<void>((resolve) => { handlerReturned = resolve; });
    const engine = new CoreEngine({ policy: { evaluate: async () => ({ effect: "allow", reason: "test allow" }) } });
    engine.register({ id: "worker", version: "1.0.0", stop: () => { cleanupCalls += 1; } });
    const operation = engine.registerProtectedOperation({
      id: "records.write", action: "record.write", resource: "record:1",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: (_input, context) => {
        void context.runChildActivity(async () => { childStarted(); await childGate; });
        handlerReturned();
      }
    });
    await engine.initialize();
    await engine.start();
    const execution = engine.protectedOperations.execute(operation, { actorId: "test" }, "value");
    await childStart;
    await parentReturned;
    await execution;
    let stopSettled = false;
    const stopping = engine.stop().then(() => { stopSettled = true; }, () => { stopSettled = true; });
    await Promise.resolve();
    expect(stopSettled).toBe(false);
    expect(cleanupCalls).toBe(0);
    releaseChild();
    await stopping;
    expect(cleanupCalls).toBe(1);
    expect(engine.state).toBe("stopped");
  });

  it("aborts child activity after its parent handler has returned", async () => {
    let childStarted!: () => void;
    let childAbortObserved = false;
    let childAbortCode: unknown;
    let cleanupCalls = 0;
    const childStart = new Promise<void>((resolve) => { childStarted = resolve; });
    const engine = new CoreEngine({ policy: { evaluate: async () => ({ effect: "allow", reason: "test allow" }) } });
    engine.register({ id: "worker", version: "1.0.0", stop: () => { cleanupCalls += 1; } });
    const operation = engine.registerProtectedOperation({
      id: "records.write.child-abort", action: "record.write", resource: "record:1",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: (_input, context) => {
        void context.runChildActivity((signal) => new Promise<void>((resolve) => {
          childStarted();
          signal.addEventListener("abort", () => {
            childAbortObserved = true;
            childAbortCode = (signal.reason as { code?: unknown } | undefined)?.code;
            resolve();
          }, { once: true });
        }));
      }
    });
    await engine.initialize();
    await engine.start();

    const execution = engine.protectedOperations.execute(operation, { actorId: "test" }, "value");
    await childStart;
    await expect(execution).resolves.toMatchObject({ status: "executed" });

    await engine.stop();
    expect(childAbortObserved).toBe(true);
    expect(childAbortCode).toBe("RUNTIME_SHUTDOWN");
    expect(cleanupCalls).toBe(1);
    expect(engine.state).toBe("stopped");
  });

  it("rejects child admission attempted after shutdown begins", async () => {
    let releaseParent!: () => void;
    let handlerStarted!: () => void;
    let childAdmission: Promise<unknown> | undefined;
    let childCalls = 0;
    const parentGate = new Promise<void>((resolve) => { releaseParent = resolve; });
    const started = new Promise<void>((resolve) => { handlerStarted = resolve; });
    const engine = new CoreEngine({ policy: { evaluate: async () => ({ effect: "allow", reason: "test allow" }) } });
    const operation = engine.registerProtectedOperation({
      id: "records.read", action: "record.read", resource: "record:1",
      validateInput: (value: unknown): value is string => typeof value === "string",
      handler: async (_input, context) => {
        handlerStarted();
        await parentGate;
        childAdmission = context.runChildActivity(() => { childCalls += 1; });
        await childAdmission.catch(() => undefined);
      }
    });
    await engine.initialize();
    await engine.start();
    const execution = engine.protectedOperations.execute(operation, { actorId: "test" }, "value");
    await started;
    const stopping = engine.stop();
    releaseParent();
    await execution;
    await stopping;
    await expect(childAdmission).rejects.toThrow("Child activity admission is closed.");
    expect(childCalls).toBe(0);
  });
  it("includes policy-evaluator child activity in the shared shutdown drain", async () => {
    let releaseChild!: () => void;
    let childStarted!: () => void;
    let cleanupCalls = 0;
    const childGate = new Promise<void>((resolve) => { releaseChild = resolve; });
    const childStart = new Promise<void>((resolve) => { childStarted = resolve; });
    const engine = new CoreEngine({
      policy: {
        evaluate: async (_request, options) => {
          void options?.runChildActivity(async () => {
            childStarted();
            await childGate;
          });
          await childStart;
          return { effect: "allow", reason: "approved" };
        }
      }
    });
    engine.register({ id: "worker", version: "1.0.0", stop: () => { cleanupCalls += 1; } });
    await engine.initialize();
    await engine.start();

    const evaluation = engine.policy.evaluate({
      actorId: "test",
      action: "record.read",
      resource: "record:1"
    });
    await childStart;
    await expect(evaluation).resolves.toMatchObject({ effect: "allow" });

    let stopSettled = false;
    const stopping = engine.stop().then(
      () => { stopSettled = true; },
      () => { stopSettled = true; }
    );
    await Promise.resolve();
    expect(stopSettled).toBe(false);
    expect(cleanupCalls).toBe(0);

    releaseChild();
    await stopping;
    expect(cleanupCalls).toBe(1);
    expect(engine.state).toBe("stopped");
  });

  it("aborts policy child activity even after its evaluator wrapper has returned", async () => {
    let childStarted!: () => void;
    let childAbortObserved = false;
    let cleanupCalls = 0;
    const childStart = new Promise<void>((resolve) => { childStarted = resolve; });
    const engine = new CoreEngine({
      policy: {
        evaluate: async (_request, options) => {
          void options?.runChildActivity((signal) => new Promise<void>((resolve) => {
            childStarted();
            signal.addEventListener("abort", () => {
              childAbortObserved = true;
              resolve();
            }, { once: true });
          }));
          await childStart;
          return { effect: "allow", reason: "approved" };
        }
      }
    });
    engine.register({ id: "worker", version: "1.0.0", stop: () => { cleanupCalls += 1; } });
    await engine.initialize();
    await engine.start();

    const evaluation = engine.policy.evaluate({
      actorId: "test",
      action: "record.read",
      resource: "record:1"
    });
    await childStart;
    await expect(evaluation).resolves.toMatchObject({ effect: "allow" });

    await engine.stop();
    expect(childAbortObserved).toBe(true);
    expect(cleanupCalls).toBe(1);
    expect(engine.state).toBe("stopped");
  });

});
