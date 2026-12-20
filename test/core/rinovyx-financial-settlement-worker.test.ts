import { afterEach, describe, expect, it, vi } from "vitest";
import { createRinovyxFinancialSettlementWorkerModule } from "../../src/core/rinovyx-financial-settlement-worker.js";

describe("RINOVYX financial settlement recovery worker", () => {
  afterEach(() => vi.useRealTimers());

  it("validates the dedicated worker identity and processes bounded recovery batches", async () => {
    vi.useFakeTimers();
    const query = vi.fn()
      .mockResolvedValueOnce({
        rows: [{
          available: true, can_execute: true, worker_member: true,
          is_login: true, is_superuser: false, bypass_rls: false, is_app_role: false
        }], rowCount: 1
      })
      .mockResolvedValueOnce({ rows: [{ processed: 3 }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ processed: 0 }], rowCount: 1 });
    const logger = { info: vi.fn(), error: vi.fn() };
    const worker = createRinovyxFinancialSettlementWorkerModule(
      { query } as never, logger, { intervalMs: 1_000, batchSize: 20 }
    );

    await worker.initialize?.({} as never);
    expect(query.mock.calls[0]?.[0]).toContain("rinovyx_financial_worker");
    expect(query.mock.calls[0]?.[0]).toContain("rolbypassrls");
    await worker.start?.({} as never);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1]?.[0]).toContain("rinovyx_process_pending_commission_settlements");
    expect(query.mock.calls[1]?.[1]).toEqual([20]);
    expect(logger.info).toHaveBeenCalledWith(
      { processed: 3 },
      "RINOVYX pending commission settlements recovered"
    );
    await vi.advanceTimersByTimeAsync(1_000);
    expect(query).toHaveBeenCalledTimes(3);
    await worker.stop?.({} as never);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(query).toHaveBeenCalledTimes(3);
  });

  it("rejects the ordinary app role and any superuser or BYPASSRLS worker identity", async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [{
        available: true, can_execute: true, worker_member: true,
        is_login: true, is_superuser: false, bypass_rls: false, is_app_role: true
      }], rowCount: 1
    });
    const worker = createRinovyxFinancialSettlementWorkerModule(
      { query } as never, { info: vi.fn(), error: vi.fn() }
    );
    await expect(worker.initialize?.({} as never)).rejects.toThrow(
      "RINOVYX financial worker database identity is not isolated or authorized."
    );
  });

  it("fails closed when the recovery migration is unavailable", async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [{
        available: false, can_execute: false, worker_member: false,
        is_login: true, is_superuser: false, bypass_rls: false, is_app_role: false
      }], rowCount: 1
    });
    const worker = createRinovyxFinancialSettlementWorkerModule(
      { query } as never, { info: vi.fn(), error: vi.fn() }
    );
    await expect(worker.initialize?.({} as never)).rejects.toThrow(
      "RINOVYX financial settlement recovery migration is not installed."
    );
  });

  it("rejects unsafe polling bounds", () => {
    const pool = { query: vi.fn() } as never;
    const logger = { info: vi.fn(), error: vi.fn() };
    expect(() => createRinovyxFinancialSettlementWorkerModule(pool, logger, { intervalMs: 0 })).toThrow(/intervalMs/u);
    expect(() => createRinovyxFinancialSettlementWorkerModule(pool, logger, { batchSize: 501 })).toThrow(/batchSize/u);
  });
});
