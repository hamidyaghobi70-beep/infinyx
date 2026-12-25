import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  join(process.cwd(), "migrations/169_rinovyx_manual_deposit_verification_audit_reason.cjs"),
  "utf8"
);

describe("RINOVYX manual deposit verification audit reason migration 169", () => {
  it("adds the precise reason code without dropping existing audit vocabulary", () => {
    expect(migration).toContain("'manual_deposit_verified'");
    expect(migration).toContain("'manual_refund_evidence_viewed'");
    expect(migration).toContain("'merchant_suspended'");
    expect(migration).toContain("'operation_failed'");
    expect(migration).toContain("DROP CONSTRAINT security_audit_reason_code_check");
    expect(migration).toContain("ADD CONSTRAINT security_audit_reason_code_check");
    expect(migration).toContain("forward-only");
  });
});
