import { afterEach, describe, expect, it, vi } from "vitest";
import { createRinovyxRefundEvidenceCleanupWorkerModule } from "../../src/core/rinovyx-refund-evidence-cleanup-worker.js";

const job = {
  cleanup_id: "8d20a2e8-bf86-4f11-8c11-20d7f0a3f902",
  evidence_review_id: "0f10b5c6-1c88-4a2d-8a5d-ef4e2f8f95f2",
  object_key: "refund-evidence/0f10b5c6-1c88-4a2d-8a5d-ef4e2f8f95f2/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  claim_token: "7b90f8d7-61ab-4e1b-97fd-4c7a6a7c77b1"
};

function createHarness(deleteEvidence: (objectKey: string) => Promise<boolean>) {
  const poolQuery = vi.fn().mockResolvedValue({
    rows: [{
      available: true, claim_executable: true, finish_executable: true,
      worker_member: true, is_login: true, is_superuser: false,
      bypass_rls: false, is_app_role: false
    }],
    rowCount: 1
  });
  const clientQuery = vi.fn()
    .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // BEGIN
    .mockResolvedValueOnce({ rows: [job], rowCount: 1 }) // claim
    .mockResolvedValueOnce({ rows: [{ recorded: true }], rowCount: 1 }) // finish
    .mockResolvedValueOnce({ rows: [], rowCount: 0 }); // COMMIT
  const release = vi.fn();
  const client = { query: clientQuery, release };
  const connect = vi.fn().mockResolvedValue(client);
  const logger = { info: vi.fn(), error: vi.fn() };
  const worker = createRinovyxRefundEvidenceCleanupWorkerModule(
    { connect, query: poolQuery } as never,
    logger,
    { intervalMs: 1_000, batchSize: 5, deleteEvidence }
  );
  return { worker, poolQuery, clientQuery, connect, release, logger, deleteEvidence };
}

describe("RINOVYX refund evidence cleanup worker", () => {
  afterEach(() => vi.useRealTimers());

  it("records a failed storage deletion as a durable retry instead of losing the claim", async () => {
    vi.useFakeTimers();
    const deleteEvidence = vi.fn().mockResolvedValue(false);
    const h = createHarness(deleteEvidence);

    await h.worker.initialize?.({} as never);
    await h.worker.start?.({} as never);

    expect(h.deleteEvidence).toHaveBeenCalledWith(job.object_key);
    expect(h.clientQuery.mock.calls[2]?.[0]).toContain("rinovyx_finish_refund_evidence_cleanup");
    expect(h.clientQuery.mock.calls[2]?.[1]).toEqual([
      job.cleanup_id, job.claim_token, false, "storage_delete_failed"
    ]);
    expect(h.clientQuery.mock.calls[3]?.[0]).toBe("COMMIT");
    expect(h.logger.info).toHaveBeenCalledWith(
      { completed: 0, deferred: 1 },
      "RINOVYX orphan refund evidence cleanup batch finished"
    );
    expect(h.release).toHaveBeenCalledOnce();
    await h.worker.stop?.({} as never);
  });

  it("records a confirmed deletion as completed", async () => {
    vi.useFakeTimers();
    const deleteEvidence = vi.fn().mockResolvedValue(true);
    const h = createHarness(deleteEvidence);

    await h.worker.initialize?.({} as never);
    await h.worker.start?.({} as never);

    expect(h.clientQuery.mock.calls[2]?.[1]).toEqual([
      job.cleanup_id, job.claim_token, true, null
    ]);
    expect(h.logger.info).toHaveBeenCalledWith(
      { completed: 1, deferred: 0 },
      "RINOVYX orphan refund evidence cleanup batch finished"
    );
    await h.worker.stop?.({} as never);
  });

  it("rolls back the claim transaction when the storage adapter throws", async () => {
    vi.useFakeTimers();
    const deleteEvidence = vi.fn().mockRejectedValue(new Error("storage timeout"));
    const h = createHarness(deleteEvidence);

    await h.worker.initialize?.({} as never);
    await h.worker.start?.({} as never);

    expect(h.clientQuery.mock.calls.map(call => call[0])).toEqual([
      "BEGIN",
      "SELECT * FROM public.rinovyx_claim_refund_evidence_cleanup($1::integer)",
      "ROLLBACK"
    ]);
    expect(h.logger.error).toHaveBeenCalledWith(
      { err: expect.any(Error) },
      "RINOVYX orphan refund evidence cleanup batch failed"
    );
    expect(h.release).toHaveBeenCalledOnce();
    await h.worker.stop?.({} as never);
  });

  it("rejects unsafe polling bounds", () => {
    const pool = { connect: vi.fn(), query: vi.fn() } as never;
    const logger = { info: vi.fn(), error: vi.fn() };
    expect(() => createRinovyxRefundEvidenceCleanupWorkerModule(pool, logger, { intervalMs: 0 })).toThrow(/intervalMs/u);
    expect(() => createRinovyxRefundEvidenceCleanupWorkerModule(pool, logger, { batchSize: 51 })).toThrow(/batchSize/u);
  });
});
