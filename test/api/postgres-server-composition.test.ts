import { describe, expect, it, vi } from "vitest";
import { createPostgresServerComposition } from "../../src/api/postgres-server-composition.js";

describe("PostgreSQL server composition boundary", () => {
  it("uses one injected pool for exact identity mapping and current diagnostics grants", async () => {
    const principalId = "11111111-1111-4111-8111-111111111111";
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("FROM external_identities")) {
        return { rows: [{ principal_id: principalId }] };
      }
      if (sql.includes("FROM principal_role_grants")) {
        return { rows: [{ role: "runtime_operator", remaining_ms: 2_000 }] };
      }
      throw new Error("Unexpected query");
    });
    const end = vi.fn(async () => undefined);
    const pool = { query, end };

    const composition = createPostgresServerComposition({
      pool,
      runtimeScope: "test-runtime"
    });

    await expect(composition.resolveHostIdentity({
      issuer: "https://issuer.example.test",
      subject: "CaseSensitiveSubject",
      scopes: []
    })).resolves.toEqual({
      principalId,
      issuer: "https://issuer.example.test",
      subject: "CaseSensitiveSubject"
    });

    await expect(composition.core.readShutdownDiagnostics(
      principalId,
      "test-runtime",
      ["lifecycleState"]
    )).resolves.toMatchObject({
      status: "granted",
      snapshot: { lifecycleState: "created" }
    });

    await expect(composition.core.readShutdownDiagnostics(
      principalId,
      "other-runtime",
      ["lifecycleState"]
    )).resolves.toEqual({ status: "denied" });

    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0]?.[1]).toEqual([
      "https://issuer.example.test",
      "CaseSensitiveSubject"
    ]);
    expect(query.mock.calls[1]?.[1]).toEqual([
      principalId,
      "test-runtime",
      5_000
    ]);

    await composition.closeDatabase();
    expect(end).toHaveBeenCalledOnce();
  });

  it("rejects an empty runtime scope before constructing CoreEngine", () => {
    const pool = { query: vi.fn(), end: vi.fn(async () => undefined) };
    expect(() => createPostgresServerComposition({
      pool,
      runtimeScope: "  "
    })).toThrow("A non-empty PostgreSQL runtime scope is required.");
    expect(pool.end).toHaveBeenCalledOnce();
  });
});
