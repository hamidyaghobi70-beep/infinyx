import { describe, expect, it } from "vitest";
import { RinovyxAgentOperationGateway } from "../../src/agent/rinovyx-agent-operation-gateway.js";

describe("RINOVYX agent operation gateway", () => {
  it("executes only explicitly granted low-risk marketing operations", async () => {
    const calls: unknown[] = [];
    const gateway = new RinovyxAgentOperationGateway({
      execute: async (...args) => { calls.push(args); return { saved: false, draft: true }; }
    });
    await expect(gateway.run({
      agentId: "marketing",
      operation: "marketing.content_draft",
      payload: { productId: "product-1" }
    })).resolves.toMatchObject({ status: "completed", value: { draft: true } });
    expect(calls).toHaveLength(1);
  });

  it("never executes prohibited publication, messaging or delegation actions", async () => {
    let calls = 0;
    const gateway = new RinovyxAgentOperationGateway({
      execute: async () => { calls += 1; return null; }
    });
    for (const operation of ["campaign.publish", "message.send", "workflow.delegate", "payout.execute"] as const) {
      await expect(gateway.run({ agentId: "marketing", operation, payload: null }))
        .resolves.toMatchObject({ status: "denied" });
    }
    expect(calls).toBe(0);
  });

  it("denies non-marketing capabilities without invoking the executor", async () => {
    let calls = 0;
    const gateway = new RinovyxAgentOperationGateway({
      execute: async () => { calls += 1; return null; }
    });
    await expect(gateway.run({
      agentId: "marketing",
      operation: "finance.reconciliation.propose",
      payload: { reference: "case-1" }
    })).resolves.toMatchObject({ status: "denied" });
    expect(calls).toBe(0);
  });

  it("does not disclose executor errors", async () => {
    const gateway = new RinovyxAgentOperationGateway({
      execute: async () => { throw new Error("database secret"); }
    });
    await expect(gateway.run({
      agentId: "marketing",
      operation: "marketing.content_draft",
      payload: null
    })).resolves.toEqual({ status: "error", code: "OPERATION_FAILED" });
  });
});
