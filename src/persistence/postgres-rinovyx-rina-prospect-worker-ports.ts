import type { RinovyxRinaProviderFactory, RinovyxRinaSecretResolver } from "../core/rinovyx-rina-approved-adapter-resolver.js";
import type { RinovyxRinaApprovedSource } from "../core/rinovyx-rina-approved-adapter-resolver.js";
import type { RinovyxRinaProspectWorkerPorts } from "../core/rinovyx-rina-prospect-worker.js";
import { createRinovyxRinaApprovedAdapterResolver } from "../core/rinovyx-rina-approved-adapter-resolver.js";
import { createPostgresRinovyxRinaSourceRegistry } from "./postgres-rinovyx-rina-source-registry.js";
import { createPostgresRinovyxRinaWorkerPersistence } from "./postgres-rinovyx-rina-worker-persistence.js";
import type { PostgresPoolLike } from "./postgres-pool-adapter.js";

/**
 * Composes the database-backed worker ports without registering or starting
 * the worker. The caller still owns lifecycle, approved provider factories,
 * secret resolution and runtime activation.
 */
export function createPostgresRinovyxRinaProspectWorkerPorts(input: {
  readonly pool: PostgresPoolLike;
  readonly expectedDatabaseRole: string;
  readonly secretResolver: RinovyxRinaSecretResolver;
  readonly providerFactories: Readonly<Partial<Record<RinovyxRinaApprovedSource, RinovyxRinaProviderFactory>>>;
}): RinovyxRinaProspectWorkerPorts {
  if (!input?.pool || !input.secretResolver || !input.providerFactories) {
    throw new TypeError("Rina PostgreSQL worker composition dependencies are required.");
  }

  const persistence = createPostgresRinovyxRinaWorkerPersistence({
    pool: input.pool,
    expectedDatabaseRole: input.expectedDatabaseRole
  });
  const registry = createPostgresRinovyxRinaSourceRegistry({
    pool: input.pool,
    expectedDatabaseRole: input.expectedDatabaseRole
  });
  const adapters = createRinovyxRinaApprovedAdapterResolver({
    registry,
    secretResolver: input.secretResolver,
    factories: input.providerFactories
  });

  return Object.freeze({
    listEligibleSellers: persistence.listEligibleSellers,
    getApprovedAdapters: adapters.getApprovedAdapters,
    queueForSeller: persistence.queueForSeller
  });
}
