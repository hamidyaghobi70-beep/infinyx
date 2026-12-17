export { CoreEngine } from "./core-engine.js";
export type { CoreEngineOptions } from "./core-engine.js";
export { CoreError } from "./core-error.js";
export type { CoreErrorCode } from "./core-error.js";
export { DefaultDenyPolicyEngine } from "./default-policy-engine.js";
export { FailClosedPolicyEngine } from "./fail-closed-policy-engine.js";
export { InMemoryEventBus } from "./event-bus.js";
export {
  DEFAULT_MAX_MEMORY_VALUE_BYTES,
  GuardedMemoryPort,
  MEMORY_ACCESS_DECIDED_EVENT,
  MEMORY_ACCESS_FAILED_EVENT
} from "./guarded-memory-port.js";
export type {
  GuardedMemoryPortOptions,
  MemoryAuditPort,
  MemoryAccessDecidedEvent,
  MemoryAccessFailedEvent,
  MemoryOperation,
  MemoryScope
} from "./guarded-memory-port.js";
export { InMemoryMemoryStore } from "./in-memory-memory-store.js";
export { SQLiteVersionedMemoryStore } from "./sqlite-memory-store.js";
export { SQLiteAuditPersistence } from "./sqlite-audit-persistence.js";
export { AuditPersistenceError, AUDIT_EVENT_TYPES } from "./audit-persistence.js";
export type {
  AuditAppendReceipt,
  AuditEvent,
  AuditEventType,
  AuditPayloadValue,
  AuditPersistenceErrorCode,
  AuditPersistencePort,
  AuditRecord
} from "./audit-persistence.js";
export { MemoryAccessError } from "./memory-error.js";
export type { MemoryErrorCode } from "./memory-error.js";
export { ModuleRegistry } from "./module-registry.js";
export { ProcessIsolatedPolicyEngine } from "./process-isolated-policy-engine.js";
export type { ProcessIsolatedPolicyEngineOptions, PolicyExecutionEvent } from "./process-isolated-policy-engine.js";
export type {
  CoreLifecycleState,
  CoreModule,
  EventBusPort,
  EventEnvelope,
  EventHandler,
  MemoryAddress,
  MemoryPort,
  VersionedMemoryPort,
  VersionedMemoryRead,
  VersionedMemoryWriteResult,
  VersionedMemoryDeleteResult,
  ModuleContext,
  ModuleLifecycleState,
  PolicyDecision,
  PolicyEngine,
  PolicyEvaluationOptions,
  PolicyExecutionRecord,
  PolicyExecutionLifecycleState,
  PolicyStopReason,
  PolicyCancellationCause,
  PolicyTerminalOutcome,
  PolicyCleanupStatus,
  PolicyRuntimeStatus,
  PolicyRequest,
  ProtectedOperationCaller,
  ProtectedOperationContext,
  ProtectedOperationDefinition,
  ProtectedOperationHandle,
  ProtectedOperationPort,
  ProtectedOperationResult
} from "./contracts.js";

export type {
  DiagnosticsAuthorizationPort,
  DiagnosticsAuthorizationRequest,
  DiagnosticsGrant,
  DiagnosticsRole,
  ShutdownDiagnosticField,
  ShutdownDiagnosticsRead,
  ShutdownDiagnosticsSnapshot
} from "./shutdown-diagnostics.js";

export { createRinovyxCustomerReadCapability, RinovyxCustomerReadCapabilityUnavailableError } from "./rinovyx-customer-read-capability.js";
export type { RinovyxCustomerReadCapabilityPort, RinovyxCustomerReadFilters, RinovyxCustomerRecord, RinovyxCustomerRecordType } from "./rinovyx-customer-read-capability.js";
export * from "./rinovyx-customer-write-capability.js";

export * from "./rinovyx-follow-up-capability.js";

export * from "./rinovyx-growth-read-capability.js";

export { createRinovyxDashboardReadCapability, RinovyxDashboardReadCapabilityUnavailableError } from "./rinovyx-dashboard-read-capability.js";
export type { RinovyxDashboardReadCapabilityPort, RinovyxDashboardReadCapabilitySnapshot } from "./rinovyx-dashboard-read-capability.js";
