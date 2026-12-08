import { describe, expect, it, vi } from "vitest";
import { runRinovyxSuspensionSweep } from "../../src/core/rinovyx-suspension-worker.js";

describe("RINOVYX automatic suspension worker client", () => {
  it("processes each candidate tenant in its own transaction and aggregates outcomes", async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ tenant_id: "tenant-a" }, { tenant_id: "tenant-b" }] })
      .mockResolvedValueOnce({ rows: [{ result: { kind: "suspended" } }] })
      .mockResolvedValueOnce({ rows: [{ result: { kind: "extended" } }] });
    const summary = await runRinovyxSuspensionSweep({ query } as never);

    expect(query).toHaveBeenNthCalledWith(
      1,
      "SELECT tenant_id FROM public.list_rinovyx_suspension_tenant_ids()"
    );
    expect(query).toHaveBeenNthCalledWith(
      2,
      "SELECT public.process_rinovyx_due_suspension($1) AS result",
      ["tenant-a"]
    );
    expect(query).toHaveBeenNthCalledWith(
      3,
      "SELECT public.process_rinovyx_due_suspension($1) AS result",
      ["tenant-b"]
    );
    expect(summary).toMatchObject({
      checked_count: 2,
      suspended_count: 1,
      extended_count: 1,
      skipped_count: 0,
      failed_count: 0
    });
    expect(Number.isNaN(Date.parse(summary.checked_at))).toBe(false);
    expect(Object.isFrozen(summary)).toBe(true);
  });

  it("isolates a tenant failure and continues processing later tenants", async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ tenant_id: "tenant-a" }, { tenant_id: "tenant-b" }] })
      .mockRejectedValueOnce(new Error("tenant transaction failed"))
      .mockResolvedValueOnce({ rows: [{ result: { kind: "skipped" } }] });
    const summary = await runRinovyxSuspensionSweep({ query } as never);

    expect(summary).toMatchObject({
      checked_count: 2,
      suspended_count: 0,
      extended_count: 0,
      skipped_count: 1,
      failed_count: 1
    });
    expect(query).toHaveBeenCalledTimes(3);
  });

  it("rejects failure of the candidate-list query so the scheduler can alert", async () => {
    const query = vi.fn().mockRejectedValue(new Error("database unavailable"));
    await expect(runRinovyxSuspensionSweep({ query } as never)).rejects.toThrow("database unavailable");
  });
});
