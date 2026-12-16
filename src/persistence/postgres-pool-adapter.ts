import type {
  SqlQueryResult,
  TenantSqlClient,
  TenantSqlPool
} from "./tenant-transaction.js";

export interface PostgresClientLike {
  query<Row = Record<string, unknown>>(
    sql: string,
    values?: unknown[]
  ): Promise<{ readonly rows: Row[]; readonly rowCount: number | null }>;
  release(error?: Error): void;
}

export interface PostgresPoolLike {
  connect(): Promise<PostgresClientLike>;
}

class PgTenantSqlClient implements TenantSqlClient {
  constructor(private readonly client: PostgresClientLike) {}

  async query<Row = Record<string, unknown>>(
    sql: string,
    values: readonly unknown[] = []
  ): Promise<SqlQueryResult<Row>> {
    const result = await this.client.query<Row>(sql, [...values]);
    return {
      rows: result.rows,
      rowCount: result.rowCount
    };
  }

  release(destroy = false): void {
    this.client.release(
      destroy ? new Error("Discarding an uncertain PostgreSQL client.") : undefined
    );
  }
}

/** Adapts a pg-compatible pool to the restricted tenant transaction interface. */
export function createTenantSqlPool(pool: PostgresPoolLike): TenantSqlPool {
  return Object.freeze({
    connect: async (): Promise<TenantSqlClient> =>
      new PgTenantSqlClient(await pool.connect())
  });
}
