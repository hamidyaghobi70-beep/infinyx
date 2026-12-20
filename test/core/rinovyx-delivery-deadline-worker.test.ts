import { afterEach, describe, expect, it, vi } from "vitest";
import { createRinovyxDeliveryDeadlineWorkerModule } from "../../src/core/rinovyx-delivery-deadline-worker.js";

describe("RINOVYX delivery deadline worker", () => {
  afterEach(() => vi.useRealTimers());

  it("checks migration readiness, processes a bounded batch, and repeats without overlapping", async () => {
    vi.useFakeTimers();
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{
        available: true, can_execute: true,
        settlement_available: true, settlement_can_execute: true
      }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ processed: 2 }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ processed: 1 }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ processed: 0 }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ processed: 0 }], rowCount: 1 });
    const logger = { info: vi.fn(), error: vi.fn() };
    const worker = createRinovyxDeliveryDeadlineWorkerModule(
      { query } as never, logger, { intervalMs: 1_000, batchSize: 25 }
    );

    await worker.initialize?.({} as never);
    expect(query.mock.calls[0]?.[0]).toContain("has_function_privilege");
    await worker.start?.({} as never);
    expect(query).toHaveBeenCalledTimes(3);
    expect(query.mock.calls[1]?.[0]).toContain("rinovyx_auto_confirm_expired_delivery_windows");
    expect(query.mock.calls[1]?.[1]).toEqual([25]);
    expect(query.mock.calls[2]?.[0]).toContain("rinovyx_process_pending_commission_settlements");
    expect(query.mock.calls[2]?.[1]).toEqual([25]);
    expect(logger.info).toHaveBeenCalledWith(
      { processed: 2 },
      "RINOVYX delivery response deadlines auto-confirmed"
    );
    expect(logger.info).toHaveBeenCalledWith(
      { settlements: 1 },
      "RINOVYX automated commission settlements posted"
    );

    await vi.advanceTimersByTimeAsync(1_000);
    expect(query).toHaveBeenCalledTimes(5);
    await worker.stop?.({} as never);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(query).toHaveBeenCalledTimes(5);
  });

  it("fails startup when the deadline migration is not installed", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{
      available: false, can_execute: false,
      settlement_available: false, settlement_can_execute: false
    }], rowCount: 1 });
    const worker = createRinovyxDeliveryDeadlineWorkerModule(
      { query } as never, { info: vi.fn(), error: vi.fn() }
    );
    await expect(worker.initialize?.({} as never)).rejects.toThrow(
      "RINOVYX delivery deadline worker migration is not installed."
    );
    expect(query).toHaveBeenCalledOnce();
  });

  it("fails startup when the database role cannot execute the deadline function", async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [{
        available: true, can_execute: false,
        settlement_available: true, settlement_can_execute: true
      }], rowCount: 1
    });
    const worker = createRinovyxDeliveryDeadlineWorkerModule(
      { query } as never, { info: vi.fn(), error: vi.fn() }
    );
    await expect(worker.initialize?.({} as never)).rejects.toThrow(
      "RINOVYX delivery deadline worker function is not executable by the database role."
    );
    expect(query).toHaveBeenCalledOnce();
  });

  it("fails startup when the accounting settlement command is unavailable", async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [{
        available: true, can_execute: true,
        settlement_available: false, settlement_can_execute: false
      }], rowCount: 1
    });
    const worker = createRinovyxDeliveryDeadlineWorkerModule(
      { query } as never, { info: vi.fn(), error: vi.fn() }
    );
    await expect(worker.initialize?.({} as never)).rejects.toThrow(
      "RINOVYX automated accounting settlement function is unavailable to the database role."
    );
    expect(query).toHaveBeenCalledOnce();
  });

  it("rejects unsafe polling bounds", () => {
    const pool = { query: vi.fn() } as never;
    const logger = { info: vi.fn(), error: vi.fn() };
    expect(() => createRinovyxDeliveryDeadlineWorkerModule(pool, logger, { intervalMs: 0 })).toThrow(/intervalMs/u);
    expect(() => createRinovyxDeliveryDeadlineWorkerModule(pool, logger, { batchSize: 501 })).toThrow(/batchSize/u);
  });
});
