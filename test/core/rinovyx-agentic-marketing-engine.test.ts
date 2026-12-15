import { describe, expect, it, vi } from "vitest";
import { createRinovyxAgenticMarketingEngine, type RinovyxAgenticLedger } from "../../src/core/rinovyx-agentic-marketing-engine.js";

function fixture() {
  const ledger: RinovyxAgenticLedger = {
    reserve: vi.fn(async () => ({ reservationId: "reservation-1" })),
    settle: vi.fn(async () => undefined),
    markUnknown: vi.fn(async () => undefined)
  };
  const execute = vi.fn(async () => ({ output: { caption: "سلام دوست عزیزم" }, usage: { quantity: 1, unit: "operation" as const } }));
  const engine = createRinovyxAgenticMarketingEngine({
    authorize: async () => true, validate: () => true, ledger, execute
  });
  const principal = { tenantId: "tenant-a", subjectId: "owner-a", permissions: ["marketing.draft"] };
  const request = { tenantId: "tenant-a", subjectId: "owner-a", operationId: "op-1", idempotencyKey: "key-1", operation: "marketing_draft" as const, input: { productId: "p-1" } };
  return { ledger, execute, engine, principal, request };
}
describe("RINOVYX agentic marketing engine product boundary", () => {
  it("authorizes, reserves usage, executes and settles before exposing output", async () => {
    const { ledger, execute, engine, principal, request } = fixture();
    const result = await engine.run(principal, request);
    expect(result.status).toBe("completed");
    expect(execute).toHaveBeenCalledOnce();
    expect(ledger.reserve).toHaveBeenCalledOnce();
    expect(ledger.settle).toHaveBeenCalledOnce();
  });
  it("rejects cross-tenant scope before touching quota or execution", async () => {
    const { ledger, execute, engine, principal, request } = fixture();
    const result = await engine.run(principal, { ...request, tenantId: "tenant-b" });
    expect(result).toMatchObject({ status: "rejected", code: "INVALID_SCOPE" });
    expect(ledger.reserve).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });
  it("checks permissions before reserving quota", async () => {
    const { ledger, principal, request } = fixture();
    const engine = createRinovyxAgenticMarketingEngine({
      authorize: async () => false, validate: () => true, ledger,
      execute: async () => ({ output: null, usage: { quantity: 1, unit: "operation" } })
    });
    expect(await engine.run(principal, request)).toMatchObject({ status: "rejected", code: "FORBIDDEN" });
    expect(ledger.reserve).not.toHaveBeenCalled();
  });
  it("fails closed when the usage ledger is unavailable", async () => {
    const { ledger, execute, principal, request } = fixture();
    ledger.reserve = vi.fn(async () => { throw new Error("db unavailable"); });
    const engine = createRinovyxAgenticMarketingEngine({
      authorize: async () => true, validate: () => true, ledger, execute
    });
    expect((await engine.run(principal, request)).status).toBe("pending_reconciliation");
    expect(execute).not.toHaveBeenCalled();
  });
  it("never dispatches a replayed reservation", async () => {
    const { ledger, execute, principal, request } = fixture();
    ledger.reserve = vi.fn(async () => ({ reservationId: "reservation-1", replay: true }));
    const engine = createRinovyxAgenticMarketingEngine({
      authorize: async () => true, validate: () => true, ledger, execute
    });
    expect((await engine.run(principal, request)).status).toBe("pending_reconciliation");
    expect(execute).not.toHaveBeenCalled();
  });
  it("marks ambiguous post-dispatch outcomes unknown", async () => {
    const { ledger, principal, request } = fixture();
    const engine = createRinovyxAgenticMarketingEngine({
      authorize: async () => true, validate: () => true, ledger,
      execute: async () => { throw new Error("timeout"); }
    });
    expect((await engine.run(principal, request)).status).toBe("pending_reconciliation");
    expect(ledger.markUnknown).toHaveBeenCalledOnce();
  });
  it("does not return generated output when usage settlement fails", async () => {
    const { ledger, principal, request } = fixture();
    ledger.settle = vi.fn(async () => { throw new Error("settlement failed"); });
    const engine = createRinovyxAgenticMarketingEngine({
      authorize: async () => true, validate: () => true, ledger,
      execute: async () => ({ output: { secret: "must-not-leak" }, usage: { quantity: 1, unit: "operation" } })
    });
    const result = await engine.run(principal, request);
    expect(result.status).toBe("pending_reconciliation");
    expect(JSON.stringify(result)).not.toContain("must-not-leak");
    expect(ledger.markUnknown).toHaveBeenCalledOnce();
  });
});
