import { describe, expect, it, vi } from "vitest";
import {
  createRinovyxAgenticMarketingEngine,
  RinovyxAgenticIdempotencyConflictError,
  type RinovyxAgenticLedger,
  type RinovyxAgenticStoredResult
} from "../../src/core/rinovyx-agentic-marketing-engine.js";

function fixture() {
  let stored: RinovyxAgenticStoredResult | null = null;
  const ledger: RinovyxAgenticLedger = {
    reserve: vi.fn(async () => ({ reservationId: "reservation-1" })),
    markDispatched: vi.fn(async () => true),
    complete: vi.fn(async (input) => { stored = { output: input.result, usage: input.usage }; }),
    getCompleted: vi.fn(async () => stored),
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
  it("authorizes, reserves, atomically claims dispatch and persists result before exposing output", async () => {
    const { ledger, execute, engine, principal, request } = fixture();
    const result = await engine.run(principal, request);
    expect(result).toMatchObject({ status: "completed", replayed: false });
    expect(execute).toHaveBeenCalledOnce();
    expect(ledger.reserve).toHaveBeenCalledOnce();
    expect(ledger.markDispatched).toHaveBeenCalledOnce();
    expect(ledger.complete).toHaveBeenCalledOnce();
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
  it("returns an explicit conflict when an idempotency key is bound to another request", async () => {
    const { ledger, execute, principal, request } = fixture();
    ledger.reserve = vi.fn(async () => { throw new RinovyxAgenticIdempotencyConflictError(); });
    const engine = createRinovyxAgenticMarketingEngine({
      authorize: async () => true, validate: () => true, ledger, execute
    });
    expect(await engine.run(principal, request)).toMatchObject({
      status: "rejected", code: "IDEMPOTENCY_CONFLICT"
    });
    expect(ledger.markDispatched).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });
  it("fails closed when the usage ledger is unavailable", async () => {
    const { ledger, execute, principal, request } = fixture();
    ledger.reserve = vi.fn(async () => { throw new Error("db unavailable"); });
    const engine = createRinovyxAgenticMarketingEngine({ authorize: async () => true, validate: () => true, ledger, execute });
    expect((await engine.run(principal, request)).status).toBe("pending_reconciliation");
    expect(execute).not.toHaveBeenCalled();
  });
  it("rejects exhausted tenant operation quota before dispatch", async () => {
    const { ledger, execute, principal, request } = fixture();
    ledger.reserve = vi.fn(async () => null);
    const engine = createRinovyxAgenticMarketingEngine({
      authorize: async () => true, validate: () => true, ledger, execute
    });
    expect(await engine.run(principal, request)).toMatchObject({
      status: "rejected", code: "QUOTA_EXCEEDED"
    });
    expect(ledger.markDispatched).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });
  it("replays the persisted result without redispatching", async () => {
    const { ledger, execute, principal, request } = fixture();
    ledger.reserve = vi.fn(async () => ({ reservationId: "reservation-1", replay: true }));
    ledger.getCompleted = vi.fn(async () => ({ output: { caption: "cached" }, usage: { quantity: 1, unit: "operation" as const } }));
    const engine = createRinovyxAgenticMarketingEngine({ authorize: async () => true, validate: () => true, ledger, execute });
    expect(await engine.run(principal, request)).toMatchObject({ status: "completed", replayed: true, output: { caption: "cached" } });
    expect(execute).not.toHaveBeenCalled();
    expect(ledger.markDispatched).not.toHaveBeenCalled();
  });
  it("does not redispatch a replay whose completed result is not yet recoverable", async () => {
    const { ledger, execute, principal, request } = fixture();
    ledger.reserve = vi.fn(async () => ({ reservationId: "reservation-1", replay: true }));
    const engine = createRinovyxAgenticMarketingEngine({ authorize: async () => true, validate: () => true, ledger, execute });
    expect((await engine.run(principal, request)).status).toBe("pending_reconciliation");
    expect(execute).not.toHaveBeenCalled();
  });
  it("blocks concurrent duplicate dispatch when the atomic claim was already taken", async () => {
    const { ledger, execute, principal, request } = fixture();
    ledger.markDispatched = vi.fn(async () => false);
    const engine = createRinovyxAgenticMarketingEngine({ authorize: async () => true, validate: () => true, ledger, execute });
    expect((await engine.run(principal, request)).status).toBe("pending_reconciliation");
    expect(execute).not.toHaveBeenCalled();
  });
  it("fails closed on cyclic, non-JSON, or oversized request data before quota reservation", async () => {
    const { ledger, execute, engine, principal, request } = fixture();
    const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic;
    const result = await engine.run(principal, { ...request, input: cyclic });
    expect(result).toMatchObject({ status: "rejected", code: "INVALID_INPUT" });
    expect(ledger.reserve).not.toHaveBeenCalled();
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
  it("does not return generated output when atomic usage and result persistence fails", async () => {
    const { ledger, principal, request } = fixture();
    ledger.complete = vi.fn(async () => { throw new Error("settlement failed"); });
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
