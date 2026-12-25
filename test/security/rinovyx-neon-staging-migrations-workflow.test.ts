import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const workflow = readFileSync(
  new URL("../../.github/workflows/rinovyx-neon-staging-migrations.yml", import.meta.url),
  "utf8"
);

describe("RINOVYX guarded Neon staging migration workflow", () => {
  it("requires both the repository enable gate and explicit manual confirmation", () => {
    expect(workflow).toContain("workflow_dispatch:");
    expect(workflow).toContain("required: true");
    expect(workflow).toContain("RUN-RINOVYX-NEON-STAGING-MIGRATIONS");
    expect(workflow).toContain("vars.RINOVYX_ENABLE_NEON_STAGING_MIGRATIONS == 'true'");
    expect(workflow).toContain("[run-neon-staging-migrations]");
    expect(workflow).toContain("refs/heads/integration/rinovyx-v1-staged-finance-20261222");
  });

  it("uses the privileged migration credential only for migrations and provisions a separate NOLOGIN app role", () => {
    expect(workflow).toContain("secrets.RINOVYX_STAGING_DATABASE_URL");
    expect(workflow).toContain("username !== 'rinovyx_app'");
    expect(workflow).toContain("privileged migration-only identity");
    expect(workflow).toContain("CREATE ROLE infinyx_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE");
    expect(workflow).toContain("role.rolcanlogin");
    expect(workflow).toContain("role.member_of_neon_superuser");
    expect(workflow).toContain("role.inherits_other_roles");
    expect(workflow).not.toContain("ALTER ROLE infinyx_app");
    expect(workflow).not.toContain("console.log(process.env.DATABASE_URL)");
  });

  it("provisions and verifies the privilege group before applying migrations", () => {
    const provisionAt = workflow.indexOf("Provision and verify the least-privilege application privilege role");
    const applyAt = workflow.indexOf("Apply the repository migration chain");
    const ledgerAt = workflow.indexOf("Verify the ordered migration ledger and rerun idempotency");
    expect(provisionAt).toBeGreaterThanOrEqual(0);
    expect(applyAt).toBeGreaterThan(provisionAt);
    expect(ledgerAt).toBeGreaterThan(applyAt);
  });
});
