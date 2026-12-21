import type { AuthenticatedPrincipal } from "../core/authenticated-principal.js";
import type { RinovyxRinaChatMessage, RinovyxRinaConversationStore } from "../core/rinovyx-rina-conversation-runtime.js";
import type { PostgresPoolLike } from "./postgres-pool-adapter.js";
import type { TenantTransaction } from "./tenant-transaction.js";
import { createTenantSqlPool } from "./postgres-pool-adapter.js";
import { runAuthorizedTenantOperation } from "../security/authorized-tenant-operation.js";
import type { PostgresSecurityAuditSink } from "../security/postgres-security-audit-sink.js";

const MAX_MESSAGES = 20;
const MAX_SERIALIZED_BYTES = 128 * 1024;

function validMessage(value: unknown): value is RinovyxRinaChatMessage {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  if (!["system", "user", "assistant", "tool"].includes(String(item.role)) ||
      !(typeof item.content === "string" || item.content === null)) return false;
  if (item.content !== null && item.content.length > 12_000) return false;
  if (item.tool_call_id !== undefined && (typeof item.tool_call_id !== "string" || item.tool_call_id.length > 200)) return false;
  if (item.name !== undefined && (typeof item.name !== "string" || item.name.length > 80)) return false;
  if (item.tool_calls !== undefined) {
    if (!Array.isArray(item.tool_calls) || item.tool_calls.length > 4) return false;
    for (const call of item.tool_calls) {
      if (!call || typeof call !== "object") return false;
      const entry = call as Record<string, unknown>;
      const fn = entry.function;
      if (typeof entry.id !== "string" || entry.id.length > 200 || entry.type !== "function" ||
          !fn || typeof fn !== "object") return false;
      const functionValue = fn as Record<string, unknown>;
      if (typeof functionValue.name !== "string" || functionValue.name.length > 80 ||
          typeof functionValue.arguments !== "string" || functionValue.arguments.length > 4_096) return false;
    }
  }
  return true;
}

function decodeMessages(value: unknown): readonly RinovyxRinaChatMessage[] {
  let decoded: unknown = value;
  if (typeof value === "string") {
    try { decoded = JSON.parse(value) as unknown; }
    catch { throw new Error("Rina conversation persistence is invalid."); }
  }
  if (!Array.isArray(decoded) || decoded.length > MAX_MESSAGES || !decoded.every(validMessage)) {
    throw new Error("Rina conversation persistence is invalid.");
  }
  return decoded as readonly RinovyxRinaChatMessage[];
}

/**
 * PostgreSQL conversation store. The authenticated principal is captured by
 * the factory; tenant and user selectors are checked again on every operation.
 * All SQL runs inside the standard tenant RLS and permission boundary.
 */
export function createPostgresRinovyxRinaConversationStore(input: {
  readonly pool: PostgresPoolLike;
  readonly principal: AuthenticatedPrincipal;
  readonly auditSink: PostgresSecurityAuditSink;
  readonly correlationId: string;
  /** Permission used to persist this user's own chat history. Seller assistant uses read-only business access. */
  readonly conversationPermission?: "marketing.read" | "marketing.manage";
}): RinovyxRinaConversationStore {
  if (!input?.pool || !input.principal || !input.auditSink ||
      typeof input.correlationId !== "string" || input.correlationId.length < 1) {
    throw new TypeError("Authenticated PostgreSQL Rina conversation dependencies are required.");
  }
  const pool = createTenantSqlPool(input.pool);
  const authorize = <Result>(tenantId: string, permission: "marketing.read" | "marketing.manage",
    execute: (transaction: TenantTransaction) => Promise<Result>) =>
    runAuthorizedTenantOperation({
      pool,
      principal: input.principal,
      tenantId,
      resourceTenantId: tenantId,
      permission,
      audit: { sink: input.auditSink, correlationId: input.correlationId },
      execute
    });

  const assertScope = (tenantId: string, subjectId: string, conversationId: string): void => {
    if (subjectId !== input.principal.userId ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(conversationId) ||
        typeof tenantId !== "string" || tenantId.trim().length < 1 || tenantId.length > 256) {
      throw new Error("Rina conversation scope rejected.");
    }
  };

  return Object.freeze({
    async load(scope: Parameters<RinovyxRinaConversationStore["load"]>[0]): Promise<{ revision: number; messages: readonly RinovyxRinaChatMessage[] }> {
      assertScope(scope.tenantId, scope.subjectId, scope.conversationId);
      return authorize(scope.tenantId, "marketing.read", async transaction => {
        const rows = await transaction.query<{ revision: number; messages: unknown }>(
          `SELECT revision, messages
             FROM public.rinovyx_rina_conversations
            WHERE tenant_id = $1 AND user_id = $2::uuid AND conversation_id = $3::uuid
            LIMIT 1`,
          [scope.tenantId, input.principal.userId, scope.conversationId]
        );
        const row = rows[0];
        return row
          ? { revision: row.revision, messages: decodeMessages(row.messages) }
          : { revision: 0, messages: [] };
      });
    },

    async save(change: Parameters<RinovyxRinaConversationStore["save"]>[0]): Promise<boolean> {
      assertScope(change.tenantId, change.subjectId, change.conversationId);
      if (!Number.isSafeInteger(change.expectedRevision) || change.expectedRevision < 0 ||
          !Array.isArray(change.messages) || change.messages.length > MAX_MESSAGES ||
          !change.messages.every(validMessage)) {
        throw new TypeError("Rina conversation update is invalid.");
      }
      const serialized = JSON.stringify(change.messages);
      if (Buffer.byteLength(serialized, "utf8") > MAX_SERIALIZED_BYTES) {
        throw new RangeError("Rina conversation history exceeds the storage limit.");
      }
      return authorize(change.tenantId, input.conversationPermission ?? "marketing.manage", async transaction => {
        const rows = await transaction.query<{ revision: number }>(
          `INSERT INTO public.rinovyx_rina_conversations
             (tenant_id, user_id, conversation_id, revision, messages)
           VALUES ($1, $2::uuid, $3::uuid, 1, $4::jsonb)
           ON CONFLICT (tenant_id, user_id, conversation_id)
           DO UPDATE SET
             revision = public.rinovyx_rina_conversations.revision + 1,
             messages = EXCLUDED.messages,
             updated_at = clock_timestamp()
           WHERE public.rinovyx_rina_conversations.revision = $5
           RETURNING revision`,
          [change.tenantId, input.principal.userId, change.conversationId, serialized, change.expectedRevision]
        );
        return rows.length === 1;
      });
    }
  });
}
