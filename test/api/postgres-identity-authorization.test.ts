import { describe, expect, it, vi } from "vitest";
import {
  PostgresDiagnosticsAuthorizer,
  PostgresHostPrincipalDirectory,
  type PostgresQueryable,
} from "../../src/api/postgres-identity-authorization.js";
import type { DiagnosticsAuthorizationRequest } from "../../src/core/shutdown-diagnostics.js";

const principalId = "2f9f8d4a-0f65-4b8a-9c2d-3b4e5f607182";
const request: DiagnosticsAuthorizationRequest = Object.freeze({
  principalId,
  runtimeScope: "private-alpha",
  capability: "diagnostics:read",
  requestedFields: Object.freeze([
    "lifecycleState",
    "blockerCodes"
  ])
});

function databaseReturning<Row extends Record<string, unknown>>(
  rows: readonly Row[]
): PostgresQueryable {
  return {
    query: vi.fn(async () => ({ rows })) as unknown as PostgresQueryable["query"]
  };
}

describe("PostgreSQL host principal directory", () => {
  it("resolves the exact issuer and subject using parameterized SQL", async () => {
    const database = databaseReturning([{ principal_id: principalId }]);
    const directory = new PostgresHostPrincipalDirectory(database);
    await expect(directory.resolvePrincipalId(
      "https://id.example.test/realms/a",
      "Subject/Case-Sensitive"
    )).resolves.toBe(principalId);

    const query = vi.mocked(database.query);
    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0]?.[1]).toEqual([
      "https://id.example.test/realms/a",
      "Subject/Case-Sensitive"
    ]);
    expect(query.mock.calls[0]?.[0]).toContain("e.issuer = $1");
    expect(query.mock.calls[0]?.[0]).toContain("e.subject = $2");
  });

  it("forwards the exact caller AbortSignal to the query port", async () => {
    const controller = new AbortController();
    const query = vi.fn(async (
      _text: string,
      _values?: unknown[],
      _signal?: AbortSignal
    ) => ({ rows: [{ principal_id: principalId }] }));
    const directory = new PostgresHostPrincipalDirectory({
      query: query as unknown as PostgresQueryable["query"]
    });

    await expect(directory.resolvePrincipalId(
      "issuer",
      "subject",
      controller.signal
    )).resolves.toBe(principalId);
    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0]?.[2]).toBe(controller.signal);
  });

  it("denies unknown, disabled, or ambiguous identity rows", async () => {
    for (const rows of [[], [{ principal_id: principalId }, { principal_id: principalId }]]) {
      await expect(new PostgresHostPrincipalDirectory(databaseReturning(rows))
        .resolvePrincipalId("issuer", "subject")).resolves.toBeUndefined();
    }
  });

  it("propagates database failures so the API can return 503", async () => {
    const database: PostgresQueryable = {
      query: vi.fn(async () => { throw new Error("database unavailable"); }) as unknown as PostgresQueryable["query"]
    };
    await expect(new PostgresHostPrincipalDirectory(database)
      .resolvePrincipalId("issuer", "subject")).rejects.toThrow("database unavailable");
  });

  it("does not start a database lookup when the caller signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort(new Error("caller disconnected"));
    const query = vi.fn(async () => ({ rows: [{ principal_id: principalId }] }));
    const directory = new PostgresHostPrincipalDirectory({
      query: query as unknown as PostgresQueryable["query"]
    });

    await expect(directory.resolvePrincipalId("issuer", "subject", controller.signal))
      .rejects.toThrow("caller disconnected");
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects a late database mapping after caller cancellation", async () => {
    const controller = new AbortController();
    let finish!: (value: { rows: readonly { principal_id: unknown }[] }) => void;
    const query = vi.fn(() => new Promise<{ rows: readonly { principal_id: unknown }[] }>((resolve) => {
      finish = resolve;
    }));
    const directory = new PostgresHostPrincipalDirectory({
      query: query as unknown as PostgresQueryable["query"]
    });

    const pending = directory.resolvePrincipalId("issuer", "subject", controller.signal);
    controller.abort(new Error("caller disconnected"));
    finish({ rows: [{ principal_id: principalId }] });

    await expect(pending).rejects.toThrow("caller disconnected");
  });
});

describe("PostgreSQL diagnostics authorizer", () => {
  it("returns a short-lived grant for an active allowed role", async () => {
    const database = databaseReturning([{ role: "runtime_operator", remaining_ms: 4_000 }]);
    const authorizer = new PostgresDiagnosticsAuthorizer(database, "private-alpha");
    const grant = await authorizer.authorize(request);

    expect(grant).toMatchObject({
      principalId,
      role: "runtime_operator",
      runtimeScope: "private-alpha",
      fields: ["lifecycleState", "blockerCodes"]
    });
    expect(grant?.expiresAtMonotonic).toBeGreaterThan(0);
    expect(grant?.expiresAtMonotonic).toBeLessThan(10_000);
    expect(vi.mocked(database.query).mock.calls[0]?.[1]).toEqual([
      principalId,
      "private-alpha",
      5_000
    ]);
  });

  it("allows cause only to the reviewer role", async () => {
    const causeRequest = Object.freeze({
      ...request,
      requestedFields: Object.freeze(["cause"] as const)
    });
    const operator = new PostgresDiagnosticsAuthorizer(
      databaseReturning([{ role: "runtime_operator", remaining_ms: 1_000 }]),
      "private-alpha"
    );
    const reviewer = new PostgresDiagnosticsAuthorizer(
      databaseReturning([{ role: "security_quality_reviewer", remaining_ms: 1_000 }]),
      "private-alpha"
    );

    await expect(operator.authorize(causeRequest)).resolves.toBeUndefined();
    await expect(reviewer.authorize(causeRequest)).resolves.toMatchObject({
      role: "security_quality_reviewer",
      fields: expect.arrayContaining(["cause"])
    });
  });

  it("denies missing, expired, malformed, or database-error grants", async () => {
    const cases: readonly (readonly Record<string, unknown>[])[] = [
      [],
      [{ role: "runtime_operator", remaining_ms: 0 }],
      [{ role: "unknown", remaining_ms: 1_000 }],
      [{ role: "runtime_operator", remaining_ms: "1000" }]
    ];
    for (const rows of cases) {
      await expect(new PostgresDiagnosticsAuthorizer(
        databaseReturning(rows),
        "private-alpha"
      ).authorize(request)).resolves.toBeUndefined();
    }

    const unavailable: PostgresQueryable = {
      query: vi.fn(async () => { throw new Error("connection timeout"); }) as unknown as PostgresQueryable["query"]
    };
    await expect(new PostgresDiagnosticsAuthorizer(unavailable, "private-alpha")
      .authorize(request)).resolves.toBeUndefined();
  });

  it("checks current grants on every call so revocation takes effect immediately", async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ role: "runtime_operator", remaining_ms: 2_000 }] })
      .mockResolvedValueOnce({ rows: [] });
    const database: PostgresQueryable = {
      query: query as unknown as PostgresQueryable["query"]
    };
    const authorizer = new PostgresDiagnosticsAuthorizer(database, "private-alpha");

    await expect(authorizer.authorize(request)).resolves.toMatchObject({ role: "runtime_operator" });
    await expect(authorizer.authorize(request)).resolves.toBeUndefined();
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("denies scope mismatch and fields outside the role allowlist", async () => {
    const authorizer = new PostgresDiagnosticsAuthorizer(
      databaseReturning([{ role: "runtime_operator", remaining_ms: 2_000 }]),
      "private-alpha"
    );
    await expect(authorizer.authorize({
      ...request,
      runtimeScope: "other-scope"
    })).resolves.toBeUndefined();
    await expect(authorizer.authorize({
      ...request,
      requestedFields: ["cause"]
    })).resolves.toBeUndefined();
  });
});
