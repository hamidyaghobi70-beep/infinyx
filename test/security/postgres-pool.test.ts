import { describe, expect, it } from "vitest";
import { createPostgresPool, PostgresConfigurationError } from "../../src/persistence/postgres-pool.js";

describe("createPostgresPool", () => {
  it("fails closed when no PostgreSQL connection configuration is supplied", () => {
    expect(() => createPostgresPool({})).toThrow(PostgresConfigurationError);
  });

  it("creates a pool without opening a network connection in local test mode", async () => {
    const pool = createPostgresPool({
      DATABASE_URL: "postgresql://infinyx_app:local-only@127.0.0.1:5432/infinyx",
      DATABASE_SSL: "disable",
      NODE_ENV: "development"
    });
    expect(pool).toBeDefined();
    await pool.end();
  });
});
