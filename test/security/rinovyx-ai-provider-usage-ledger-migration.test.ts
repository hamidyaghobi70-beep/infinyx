import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/095_rinovyx_ai_provider_usage_ledger.cjs");

describe("RINOVYX durable AI provider usage ledger migration 095", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("creates independent reservation, usage-event and provider-cost records", () => {
    const sql = sqlText();
    expect(sql).toContain("rinovyx_ai_provider_usage_reservations");
    expect(sql).toContain("rinovyx_ai_provider_usage_events");
    expect(sql).toContain("rinovyx_ai_provider_cost_observations");
    expect(sql).toContain("UNIQUE (tenant_id, operation_class, idempotency_key)");
    expect(sql).toContain("UNIQUE (tenant_id, reservation_id)");
    const functions = sql.match(/CREATE FUNCTION public[.](rinovyx_[a-z0-9_]+)/gu) ?? [];
    expect(functions).toHaveLength(5);
    expect(new Set(functions).size).toBe(5);
    expect(sql).not.toMatch(/\n\n THEN\n/);
  });

  it("seeds provider spending disabled and requires complete explicit budget configuration", () => {
    const sql = sqlText();
    expect(sql).toContain("VALUES (1, false)");
    expect(sql).toContain("NOT enabled OR");
    expect(sql).toContain("daily_budget_minor_units IS NOT NULL");
    expect(sql).toContain("monthly_budget_minor_units IS NOT NULL");
    expect(sql).toContain("maximum_active_reservations_per_tenant IS NOT NULL");
    expect(sql).toContain("REVOKE ALL ON public.rinovyx_ai_provider_budget_policy FROM PUBLIC, infinyx_app");
  });

  it("serializes reservations and enforces daily, monthly, per-tenant concurrency and token ceilings", () => {
    const sql = sqlText();
    expect(sql).toContain("FOR UPDATE");
    expect(sql).toContain("date_trunc('day'");
    expect(sql).toContain("date_trunc('month'");
    expect(sql).toContain("maximum_active_reservations_per_tenant");
    expect(sql).toContain("maximum_input_tokens");
    expect(sql).toContain("maximum_output_tokens");
    expect(sql).toContain("GREATEST(COALESCE(actual_cost_minor_units, 0), reserved_maximum_minor_units)");
    expect((sql.match(/WHEN state = 'RECONCILIATION_REQUIRED' THEN GREATEST\\(COALESCE\\(actual_cost_minor_units, 0\\), reserved_maximum_minor_units\\)/gu) ?? []).length).toBe(2);
  });

  it("binds every operation to the verified tenant and denies direct application table writes", () => {
    const sql = sqlText();
    expect(sql).toContain("current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id");
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("REVOKE ALL ON public.rinovyx_ai_provider_usage_reservations FROM PUBLIC, infinyx_app");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_reserve_ai_provider_usage");
  });

  it("makes duplicate settlement replay idempotent only when provider evidence matches exactly", () => {
    const sql = sqlText();
    expect(sql).toContain("prior_observation public.rinovyx_ai_provider_cost_observations%ROWTYPE");
    expect(sql).toContain("r.state IN ('SETTLED','RECONCILIATION_REQUIRED')");
    expect(sql).toContain("prior_observation.provider_request_id IS DISTINCT FROM requested_provider_request_id");
    expect(sql).toContain("prior_observation.evidence_hash IS DISTINCT FROM requested_evidence_hash");
    expect(sql).toContain("requested_input_tokens IS NULL OR requested_output_tokens IS NULL");
    expect(sql).toContain("requested_evidence_hash IS NULL");
    expect(sql).toContain("requested_evidence_hash !~ '^[a-f0-9]{64}$' THEN");
  });

  it("requires exact evidence on idempotent release and rejects ambiguous release", () => {
    const sql = sqlText();
    expect(sql).toContain("prior_release public.rinovyx_ai_provider_usage_events%ROWTYPE");
    expect(sql).toContain("prior_release.evidence_hash IS DISTINCT FROM requested_evidence_hash");
    expect(sql).toContain("requested_evidence_hash IS NULL OR requested_evidence_hash !~ '^[a-f0-9]{64}$' THEN");
    expect(sql).toContain("Only a proven pre-dispatch reservation may be released");
  });

  it("preserves ambiguous outcomes and append-only financial evidence", () => {
    const sql = sqlText();
    expect(sql).toContain("UNKNOWN_OUTCOME");
    expect(sql).toContain("RECONCILIATION_REQUIRED");
    expect(sql).toContain("Conflicting duplicate AI settlement evidence");
    expect(sql).toContain("BEFORE UPDATE OR DELETE ON public.rinovyx_ai_provider_usage_events");
    expect(sql).toContain("BEFORE UPDATE OR DELETE ON public.rinovyx_ai_provider_cost_observations");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
