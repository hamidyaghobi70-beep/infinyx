import { describe, expect, it, vi } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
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
    const { core, operation, handler } = makeCore({ evaluate: async () => ({
      effect: "allow", reason: "test grant"
    }) });
    await start(core);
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

    await expect(core.protectedOperations.execute(
      compatibleOperation, { actorId: "compatibility-caller" }, { value: "ok" }
    )).resolves.toMatchObject({ status: "executed" });
    expect(observedPrototype).toBeNull();
    expect(observedOwnProperty).toBe(true);
    expect(compatibleHandler).toHaveBeenCalledTimes(1);
    expect(handler).not.toHaveBeenCalled();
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
});
