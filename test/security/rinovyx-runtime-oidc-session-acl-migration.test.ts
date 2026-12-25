import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/201_rinovyx_runtime_oidc_session_acl.cjs");

describe("RINOVYX runtime OIDC/session ACL migration", () => {
  it("grants only the direct SQL operations required by the login and session stores to the NOLOGIN app group", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");

    for (const fragment of [
      "rolcanlogin AND rolinherit",
      "NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole",
      "pg_has_role('rinovyx_runtime', 'infinyx_app', 'USAGE')",
      "GRANT USAGE ON SCHEMA public TO infinyx_app",
      "REVOKE ALL PRIVILEGES ON TABLE public.web_sessions FROM infinyx_app",
      "REVOKE ALL PRIVILEGES ON TABLE public.web_login_transactions FROM infinyx_app",
      "REVOKE UPDATE (attempts, last_error_code)",
      "has_any_column_privilege('rinovyx_runtime', 'public.user_account_security', 'INSERT') IS TRUE",
      "has_any_column_privilege('rinovyx_runtime', 'public.user_external_identities', 'UPDATE') IS TRUE",
      "has_any_column_privilege('rinovyx_runtime', 'public.user_external_identity_lifecycle', 'INSERT') IS TRUE",
      "has_any_column_privilege('rinovyx_runtime', 'public.user_account_session_revocation_outbox', 'UPDATE') IS TRUE",
      "has_any_column_privilege('rinovyx_runtime', 'public.identity_session_revocation_outbox', 'UPDATE') IS TRUE",
      "GRANT SELECT, INSERT, UPDATE",
      "ON TABLE public.web_sessions TO infinyx_app",
      "GRANT SELECT, INSERT, UPDATE, DELETE",
      "ON TABLE public.web_login_transactions TO infinyx_app",
      "public.user_account_security",
      "public.user_external_identities",
      "public.user_external_identity_lifecycle",
      "public.user_account_session_revocation_outbox",
      "public.identity_session_revocation_outbox",
      "public.user_session_security_generation_matches(uuid, integer)",
      "public.lock_active_external_identity_lifecycle(uuid, text, text)",
      "has_table_privilege('rinovyx_runtime', 'public.web_sessions', 'DELETE') IS TRUE",
      "has_table_privilege('rinovyx_runtime', 'public.web_login_transactions', 'TRUNCATE') IS TRUE",
      "has_table_privilege('rinovyx_runtime', 'public.identity_session_revocation_outbox', 'TRUNCATE') IS TRUE",
      "has_function_privilege('rinovyx_runtime'"
    ]) {
      expect(sql).toContain(fragment);
    }

    expect(sql).not.toContain("GRANT ALL");
    expect(sql).not.toContain("BYPASSRLS");
    expect(sql).not.toContain("GRANT DELETE ON TABLE public.web_sessions");
  });

  it("refuses a destructive rollback", () => {
    expect(() => migration.down()).toThrow(/forward-only/u);
  });
});
