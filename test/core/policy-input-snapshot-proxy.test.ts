import { describe, expect, it, vi } from "vitest";
import { FailClosedPolicyEngine } from "../../src/core/fail-closed-policy-engine.js";
import type { PolicyRequest } from "../../src/core/contracts.js";

const request: PolicyRequest = {
  actorId: "proxy-test-actor",
  action: "record.read",
  resource: "record:proxy-test"
};

describe("policy request Proxy rejection", () => {
  it("rejects a root Proxy before invoking the evaluator", async () => {
    const evaluator = vi.fn(async () => ({ effect: "allow" as const, reason: "unexpected" }));
    const policy = new FailClosedPolicyEngine({ evaluate: evaluator });
    const input = new Proxy({ ...request }, {});

    await expect(policy.evaluate(input)).resolves.toMatchObject({ effect: "deny" });
    expect(evaluator).not.toHaveBeenCalled();
  });

  it("rejects a nested Proxy before invoking the evaluator", async () => {
    const evaluator = vi.fn(async () => ({ effect: "allow" as const, reason: "unexpected" }));
    const policy = new FailClosedPolicyEngine({ evaluate: evaluator });
    const nested = new Proxy({ tenant: "tenant-a" }, {});
    const input = {
      ...request,
      context: { attributes: { nested } }
    };

    await expect(policy.evaluate(input)).resolves.toMatchObject({ effect: "deny" });
    expect(evaluator).not.toHaveBeenCalled();
  });

  it("rejects a revoked Proxy before invoking the evaluator", async () => {
    const evaluator = vi.fn(async () => ({ effect: "allow" as const, reason: "unexpected" }));
    const policy = new FailClosedPolicyEngine({ evaluate: evaluator });
    const revocable = Proxy.revocable({ ...request }, {});
    revocable.revoke();

    await expect(policy.evaluate(revocable.proxy)).resolves.toMatchObject({ effect: "deny" });
    expect(evaluator).not.toHaveBeenCalled();
  });

  it("rejects a Proxy with hostile traps without executing any trap", async () => {
    const evaluator = vi.fn(async () => ({ effect: "allow" as const, reason: "unexpected" }));
    const policy = new FailClosedPolicyEngine({ evaluate: evaluator });
    const trap = vi.fn(() => {
      throw new Error("Proxy trap must not execute");
    });
    const input = new Proxy({ ...request }, {
      get: trap,
      has: trap,
      ownKeys: trap,
      getOwnPropertyDescriptor: trap,
      getPrototypeOf: trap,
      isExtensible: trap
    });

    await expect(policy.evaluate(input)).resolves.toMatchObject({ effect: "deny" });
    expect(trap).not.toHaveBeenCalled();
    expect(evaluator).not.toHaveBeenCalled();
  });
});
