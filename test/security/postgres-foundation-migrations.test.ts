import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);

const migrations = [
  {
    name: "001_initial_tenant_schema.cjs",
    module: require("../../migrations/001_initial_tenant_schema.cjs"),
    required: ["CREATE TABLE tenants", "CREATE TABLE tenant_memberships", "ENABLE ROW LEVEL SECURITY", "FORCE ROW LEVEL SECURITY"]
  },
  {
    name: "002_membership_lifecycle.cjs",
    module: require("../../migrations/002_membership_lifecycle.cjs"),
    required: ["membership_id uuid", "generation integer", "status IN ('active', 'suspended', 'removed')", "tenant_membership_audit_events", "DEFERRABLE INITIALLY DEFERRED"]
  },
  {
    name: "003_tenant_invitations.cjs",
    module: require("../../migrations/003_tenant_invitations.cjs"),
    required: ["tenant_invitations", "tenant_invitation_delivery_outbox", "identity_fingerprint", "token_hash", "ENABLE ROW LEVEL SECURITY", "FORCE ROW LEVEL SECURITY"]
  },
  {
    name: "004_internal_identity_foundation.cjs",
    module: require("../../migrations/004_internal_identity_foundation.cjs"),
    required: ["CREATE TABLE users", "CREATE TABLE user_external_identities", "UNIQUE (issuer, subject)", "prevent_external_identity_mutation"]
  },
  {
    name: "005_internal_user_membership_mapping.cjs",
    module: require("../../migrations/005_internal_user_membership_mapping.cjs"),
    required: ["internal_user_id uuid", "REFERENCES users (id)", "internal_user_legacy_consistency", "tenant_memberships_internal_current_unique"]
  },
  {
    name: "006_security_audit_events.cjs",
    module: require("../../migrations/006_security_audit_events.cjs"),
    required: ["CREATE TABLE security_audit_events", "append-only", "FORCE ROW LEVEL SECURITY", "current_setting('app.tenant_id', true)"]
  }
] as const;

describe("PostgreSQL security foundation migrations", () => {
  it.each(migrations)("$name exposes reversible migration functions", ({ module }) => {
    expect(typeof module.up).toBe("function");
    expect(typeof module.down).toBe("function");
  });

  it.each(migrations)("$name declares its required security schema", ({ module, required }) => {
    const statements: string[] = [];
    module.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\n");
    for (const fragment of required) expect(sql).toContain(fragment);
  });

  it("binds tenant tables to transaction-local tenant context with forced RLS", () => {
    for (const index of [0, 1, 2, 5]) {
      const statements: string[] = [];
      migrations[index]!.module.up({ sql: (statement: string) => statements.push(statement) });
      const sql = statements.join("\n");
      expect(sql).toContain("current_setting('app.tenant_id', true)");
      expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    }
  });
});
