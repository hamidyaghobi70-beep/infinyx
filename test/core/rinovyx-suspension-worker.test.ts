import { describe, expect, it, vi } from "vitest";
import { runRinovyxSuspensionSweep } from "../../src/core/rinovyx-suspension-worker.js";

describe("RINOVYX automatic settlement and suspension worker", () => {
  it("closes due Tehran statements before evaluating merchant suspension", async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [
        { tenant_id: "tenant-a", settlement_date: "2026-12-07" },
        { tenant_id: "tenant-b", settlement_date: "2026-12-07" }
      ] })
      .mockResolvedValueOnce({ rows: [{ result: { kind: "closed", closed_count: 2 } }] })
      .mockRejectedValueOnce(new Error("tenant settlement failed"))
      .mockResolvedValueOnce({ rows: [{ tenant_id: "tenant-a" }] })
      .mockResolvedValueOnce({ rows: [{ result: { kind: "suspended" } }] });

    const summary = await runRinovyxSuspensionSweep({ query } as never);

    expect(query).toHaveBeenNthCalledWith(
      1,
      "SELECT tenant_id, settlement_date::text AS settlement_date " +
      "FROM public.list_rinovyx_due_settlement_jobs()"
    );
    expect(query).toHaveBeenNthCalledWith(
      2,
      "SELECT public.process_rinovyx_due_settlement($1, $2::date) AS result",
      ["tenant-a", "2026-12-07"]
    );
    expect(query).toHaveBeenNthCalledWith(
      4,
      "SELECT tenant_id FROM public.list_rinovyx_suspension_tenant_ids()"
    );
    expect(query).toHaveBeenNthCalledWith(
      5,
      "SELECT public.process_rinovyx_due_suspension($1) AS result",
      ["tenant-a"]
    );
    expect(summary).toMatchObject({
      settlement_jobs_checked_count: 2,
      settlement_statements_closed_count: 2,
      settlement_jobs_failed_count: 1,
      suspension_tenants_checked_count: 1,
      suspended_count: 1,
      extended_count: 0,
      skipped_count: 0,
      failed_count: 1
    });
    expect(Number.isNaN(Date.parse(summary.checked_at))).toBe(false);
    expect(Object.isFrozen(summary)).toBe(true);
  });

  it("rejects invalid tenant/date candidates without executing SQL for them", async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [
        { tenant_id: "tenant-a", settlement_date: "not-a-date" },
        { tenant_id: "tenant-b", settlement_date: "2026-12-07" }
      ] })
      .mockResolvedValueOnce({ rows: [{ result: { kind: "closed", closed_count: 1 } }] })
      .mockResolvedValueOnce({ rows: [] });

    const summary = await runRinovyxSuspensionSweep({ query } as never);
    expect(query).toHaveBeenCalledTimes(3);
    expect(summary.settlement_jobs_failed_count).toBe(1);
    expect(summary.settlement_statements_closed_count).toBe(1);
  });

  it("isolates a suspension tenant failure and continues processing later tenants", async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ tenant_id: "tenant-a" }, { tenant_id: "tenant-b" }] })
      .mockRejectedValueOnce(new Error("tenant transaction failed"))
      .mockResolvedValueOnce({ rows: [{ result: { kind: "extended" } }] });
    const summary = await runRinovyxSuspensionSweep({ query } as never);

    expect(summary).toMatchObject({
      settlement_jobs_checked_count: 0,
      settlement_statements_closed_count: 0,
      suspension_tenants_checked_count: 2,
      suspended_count: 0,
      extended_count: 1,
      skipped_count: 0,
      failed_count: 1
    });
    expect(query).toHaveBeenCalledTimes(4);
  });

  it("rejects failure of the settlement candidate-list query so the scheduler can alert", async () => {
    const query = vi.fn().mockRejectedValue(new Error("database unavailable"));
    await expect(runRinovyxSuspensionSweep({ query } as never)).rejects.toThrow("database unavailable");
  });
});
