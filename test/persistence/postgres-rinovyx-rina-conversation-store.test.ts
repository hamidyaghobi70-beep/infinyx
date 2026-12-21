import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createTestPrincipal } from "../security/test-principal.js";
import { createPostgresRinovyxRinaConversationStore } from "../../src/persistence/postgres-rinovyx-rina-conversation-store.js";
import { PostgresSecurityAuditSink } from "../../src/security/postgres-security-audit-sink.js";

const tenantId = "00000000-0000-4000-8000-000000000010";
const userId = "00000000-0000-4000-8000-000000000001";

async function createViewerStore(permission?: "marketing.read" | "marketing.manage") {
  const statements: string[] = [];
  const client = {
    query: async (sql: string) => {
      statements.push(sql);
      if (sql.includes("infinyx_get_current_tenant_membership")) {
        return {
          rows: [{
            membership_id: "00000000-0000-4000-8000-000000000020",
            role: "viewer",
            generation: 1,
            version: "1"
          }],
          rowCount: 1
        };
      }
      if (sql.includes("INSERT INTO public.rinovyx_rina_conversations")) {
        return { rows: [{ revision: 1 }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO security_audit_events")) {
        return { rows: [{ event_id: randomUUID() }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release: () => undefined
  };
  const pool = { connect: async () => client };
  const principal = await createTestPrincipal({
    issuer: "https://issuer.infinyx.test",
    audience: "infinyx-test",
    subject: "rinovyx-rina-conversation-store-test",
    userId
  });
  const store = createPostgresRinovyxRinaConversationStore({
    pool: pool as never,
    principal,
    auditSink: new PostgresSecurityAuditSink(pool as never),
    correlationId: randomUUID(),
    ...(permission ? { conversationPermission: permission } : {})
  });
  return { store, statements };
}

describe("PostgreSQL Rina conversation store permission boundary", () => {
  it("allows a viewer to persist only their own seller-assistant conversation under marketing.read", async () => {
    const { store, statements } = await createViewerStore("marketing.read");
    const saved = await store.save({
      tenantId,
      subjectId: userId,
      conversationId: randomUUID(),
      expectedRevision: 0,
      messages: [{ role: "user", content: "چطور محصول اضافه کنم؟" }]
    });

    expect(saved).toBe(true);
    expect(statements.some(sql => sql.includes("INSERT INTO public.rinovyx_rina_conversations"))).toBe(true);
    expect(statements.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(false);
  });

  it("does not grant viewers marketing.manage when no conversation permission is supplied", async () => {
    const { store, statements } = await createViewerStore();
    await expect(store.save({
      tenantId,
      subjectId: userId,
      conversationId: randomUUID(),
      expectedRevision: 0,
      messages: [{ role: "user", content: "متن تبلیغاتی بساز" }]
    })).rejects.toThrow("Tenant authorization failed.");

    expect(statements.some(sql => sql.includes("INSERT INTO public.rinovyx_rina_conversations"))).toBe(false);
    expect(statements.some(sql => sql.includes("INSERT INTO security_audit_events"))).toBe(true);
  });
});
