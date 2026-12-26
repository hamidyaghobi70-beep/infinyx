import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/201_session_revocation_executor_least_privilege.cjs");

function migrationSql(): string {
  const statements: string[] = [];
  migration.up({ sql: (statement: string) => statements.push(statement) });
  return statements.join("\n");
}

describe("session-revocation executor least-privilege migration 201", () => {
  it("fails closed when the functions, outboxes, or web-session table are missing", () => {
    const sql = migrationSql();
    expect(sql).toContain("p.proname = 'complete_identity_session_revocation'");
    expect(sql).toContain("p.proname = 'complete_user_account_session_revocation'");
    expect(sql).toContain("p.proargtypes[0] = uuid_type_oid");
    expect(sql).toContain("p.proargtypes[1] = uuid_type_oid");
    expect(sql).toContain("identity_session_revocation_outbox");
    expect(sql).toContain("user_account_session_revocation_outbox");
    expect(sql).toContain("Session-revocation executor prerequisites are missing");
  });

  it("creates a non-login executor and a separately constrained worker login", () => {
    const sql = migrationSql();
    expect(sql).toContain("CREATE ROLE infinyx_session_revocation_executor");
    expect(sql).toContain("CREATE ROLE infinyx_session_revocation_worker");
    expect(sql).toContain("LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE");
    expect(sql).toContain("NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2");
    expect(sql).not.toContain("PASSWORD");
    expect(sql).toContain("record_identity_session_revocation_failure(uuid, uuid)");
    expect(sql).toContain("record_user_account_session_revocation_failure(uuid, uuid)");
    expect(sql).toContain("AND attempts < 8");
    expect(sql).not.toContain("p_max_attempts");
    expect(sql).toContain("SET row_security = off");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.complete_identity_session_revocation(uuid, uuid)");
    expect(sql).toContain("TO infinyx_session_revocation_worker");
    expect(sql).toContain("NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE");
    expect(sql).toContain("NOREPLICATION NOBYPASSRLS");
    expect(sql).toContain("GRANT infinyx_session_revocation_executor TO CURRENT_USER");
    expect(sql).toContain("WITH SET TRUE, INHERIT FALSE");
    expect(sql).toContain("OWNER TO infinyx_session_revocation_executor");
    expect(sql).toContain("REVOKE SET OPTION FOR infinyx_session_revocation_executor");
    expect(sql).toContain("REVOKE infinyx_session_revocation_executor FROM CURRENT_USER");
    expect(sql).toContain("SET ROLE infinyx_session_revocation_executor");
    expect(sql).toContain("RESET ROLE");
    expect(sql).not.toContain("'public.complete_identity_session_revocation(uuid,uuid)'::regprocedure");
    expect(sql.indexOf("SET ROLE infinyx_session_revocation_executor")).toBeLessThan(
      sql.indexOf("REVOKE ALL ON FUNCTION public.complete_identity_session_revocation")
    );
    expect(sql.indexOf("RESET ROLE")).toBeLessThan(
      sql.indexOf("REVOKE CREATE ON SCHEMA public")
    );
    expect(sql.indexOf("REVOKE CREATE ON SCHEMA public")).toBeLessThan(
      sql.indexOf("REVOKE infinyx_session_revocation_executor FROM CURRENT_USER")
    );
    expect(sql.indexOf("RESET ROLE")).toBeLessThan(
      sql.indexOf("REVOKE infinyx_session_revocation_executor FROM CURRENT_USER")
    );
  });

  it("grants only required column-level access and removes temporary schema CREATE", () => {
    const sql = migrationSql();
    expect(sql).toContain("GRANT SELECT (outbox_id, user_id, completed_at, requested_at, attempts)");
    expect(sql).toContain("GRANT UPDATE (completed_at, attempts, last_error_code)");
    expect(sql).toContain("GRANT SELECT (outbox_id, user_id, completed_at, requested_at, attempts)");
    expect(sql).not.toMatch(/GRANT UPDATE\s*\([^)]*\)\s*ON public\.(?:identity_session_revocation_outbox|user_account_session_revocation_outbox)\s*TO infinyx_session_revocation_worker/iu);
    expect(sql).not.toContain("GRANT infinyx_session_revocation_executor TO infinyx_session_revocation_worker");
    expect(sql).toContain("GRANT SELECT (user_id, revoked_at)");
    expect(sql).toContain("GRANT UPDATE (revoked_at)");
    expect(sql).toContain("REVOKE CREATE ON SCHEMA public");
    expect(sql).not.toMatch(/GRANT\s+(SELECT|UPDATE)\s+ON\s+public\.(web_sessions|identity_session_revocation_outbox|user_account_session_revocation_outbox)\s+TO\s+infinyx_session_revocation_executor/i);
  });

  it("revokes all completion and retry routines from PUBLIC and the general application/runtime roles", () => {
    const sql = migrationSql();
    expect(sql).toContain("FROM PUBLIC");
    expect(sql).toContain("FROM infinyx_app");
    expect(sql).toContain("FROM rinovyx_runtime");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.record_identity_session_revocation_failure(uuid, uuid)");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.record_user_account_session_revocation_failure(uuid, uuid)");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.complete_identity_session_revocation(uuid, uuid)");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.complete_user_account_session_revocation(uuid, uuid)");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.record_identity_session_revocation_failure(uuid, uuid)");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.record_user_account_session_revocation_failure(uuid, uuid)");
    expect(sql).not.toMatch(/GRANT EXECUTE ON FUNCTION[\s\S]*?TO (?:infinyx_app|rinovyx_runtime)/u);
    expect(sql).not.toContain("GRANT UPDATE (attempts, last_error_code) ON public.identity_session_revocation_outbox TO infinyx_session_revocation_worker");
  });

  it("is forward-only", () => {
    expect(() => migration.down({ sql: () => undefined })).toThrow(
      /forward-only: session-revocation completion must remain isolated/
    );
  });
});
