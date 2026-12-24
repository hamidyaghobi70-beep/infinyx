import { afterEach, describe, expect, it, vi } from "vitest";
import { createRinovyxProductImageCleanupWorkerModule } from "../../src/core/rinovyx-product-image-cleanup-worker.js";

const job = {
  cleanup_id: "8d20a2e8-bf86-4f11-8c11-20d7f0a3f902",
  object_key: "product-images/0f10b5c6-1c88-4a2d-8a5d-ef4e2f8f95f2",
  claim_token: "7b90f8d7-61ab-4e1b-97fd-4c7a6a7c77b1"
};

function createHarness(deleteObject: (objectKey: string) => Promise<boolean>) {
  const poolQuery = vi.fn().mockResolvedValue({
    rows: [{
      available: true, claim_executable: true, finish_executable: true,
      worker_member: true, is_login: true, is_superuser: false,
      bypass_rls: false, is_app_role: false
    }],
    rowCount: 1
  });
  const clientQuery = vi.fn()
    .mockResolvedValueOnce({ rows: [], rowCount: 0 })
    .mockResolvedValueOnce({ rows: [job], rowCount: 1 })
    .mockResolvedValueOnce({ rows: [{ recorded: true }], rowCount: 1 })
    .mockResolvedValueOnce({ rows: [], rowCount: 0 });
  const release = vi.fn();
  const client = { query: clientQuery, release };
  const connect = vi.fn().mockResolvedValue(client);
  const logger = { info: vi.fn(), error: vi.fn() };
  const worker = createRinovyxProductImageCleanupWorkerModule(
    { connect, query: poolQuery } as never,
    logger,
    { intervalMs: 1_000, batchSize: 5, deleteObject }
  );
  return { worker, poolQuery, clientQuery, connect, release, logger, deleteObject };
}

describe("RINOVYX private product image cleanup worker", () => {
  afterEach(() => vi.useRealTimers());

  it("records a failed provider deletion as a durable retry", async () => {
    vi.useFakeTimers();
    const deleteObject = vi.fn().mockResolvedValue(false);
    const h = createHarness(deleteObject);
    await h.worker.initialize?.({} as never);
    await h.worker.start?.({} as never);
    expect(deleteObject).toHaveBeenCalledWith(job.object_key);
    expect(h.clientQuery.mock.calls[2]?.[0]).toContain("rinovyx_finish_product_image_cleanup");
    expect(h.clientQuery.mock.calls[2]?.[1]).toEqual([
      job.cleanup_id, job.claim_token, false, "storage_delete_failed"
    ]);
    expect(h.clientQuery.mock.calls[3]?.[0]).toBe("COMMIT");
    expect(h.logger.info).toHaveBeenCalledWith(
      { completed: 0, deferred: 1 },
      "RINOVYX private product image cleanup batch finished"
    );
    expect(h.release).toHaveBeenCalledOnce();
    await h.worker.stop?.({} as never);
  });

  it("records a confirmed deletion as completed", async () => {
    vi.useFakeTimers();
    const deleteObject = vi.fn().mockResolvedValue(true);
    const h = createHarness(deleteObject);
    await h.worker.initialize?.({} as never);
    await h.worker.start?.({} as never);
    expect(h.clientQuery.mock.calls[2]?.[1]).toEqual([
      job.cleanup_id, job.claim_token, true, null
    ]);
    expect(h.logger.info).toHaveBeenCalledWith(
      { completed: 1, deferred: 0 },
      "RINOVYX private product image cleanup batch finished"
    );
    await h.worker.stop?.({} as never);
  });

  it("rolls back the claim transaction when the storage adapter throws", async () => {
    vi.useFakeTimers();
    const deleteObject = vi.fn().mockRejectedValue(new Error("storage timeout"));
    const h = createHarness(deleteObject);
    await h.worker.initialize?.({} as never);
    await h.worker.start?.({} as never);
    expect(h.clientQuery.mock.calls.map(call => call[0])).toEqual([
      "BEGIN",
      "SELECT * FROM public.rinovyx_claim_product_image_cleanup($1::integer)",
      "ROLLBACK"
    ]);
    expect(h.logger.error).toHaveBeenCalledWith(
      { err: expect.any(Error) },
      "RINOVYX private product image cleanup batch failed"
    );
    await h.worker.stop?.({} as never);
  });

  it("fails closed when the database worker identity is not isolated", async () => {
    const h = createHarness(vi.fn().mockResolvedValue(true));
    h.poolQuery.mockResolvedValueOnce({
      rows: [{
        available: true, claim_executable: true, finish_executable: true,
        worker_member: false, is_login: true, is_superuser: false,
        bypass_rls: false, is_app_role: false
      }],
      rowCount: 1
    });
    await expect(h.worker.initialize?.({} as never)).rejects.toThrow(/identity is not isolated/u);
  });

  it("rejects unsafe polling bounds", () => {
    const pool = { connect: vi.fn(), query: vi.fn() } as never;
    const logger = { info: vi.fn(), error: vi.fn() };
    expect(() => createRinovyxProductImageCleanupWorkerModule(pool, logger, { intervalMs: 0 })).toThrow(/intervalMs/u);
    expect(() => createRinovyxProductImageCleanupWorkerModule(pool, logger, { batchSize: 51 })).toThrow(/batchSize/u);
  });
});
