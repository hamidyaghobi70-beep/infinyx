import { Pool, type PoolConfig } from "pg";
import {
  buildPostgresPoolConfig,
  type PostgresEnvironment
} from "./postgres-pool-config.js";

export {
  buildPostgresPoolConfig,
  PostgresConfigurationError
} from "./postgres-pool-config.js";
export type { PostgresEnvironment, PostgresPoolConfig } from "./postgres-pool-config.js";

/** Creates a pool without connecting; callers must close it during shutdown. */
export function createPostgresPool(
  env: PostgresEnvironment = process.env
): Pool {
  return new Pool(buildPostgresPoolConfig(env) satisfies PoolConfig);
}
