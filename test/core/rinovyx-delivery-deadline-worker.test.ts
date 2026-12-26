import { afterEach, describe, expect, it, vi } from "vitest";
import { createRinovyxDeliveryDeadlineWorkerModule } from "../../src/core/rinovyx-delivery-deadline-worker.js";

describe("RINOVYX buyer response deadline worker", () => {
  afterEach(() => vi.useRealTimers());

  it("checks migration readiness and processes only expired buyer response windows", async () => {
    vi.useFakeTimers();
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ response_available: true, response_can_execute: true }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ processed: 2 }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ processed: 0 }], rowCount: 1 });
    const logger = { info: vi.fn(), error: vi.fn() };
    const worker = createRinovyxDeliveryDeadlineWorkerModule(
      { query } as never, logger, { intervalMs: 1_000, batchSize: 25 }
    );

    await worker.initialize?.({} as never);
    expect(query.mock.calls[0]?.[0]).toContain("rinovyx_auto_confirm_expired_delivery_windows");
    expect(query.mock.calls[0]?.[0]).not.toContain("rinovyx_record_overdue_seller_deliveries");
    await worker.start?.({} as never);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1]?.[0]).toContain("rinovyx_auto_confirm_expired_delivery_windows");
    expect(query.mock.calls[1]?.[1]).toEqual([25]);
    expect(logger.info).toHaveBeenCalledWith(
      { processed: 2 },
      "RINOVYX delivery response deadlines auto-confirmed"
    );

    await vi.advanceTimersByTimeAsync(1_000);
    expect(query).toHaveBeenCalledTimes(3);
    expect(query.mock.calls[2]?.[0]).not.toContain("rinovyx_record_overdue_seller_deliveries");
    await worker.stop?.({} as never);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(query).toHaveBeenCalledTimes(3);
  });

  it("fails startup when the buyer response deadline migration is not installed", async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [{ response_available: false, response_can_execute: false }], rowCount: 1
    });
    const worker = createRinovyxDeliveryDeadlineWorkerModule(
      { query } as never, { info: vi.fn(), error: vi.fn() }
    );
    await expect(worker.initialize?.({} as never)).rejects.toThrow(
      "RINOVYX buyer response deadline migration is not installed."
    );
    expect(query).toHaveBeenCalledOnce();
  });

  it("fails startup when the database role cannot execute the buyer response deadline function", async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [{ response_available: true, response_can_execute: false }], rowCount: 1
    });
    const worker = createRinovyxDeliveryDeadlineWorkerModule(
      { query } as never, { info: vi.fn(), error: vi.fn() }
    );
    await expect(worker.initialize?.({} as never)).rejects.toThrow(
      "RINOVYX buyer response deadline function is not executable by the database role."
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
