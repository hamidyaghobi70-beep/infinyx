import { CoreEngine } from "./core-engine.js";
import type { CoreEngineOptions } from "./core-engine.js";
import { SQLiteAuditPersistence } from "./sqlite-audit-persistence.js";
import type { AuditPersistencePort } from "./audit-persistence.js";

/**
 * Private Alpha composition root. The selected Audit writer remains host-owned
 * and is never exposed through ModuleContext, the protected-operation port, or
 * handlers. Local profiles may use SQLite; ephemeral hosts inject PostgreSQL.
 * Construction fails closed when the configured durable store is unavailable.
 */
export function createPrivateAlphaCore(
  auditStorage: string | AuditPersistencePort,
  options: Omit<CoreEngineOptions, "auditPersistence"> = {}
): CoreEngine {
  const auditPersistence = typeof auditStorage === "string"
    ? new SQLiteAuditPersistence(auditStorage)
    : auditStorage;
  try {
    const core = new CoreEngine({ ...options, auditPersistence });
    core.register({
      id: "audit-persistence",
      version: "1.0.0",
      stop: () => auditPersistence.close()
    });
    return core;
  } catch (error) {
    void auditPersistence.close().catch(() => undefined);
    throw error;
  }
}
