import { CoreEngine } from "../core/core-engine.js";
import {
  PostgresDiagnosticsAuthorizer,
  PostgresHostPrincipalDirectory,
  type PostgresQueryable
} from "./postgres-identity-authorization.js";
import { createHostIdentityResolver } from "./host-identity.js";

export interface PostgresApplicationPool extends PostgresQueryable {
  end(): Promise<void>;
}

export interface PostgresServerComposition {
  readonly core: CoreEngine;
  readonly resolveHostIdentity: ReturnType<typeof createHostIdentityResolver>;
  /** Close the host-owned pool after CoreEngine has completed shutdown. */
  readonly closeDatabase: () => Promise<void>;
}

/**
 * Builds the database-backed identity/diagnostics boundaries without creating
 * a connection or changing global API configuration. The caller owns the pool,
 * decides whether this factory is invoked, and must close it after core.stop().
 */
export function createPostgresServerComposition(options: {
  readonly pool: PostgresApplicationPool;
  readonly runtimeScope: string;
}): PostgresServerComposition {
  try {
    if (!options.runtimeScope.trim()) {
      throw new TypeError("A non-empty PostgreSQL runtime scope is required.");
    }

    const directory = new PostgresHostPrincipalDirectory(options.pool);
    const resolveHostIdentity = createHostIdentityResolver(directory);
    const diagnosticsAuthorizer = new PostgresDiagnosticsAuthorizer(
      options.pool,
      options.runtimeScope
    );
    const core = new CoreEngine({
      diagnosticsAuthorizer,
      diagnosticsScope: options.runtimeScope
    });

    return Object.freeze({
      core,
      resolveHostIdentity,
      closeDatabase: () => options.pool.end()
    });
  } catch (error) {
    // The factory does not own pool creation. Still ensure a supplied pool
    // cannot leak if composition validation fails synchronously.
    void options.pool.end().catch(() => undefined);
    throw error;
  }
}
