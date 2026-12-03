import {
  createPostgresServerComposition,
  type PostgresApplicationPool,
  type PostgresServerComposition
} from "./postgres-server-composition.js";

export interface PostgresIdentityActivationConfig {
  readonly POSTGRES_IDENTITY_ENABLED: boolean;
  readonly POSTGRES_URL?: string;
  readonly POSTGRES_RUNTIME_SCOPE?: string;
}

export type PostgresPoolFactory = (
  connectionString: string
) => PostgresApplicationPool | Promise<PostgresApplicationPool>;

/**
 * Default-off boundary for host composition. This function never imports a
 * driver or opens a connection itself; the host supplies a pool factory.
 * When disabled, the factory is not invoked at all.
 */
export async function createPostgresCompositionIfEnabled(
  config: PostgresIdentityActivationConfig,
  createPool: PostgresPoolFactory
): Promise<PostgresServerComposition | undefined> {
  if (config.POSTGRES_IDENTITY_ENABLED !== true) return undefined;

  if (typeof config.POSTGRES_URL !== "string" || !config.POSTGRES_URL.trim()) {
    throw new TypeError("POSTGRES_URL is required when PostgreSQL identity integration is enabled.");
  }
  if (typeof config.POSTGRES_RUNTIME_SCOPE !== "string" ||
      !config.POSTGRES_RUNTIME_SCOPE.trim()) {
    throw new TypeError("POSTGRES_RUNTIME_SCOPE is required when PostgreSQL identity integration is enabled.");
  }

  let databaseUrl: URL;
  try {
    databaseUrl = new URL(config.POSTGRES_URL);
  } catch {
    throw new TypeError("POSTGRES_URL must be a valid PostgreSQL URL.");
  }
  if ((databaseUrl.protocol !== "postgres:" && databaseUrl.protocol !== "postgresql:") ||
      databaseUrl.searchParams.get("sslmode") !== "verify-full") {
    throw new TypeError("POSTGRES_URL must use PostgreSQL with sslmode=verify-full.");
  }

  const pool = await createPool(config.POSTGRES_URL);
  return createPostgresServerComposition({
    pool,
    runtimeScope: config.POSTGRES_RUNTIME_SCOPE.trim()
  });
}
