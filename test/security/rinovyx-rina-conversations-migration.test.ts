import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/101_rinovyx_rina_conversations.cjs");

describe("RINOVYX Rina conversation persistence migration 101", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("creates bounded conversation history scoped to tenant, user and conversation", () => {
    const sql = sqlText();
    expect(sql).toContain("rinovyx_rina_conversations");
    expect(sql).toContain("PRIMARY KEY (tenant_id, user_id, conversation_id)");
    expect(sql).toContain("CHECK (revision >= 0)");
    expect(sql).toContain("CHECK (jsonb_typeof(messages) = 'array')");
    expect(sql).toContain("octet_length(messages::text) <= 131072");
    expect(sql).toContain("rinovyx_rina_conversations_user_updated_idx");
  });

  it("enforces tenant and user isolation with forced RLS", () => {
    const sql = sqlText();
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("current_setting('app.tenant_id', true)");
    expect(sql).toContain("current_setting('app.user_id', true)");
    expect(sql).toContain("WITH CHECK");
    expect(sql).toContain("REVOKE ALL ON public.rinovyx_rina_conversations FROM PUBLIC");
    expect(sql).toContain("GRANT SELECT, INSERT, UPDATE");
  });

  it("removes the conversation store on rollback", () => {
    const statements: string[] = [];
    migration.down({ sql: (statement: string) => statements.push(statement) });
    expect(statements.join("\\n")).toContain("DROP TABLE public.rinovyx_rina_conversations");
  });
});
