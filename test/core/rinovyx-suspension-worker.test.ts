import { describe, expect, it, vi } from "vitest";
import { runRinovyxSuspensionSweep } from "../../src/core/rinovyx-suspension-worker.js";

describe("RINOVYX automatic suspension worker client", () => {
  it("invokes the database-owned sweep and returns validated counters", async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [{
        result: {
          checked_count: 8,
          suspended_count: 2,
          skipped_count: 6,
          failed_count: 0,
          checked_at: "2026-12-08T15:00:00.000Z"
        }
      }]
    });
    const summary = await runRinovyxSuspensionSweep({ query } as never);

    expect(query).toHaveBeenCalledWith(
      "SELECT public.process_rinovyx_due_suspensions() AS result"
    );
    expect(summary).toEqual({
      checked_count: 8,
      suspended_count: 2,
      skipped_count: 6,
      failed_count: 0,
      checked_at: "2026-12-08T15:00:00.000Z"
    });
    expect(Object.isFrozen(summary)).toBe(true);
  });

  it("rejects malformed database results", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ result: { checked_count: -1 } }] });
    await expect(runRinovyxSuspensionSweep({ query } as never)).rejects.toThrow(
      "RINOVYX suspension sweep returned invalid counters."
    );
  });

  it("propagates database failures so the scheduler can alert and retry", async () => {
    const query = vi.fn().mockRejectedValue(new Error("database unavailable"));
    await expect(runRinovyxSuspensionSweep({ query } as never)).rejects.toThrow("database unavailable");
  });
});
