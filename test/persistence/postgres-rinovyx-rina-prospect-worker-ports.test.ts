import { describe, expect, it, vi } from "vitest";
import type { PostgresPoolLike } from "../../src/persistence/postgres-pool-adapter.js";
import { createPostgresRinovyxRinaProspectWorkerPorts } from "../../src/persistence/postgres-rinovyx-rina-prospect-worker-ports.js";

describe("Rina PostgreSQL worker port composition", () => {
  it("composes worker identity, source registry, quota resolver and seller queue ports", () => {
    const pool: PostgresPoolLike = { connect: vi.fn(async () => { throw new Error("not called during composition"); }) };
    const ports = createPostgresRinovyxRinaProspectWorkerPorts({
      pool,
      expectedDatabaseRole: "rinovyx_rina_worker",
      secretResolver: { resolve: vi.fn(async () => null) },
      providerFactories: {}
    });
    expect(ports.listEligibleSellers).toEqual(expect.any(Function));
    expect(ports.getApprovedAdapters).toEqual(expect.any(Function));
    expect(ports.queueForSeller).toEqual(expect.any(Function));
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rejects missing secret resolver or provider factory registry", () => {
    const pool: PostgresPoolLike = { connect: vi.fn(async () => { throw new Error("not called"); }) };
    expect(() => createPostgresRinovyxRinaProspectWorkerPorts({
      pool,
      expectedDatabaseRole: "rinovyx_rina_worker",
      secretResolver: null as never,
      providerFactories: {}
    })).toThrow(/dependencies/u);
  });
});
