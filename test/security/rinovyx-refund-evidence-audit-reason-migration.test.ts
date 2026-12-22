import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  join(process.cwd(), "migrations/140_rinovyx_refund_evidence_audit_reason.cjs"),
  "utf8",
);

describe("RINOVYX refund evidence audit reason migration 140", () => {
  it("requires the existing audit table and named CHECK constraint before changing it", () => {
    expect(migration).toContain("to_regclass('public.security_audit_events')");
    expect(migration).toContain("c.conname = 'security_audit_reason_code_check'");
    expect(migration).toContain("c.contype = 'c'");
    expect(migration).toContain("DROP CONSTRAINT security_audit_reason_code_check");
    expect(migration).toContain("ADD CONSTRAINT security_audit_reason_code_check");
  });

  it("preserves every reason code from migration 040 and adds the evidence-view event", () => {
    const allowed = [
      "invalid_identity",
      "unknown_identity",
      "expired_session",
      "revoked_session",
      "csrf_origin_mismatch",
      "csrf_token_invalid",
      "inactive_membership",
      "permission_missing",
      "cross_tenant_access",
      "account_inactive",
      "policy_rejected",
      "operation_failed",
      "merchant_suspended",
      "manual_refund_evidence_viewed",
    ];
    for (const reason of allowed) expect(migration).toContain(`'${reason}'`);
    expect(migration).toContain("reason_code IS NULL OR reason_code IN");
  });

  it("keeps the correction forward-only", () => {
    expect(migration).toContain("Migration 140 is forward-only");
  });
});
