import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/076_rinovyx_acquisition_provenance.cjs");

describe("RINOVYX acquisition provenance migration 076", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("separates acquisition ownership from legacy channel assertions", () => {
    const sql = sqlText();
    expect(sql).toContain("acquisition_class varchar(32) NOT NULL DEFAULT 'unknown'");
    expect(sql).toContain("'seller_owned_channel','rinovyx_agent','rinovyx_platform','unknown'");
    expect(sql).toContain("acquisition_channel");
    expect(sql).toContain("acquisition_actor");
    expect(sql).toContain("acquisition_evidence_id");
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain("rinovyx_record_seller_campaign_acquisition(text, uuid, uuid)");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_record_seller_campaign_acquisition");
  });

  it("does not let seller-controlled writes forge acquisition ownership", () => {
    const sql = sqlText();
    expect(sql).toContain("NEW.acquisition_class := 'unknown'");
    expect(sql).toContain("NEW.acquisition_actor := 'unverified'");
    expect(sql).toContain("Customer acquisition provenance is immutable");
    expect(sql).toContain("CREATE TRIGGER rinovyx_customer_acquisition_provenance_guard");
  });

  it("snapshots provenance onto orders and prevents later relabeling", () => {
    const sql = sqlText();
    expect(sql).toContain("acquisition_class_snapshot varchar(32) NOT NULL DEFAULT 'unknown'");
    expect(sql).toContain("CREATE TRIGGER rinovyx_order_acquisition_provenance_snapshot");
    expect(sql).toContain("Order acquisition provenance snapshot is immutable");
    expect(sql).toContain("OLD.status = 'draft' AND NEW.customer_id IS DISTINCT FROM OLD.customer_id");
  });

  it("keeps legacy records safe and migration forward-only", () => {
    const sql = sqlText();
    expect(sql).toContain("DEFAULT 'unknown'");
    expect(sql).toContain("DEFAULT 'unverified'");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
