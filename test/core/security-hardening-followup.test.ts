import { describe, expect, it, vi } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import { AgentModule } from "../../src/agent/agent-module.js";
import type { PolicyDecision, PolicyRequest } from "../../src/core/contracts.js";

const request: PolicyRequest = {
  actorId: "test-actor",
  action: "record.read",
  resource: "record:123"
};

function makeCore(inputPolicy: { evaluate: (request: PolicyRequest) => Promise<PolicyDecision> }) {
  const core = new CoreEngine({ policy: inputPolicy });
  const handler = vi.fn(async (_input: unknown) => "handled");
  const operation = core.registerProtectedOperation({
    id: "snapshot.test",
    action: "record.read",
    resource: "record:123",
    validateInput: (_value: unknown): _value is unknown => true,
    handler
  });
  return { core, operation, handler };
}

async function start(core: CoreEngine): Promise<void> {
  await core.initialize();
  await core.start();
}

describe("security hardening follow-up", () => {
  it("rejects Proxy input without invoking any Proxy trap", async () => {
    const { core, operation, handler } = makeCore({ evaluate: async () => ({
      effect: "allow", reason: "test grant"
    }) });
    await start(core);
    const trap = vi.fn(() => []);
    const input = new Proxy({}, {
      ownKeys: trap,
      getPrototypeOf: trap,
      getOwnPropertyDescriptor: trap
    });

    await expect(core.protectedOperations.execute(operation, { actorId: "proxy-caller" }, input))
      .resolves.toMatchObject({ status: "denied" });
    expect(trap).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it("rejects Proxy policy context without invoking Proxy traps", async () => {
    const { core, operation, handler } = makeCore({ evaluate: async () => ({
      effect: "allow", reason: "test grant"
    }) });
    await start(core);
    const trap = vi.fn(() => ({}));
    const context = new Proxy({}, {
      ownKeys: trap,
      getPrototypeOf: trap,
      getOwnPropertyDescriptor: trap
    });

    await expect(core.protectedOperations.execute(
      operation, { actorId: "context-proxy-caller", context: context as never }, { value: "x" }
    )).resolves.toMatchObject({ status: "denied" });
    expect(trap).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it("rejects a revoked Proxy without invoking Proxy traps", async () => {
    const { core, operation, handler } = makeCore({ evaluate: async () => ({
      effect: "allow", reason: "test grant"
    }) });
    await start(core);
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();

    await expect(core.protectedOperations.execute(
      operation, { actorId: "revoked-proxy-caller" }, revoked.proxy
    )).resolves.toMatchObject({ status: "denied" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("rejects snapshots whose aggregate UTF-8 content exceeds the byte budget", async () => {
    const { core, operation, handler } = makeCore({ evaluate: async () => ({
      effect: "allow", reason: "test grant"
    }) });
    await start(core);
    const input = {
      a: "a".repeat(900_000),
      b: "b".repeat(900_000),
      c: "c".repeat(900_000),
      d: "d".repeat(900_000),
      e: "e".repeat(900_000)
    };

    await expect(core.protectedOperations.execute(operation, { actorId: "large-caller" }, input))
      .resolves.toMatchObject({ status: "denied" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("rejects objects exceeding the per-object property budget", async () => {
    const { core, operation, handler } = makeCore({ evaluate: async () => ({
      effect: "allow", reason: "test grant"
    }) });
    await start(core);
    const input = Object.fromEntries(
      Array.from({ length: 4_097 }, (_, index) => [`key-${index}`, index])
    );

    await expect(core.protectedOperations.execute(operation, { actorId: "many-keys-caller" }, input))
      .resolves.toMatchObject({ status: "denied" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("documents and preserves the null-prototype JSON-like snapshot contract", async () => {
    const core = new CoreEngine({ policy: { evaluate: async () => ({
      effect: "allow", reason: "test grant"
    }) } });
    let observedPrototype: object | null | undefined;
    let observedOwnProperty = false;
    const compatibleHandler = vi.fn(async (input: unknown) => {
      const record = input as Record<string, unknown>;
      observedPrototype = Object.getPrototypeOf(record);
      observedOwnProperty = Object.hasOwn(record, "value");
      return "handled";
    });
    const compatibleOperation = core.registerProtectedOperation({
      id: "snapshot.compatibility",
      action: "record.read",
      resource: "record:compatibility",
      validateInput: (value: unknown): value is { value: string } =>
        typeof value === "object" && value !== null &&
        "value" in value && typeof (value as { value?: unknown }).value === "string",
      handler: compatibleHandler
    });

    await start(core);
    await expect(core.protectedOperations.execute(
      compatibleOperation, { actorId: "compatibility-caller" }, { value: "ok" }
    )).resolves.toMatchObject({ status: "executed" });
    expect(observedPrototype).toBeNull();
    expect(observedOwnProperty).toBe(true);
    expect(compatibleHandler).toHaveBeenCalledTimes(1);
  });

  it("redacts evaluator-controlled Deny reasons from the public Core policy API", async () => {
    const core = new CoreEngine({
      policy: {
        evaluate: async () => ({
          effect: "deny",
          reason: "internal-secret-policy-detail"
        })
      }
    });

    await expect(core.policy.evaluate(request)).resolves.toEqual({
      effect: "deny",
      reason: "Access denied by policy."
    });
  });
  
  it("keeps Core unresolved until every concurrent Agent provider actually settles", async () => {
    const releases = new Map<string, (value: string) => void>();
    let bothStarted!: () => void;
    const started = new Promise<void>((resolve) => { bothStarted = resolve; });
    const core = new CoreEngine({
      policyShutdownTimeoutMs: 120,
      protectedOperationDrainTimeoutMs: 120
    });
    const agent = new AgentModule({
      runtime: { defaultTimeoutMs: 5_000 },
      modelPort: {
        complete: ({ prompt }) => new Promise<string>((resolve) => {
          releases.set(prompt.includes("provider-a") ? "provider-a" : "provider-b", resolve);
          if (releases.size === 2) bothStarted();
        })
      }
    });
    core.register(agent);
    await core.initialize();
    await core.start();

    const firstTask = agent.execute({ taskId: "parallel-a", prompt: "provider-a", timeoutMs: 5_000 });
    const secondTask = agent.execute({ taskId: "parallel-b", prompt: "provider-b", timeoutMs: 5_000 });
    await started;

    const stopping = core.stop();
    await Promise.all([firstTask, secondTask]);
    await new Promise((resolve) => setTimeout(resolve, 25));
    releases.get("provider-a")!("settled-a");

    await expect(stopping).rejects.toMatchObject({ code: "MODULE_STOP_FAILED" });
    expect(core.state).toBe("unresolved");
    expect(agent.getTaskStatus("parallel-a")?.executionState).toBe("settled");
    expect(agent.getTaskStatus("parallel-b")?.executionState).toBe("unresolved");

    releases.get("provider-b")!("settled-b");
    await core.stop();
    expect(core.state).toBe("stopped");
    expect(agent.getTaskStatus("parallel-b")?.executionState).toBe("settled");
  });

});