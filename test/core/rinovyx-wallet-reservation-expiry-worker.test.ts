import { afterEach, describe, expect, it, vi } from "vitest";
import { createRinovyxWalletReservationExpiryWorkerModule } from "../../src/core/rinovyx-wallet-reservation-expiry-worker.js";

describe("RINOVYX wallet reservation expiry worker", () => {
  afterEach(() => vi.useRealTimers());

  it("requires the isolated financial-worker identity and releases bounded batches", async () => {
    vi.useFakeTimers();
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{
        function_available: true, can_execute: true,
        fee_checkout_function_available: true, can_expire_fee_checkouts: true,
        cash_timeout_function_available: true, can_flag_stale_cash_checkouts: true,
        worker_member: true, is_login: true, is_superuser: false,
        bypass_rls: false, is_app_role: false
      }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ reservations_processed: 2, checkouts_expired: 1, stale_cash_checkouts_flagged: 3 }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ reservations_processed: 0, checkouts_expired: 0, stale_cash_checkouts_flagged: 0 }], rowCount: 1 });
    const logger = { info: vi.fn(), error: vi.fn() };
    const worker = createRinovyxWalletReservationExpiryWorkerModule(
      { query } as never, logger, { intervalMs: 1_000, batchSize: 25 }
    );

    await worker.initialize?.({} as never);
    expect(query.mock.calls[0]?.[0]).toContain("rinovyx_release_expired_buyer_wallet_reservations");
    expect(query.mock.calls[0]?.[0]).toContain("rinovyx_expire_buyer_fee_checkouts");
    expect(query.mock.calls[0]?.[0]).toContain("rinovyx_flag_stale_buyer_fee_cash_checkouts");
    expect(query.mock.calls[0]?.[0]).toContain("rinovyx_financial_worker");
    expect(query.mock.calls[0]?.[0]).toContain("rolbypassrls");
    await worker.start?.({} as never);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1]?.[0]).toContain("rinovyx_release_expired_buyer_wallet_reservations");
    expect(query.mock.calls[1]?.[0]).toContain("rinovyx_expire_buyer_fee_checkouts");
    expect(query.mock.calls[1]?.[0]).toContain("rinovyx_flag_stale_buyer_fee_cash_checkouts");
    expect(query.mock.calls[1]?.[1]).toEqual([25]);
    expect(logger.info).toHaveBeenCalledWith(
      { reservationsProcessed: 2, checkoutsExpired: 1, staleCashCheckoutsFlagged: 3 },
      "RINOVYX buyer wallet expiry and fee cash reconciliation batch processed"
    );

    await vi.advanceTimersByTimeAsync(1_000);
    expect(query).toHaveBeenCalledTimes(3);
    await worker.stop?.({} as never);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(query).toHaveBeenCalledTimes(3);
  });

  it("fails closed when the expiry function is not installed", async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [{
        function_available: false, can_execute: false,
        fee_checkout_function_available: false, can_expire_fee_checkouts: false,
        cash_timeout_function_available: false, can_flag_stale_cash_checkouts: false,
        worker_member: false, is_login: true, is_superuser: false,
        bypass_rls: false, is_app_role: false
      }], rowCount: 1
    });
    const worker = createRinovyxWalletReservationExpiryWorkerModule(
      { query } as never, { info: vi.fn(), error: vi.fn() }
    );
    await expect(worker.initialize?.({} as never)).rejects.toThrow(
      "RINOVYX wallet reservation expiry requires a dedicated non-superuser financial-worker login."
    );
  });

  it("rejects application, superuser and RLS-bypass identities", async () => {
    const invalidIdentities = [
      { is_app_role: true },
      { is_superuser: true },
      { bypass_rls: true },
      { worker_member: false },
      { is_login: false }
    ];
    for (const invalid of invalidIdentities) {
      const query = vi.fn().mockResolvedValue({
        rows: [{
          function_available: true, can_execute: true,
          fee_checkout_function_available: true, can_expire_fee_checkouts: true,
          cash_timeout_function_available: true, can_flag_stale_cash_checkouts: true,
          worker_member: true, is_login: true, is_superuser: false,
          bypass_rls: false, is_app_role: false,
          ...invalid
        }], rowCount: 1
      });
      const worker = createRinovyxWalletReservationExpiryWorkerModule(
        { query } as never, { info: vi.fn(), error: vi.fn() }
      );
      await expect(worker.initialize?.({} as never)).rejects.toThrow(/dedicated non-superuser financial-worker login/u);
    }
  });

  it("rejects unsafe polling bounds", () => {
    const pool = { query: vi.fn() } as never;
    const logger = { info: vi.fn(), error: vi.fn() };
    expect(() => createRinovyxWalletReservationExpiryWorkerModule(pool, logger, { intervalMs: 0 })).toThrow(/intervalMs/u);
    expect(() => createRinovyxWalletReservationExpiryWorkerModule(pool, logger, { batchSize: 501 })).toThrow(/batchSize/u);
  });
});
