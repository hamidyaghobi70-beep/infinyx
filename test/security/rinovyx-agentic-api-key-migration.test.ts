import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/098_rinovyx_agentic_api_key_lifecycle.cjs");

describe("RINOVYX Agentic API key lifecycle migration 098", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("stores only fixed-size digests and limits keys to explicit marketing scopes", () => {
    const sql = sqlText();
    expect(sql).toContain("rinovyx_agentic_api_keys");
    expect(sql).toContain("key_hash bytea NOT NULL CHECK (octet_length(key_hash)=32)");
    expect(sql).toContain("scopes <@ ARRAY['marketing.draft','marketing.performance.read']::text[]");
    expect(sql).toContain("expires_at timestamptz");
    expect(sql).toContain("revoked_at timestamptz");
    expect(sql).toContain("last_used_at timestamptz");
  });

  it("enforces tenant RLS and immutable lifecycle evidence", () => {
    const sql = sqlText();
    expect(sql.match(/ENABLE ROW LEVEL SECURITY/gu)).toHaveLength(2);
    expect(sql.match(/FORCE ROW LEVEL SECURITY/gu)).toHaveLength(2);
    expect(sql).toContain("REVOKE ALL ON public.rinovyx_agentic_api_keys FROM PUBLIC, infinyx_app");
    expect(sql).toContain("rinovyx_agentic_api_key_events_append_only");
    expect(sql).toContain("RINOVYX API key lifecycle events are append-only");
  });

  it("requires transaction-bound tenant and actor context for key management", () => {
    const sql = sqlText();
    expect(sql).toContain("current_setting('app.tenant_id',true) IS DISTINCT FROM requested_tenant_id");
    expect(sql).toContain("current_setting('app.user_id',true) IS DISTINCT FROM requested_actor::text");
    expect(sql).toContain("rinovyx_agentic_api_key_create");
    expect(sql).toContain("requested_key_id !~ '^[a-f0-9]{24}$' OR");
    expect(sql).toContain("requested_event_type NOT IN ('CREATED','ROTATED') THEN");
    expect(sql).not.toContain("invalid' USING ERRCODE='42501';$' OR");
    expect(sql).toContain("rinovyx_agentic_api_key_revoke");
    expect(sql).toContain("rinovyx_agentic_api_key_list");
    expect(sql).toContain("requested_key_id !~ '^[a-f0-9]{24}$' THEN");
    expect(sql).toContain("API key revoke authorization invalid");
  });

  it("provides a narrow credential lookup and digest-confirmed last-use touch", () => {
    const sql = sqlText();
    expect(sql).toContain("rinovyx_agentic_api_key_lookup");
    expect(sql).toContain("WHERE k.key_id=requested_key_id");
    expect(sql).toContain("rinovyx_agentic_api_key_touch");
    expect(sql).toContain("key_hash=requested_key_hash");
    expect(sql).toContain("revoked_at IS NULL");
    expect(sql).toContain("expires_at>clock_timestamp()");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
 THEN");
    expect(sql).toContain("API key revoke authorization invalid");
  });

  it("provides a narrow credential lookup and digest-confirmed last-use touch", () => {
    const sql = sqlText();
    expect(sql).toContain("rinovyx_agentic_api_key_lookup");
    expect(sql).toContain("WHERE k.key_id=requested_key_id");
    expect(sql).toContain("rinovyx_agentic_api_key_touch");
    expect(sql).toContain("key_hash=requested_key_hash");
    expect(sql).toContain("revoked_at IS NULL");
    expect(sql).toContain("expires_at>clock_timestamp()");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
 OR");
    expect(sql).toContain("requested_event_type NOT IN ('CREATED','ROTATED') THEN");
    expect(sql).not.toContain("
    expect(sql).toContain("rinovyx_agentic_api_key_revoke");
    expect(sql).toContain("rinovyx_agentic_api_key_list");
    expect(sql).toContain("requested_key_id !~ '^[a-f0-9]{24}$' THEN");
    expect(sql).toContain("API key revoke authorization invalid");
  });

  it("provides a narrow credential lookup and digest-confirmed last-use touch", () => {
    const sql = sqlText();
    expect(sql).toContain("rinovyx_agentic_api_key_lookup");
    expect(sql).toContain("WHERE k.key_id=requested_key_id");
    expect(sql).toContain("rinovyx_agentic_api_key_touch");
    expect(sql).toContain("key_hash=requested_key_hash");
    expect(sql).toContain("revoked_at IS NULL");
    expect(sql).toContain("expires_at>clock_timestamp()");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
 THEN");
    expect(sql).toContain("API key revoke authorization invalid");
  });

  it("provides a narrow credential lookup and digest-confirmed last-use touch", () => {
    const sql = sqlText();
    expect(sql).toContain("rinovyx_agentic_api_key_lookup");
    expect(sql).toContain("WHERE k.key_id=requested_key_id");
    expect(sql).toContain("rinovyx_agentic_api_key_touch");
    expect(sql).toContain("key_hash=requested_key_hash");
    expect(sql).toContain("revoked_at IS NULL");
    expect(sql).toContain("expires_at>clock_timestamp()");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
 OR");
    expect(sql).toContain("rinovyx_agentic_api_key_revoke");
    expect(sql).toContain("rinovyx_agentic_api_key_list");
    expect(sql).toContain("requested_key_id !~ '^[a-f0-9]{24}$' THEN");
    expect(sql).toContain("API key revoke authorization invalid");
  });

  it("provides a narrow credential lookup and digest-confirmed last-use touch", () => {
    const sql = sqlText();
    expect(sql).toContain("rinovyx_agentic_api_key_lookup");
    expect(sql).toContain("WHERE k.key_id=requested_key_id");
    expect(sql).toContain("rinovyx_agentic_api_key_touch");
    expect(sql).toContain("key_hash=requested_key_hash");
    expect(sql).toContain("revoked_at IS NULL");
    expect(sql).toContain("expires_at>clock_timestamp()");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
 THEN");
    expect(sql).toContain("API key revoke authorization invalid");
  });

  it("provides a narrow credential lookup and digest-confirmed last-use touch", () => {
    const sql = sqlText();
    expect(sql).toContain("rinovyx_agentic_api_key_lookup");
    expect(sql).toContain("WHERE k.key_id=requested_key_id");
    expect(sql).toContain("rinovyx_agentic_api_key_touch");
    expect(sql).toContain("key_hash=requested_key_hash");
    expect(sql).toContain("revoked_at IS NULL");
    expect(sql).toContain("expires_at>clock_timestamp()");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
