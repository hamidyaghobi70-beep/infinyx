import type {
  PostgresQueryResult,
  PostgresQueryable
} from "../../src/api/postgres-identity-authorization.js";
import type {
  PostgresApplicationPool
} from "../../src/api/postgres-server-composition.js";

type FixtureRow = Record<string, unknown> & { readonly id: string };

// Legacy implementation: deliberately accepts only the original two arguments.
const legacyTwoArgumentQuery = async <Row extends Record<string, unknown>>(
  _text: string,
  _values?: unknown[]
): Promise<PostgresQueryResult<Row>> => ({ rows: [] });

// Both legacy queryable and pool shapes must remain structurally assignable.
const legacyQueryable = {
  query: legacyTwoArgumentQuery
} satisfies PostgresQueryable;

const legacyPool = {
  query: legacyTwoArgumentQuery,
  end: async () => undefined
} satisfies PostgresApplicationPool;

// New implementation shape may accept the optional AbortSignal.
const signalAwareQuery = async <Row extends Record<string, unknown>>(
  _text: string,
  _values?: unknown[],
  signal?: AbortSignal
): Promise<PostgresQueryResult<Row>> => {
  void signal;
  return { rows: [] };
};

const signalAwareQueryable = {
  query: signalAwareQuery
} satisfies PostgresQueryable;

// Diagnostics-style call remains valid with two arguments.
const diagnosticsCall: Promise<PostgresQueryResult<FixtureRow>> =
  legacyQueryable.query<FixtureRow>("SELECT 1", []);

// Identity-style call can pass the exact request signal as argument three.
const identityCall: Promise<PostgresQueryResult<FixtureRow>> =
  signalAwareQueryable.query<FixtureRow>(
    "SELECT 1",
    [],
    new AbortController().signal
  );

void legacyPool;
void diagnosticsCall;
void identityCall;
