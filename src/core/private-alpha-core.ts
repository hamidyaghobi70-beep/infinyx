import { CoreEngine } from "./core-engine.js";
import type { CoreEngineOptions } from "./core-engine.js";
import { SQLiteAuditPersistence } from "./sqlite-audit-persistence.js";

/**
 * Private Alpha composition root. The SQLite writer remains host-owned and is
 * never exposed through ModuleContext, the protected-operation port, or handlers.
 * Construction fails closed when the configured durable store cannot be opened.
 */
export function createPrivateAlphaCore(
  auditDatabasePath: string,
  options: Omit<CoreEngineOptions, "auditPersistence"> = {}
): CoreEngine {
  const auditPersistence = new SQLiteAuditPersistence(auditDatabasePath);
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
