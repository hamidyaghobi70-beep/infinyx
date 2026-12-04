import type { AuditPersistenceErrorCode } from "./audit-persistence.js";

export type CoreLifecycleState =
  | "created"
  | "initializing"
  | "initialized"
  | "starting"
  | "running"
  | "stopping"
  | "unresolved"
  | "stopped"
  | "failed";

export type ModuleLifecycleState =
  | "registered"
  | "initializing"
  | "initialized"
  | "starting"
  | "running"
  | "cleaning"
  | "stopping"
  | "stopped"
  | "failed";

export interface EventEnvelope<TPayload = unknown> {
  readonly type: string;
  readonly payload: TPayload;
  readonly occurredAt: Date;
}

export type EventHandler<TPayload = unknown> = (
  event: EventEnvelope<TPayload>
) => void | Promise<void>;

export interface EventBusPort {
  subscribe<TPayload>(type: string, handler: EventHandler<TPayload>): () => void;
  publish<TPayload>(type: string, payload: TPayload): Promise<void>;
  /**
   * Atomically snapshots the currently registered handlers and dispatches to that
   * snapshot. Returns false when no handler was registered at invocation time.
   * Unsubscribing after this call begins does not cancel the in-flight delivery.
   */
  publishIfSubscribed?<TPayload>(type: string, payload: TPayload): Promise<boolean>;
  /** Returns whether at least one handler is registered for the event type. */
  hasSubscribers?(type: string): boolean;
}

export interface MemoryAddress {
  readonly namespace: string;
  readonly key: string;
}

/**
 * Storage boundary. The opt-in SQLite adapter is local, single-process and stores
 * plaintext JSON. Encryption, key management, retention, backup and production
 * security controls remain separate approval and implementation gates.
 */
export interface MemoryPort {
  read(address: MemoryAddress): Promise<unknown | null>;
  write(address: MemoryAddress, value: unknown): Promise<void>;
  delete(address: MemoryAddress): Promise<void>;
}

/**
 * A versioned read distinguishes a missing entry from a stored null value.
 * Versions are monotonically increasing per address and are retained after deletion.
 */
export type VersionedMemoryRead =
  | { readonly exists: true; readonly value: unknown; readonly version: number }
  | { readonly exists: false; readonly version: number };

/** Result of an atomic compare-and-set write. A conflict never mutates the entry. */
export type VersionedMemoryWriteResult =
  | { readonly status: "written"; readonly version: number }
  | { readonly status: "conflict"; readonly currentVersion: number };

/** Result of an atomic version-checked delete. */
export type VersionedMemoryDeleteResult =
  | { readonly status: "deleted"; readonly version: number }
  | { readonly status: "not_found"; readonly version: number }
  | { readonly status: "conflict"; readonly currentVersion: number };

/**
 * Opt-in extension for stores that can prevent lost updates.
 *
 * Contract:
 * - A never-seen address has version 0.
 * - readVersioned returns value/existence and version from one atomic snapshot.
 * - writeIf compares expectedVersion and writes the new value as one atomic action.
 * - Every successful mutation through the inherited legacy write() method also
 *   increments the address version exactly once, atomically with the value change.
 * - Every successful mutation through the inherited legacy delete() method also
 *   increments the address version exactly once, atomically with deletion. Deleting
 *   an already-missing address is a no-op and does not increment the version.
 * - Implementations of this interface must not allow legacy write()/delete() to
 *   bypass revision tracking; a prior versioned snapshot must become stale after
 *   any intervening successful legacy mutation.
 * - deleteIf compares expectedVersion and deletes as one atomic action.
 * - A successful delete of an existing value increments the version exactly once;
 *   the revision is retained as a tombstone so a stale writer cannot recreate it.
 * - deleteIf returns not_found without changing the version when the expected version
 *   matches but the address has no value.
 * - A version mismatch returns conflict and has no storage side effect, including
 *   when the address is currently missing.
 * - The legacy unconditional delete method remains available through MemoryPort, but
 *   version-sensitive callers must use deleteIf rather than read followed by delete.
 * - Versions are non-negative safe integers; implementations must fail rather than
 *   wrap or reuse a version if the next increment would exceed Number.MAX_SAFE_INTEGER.
 *
 * SQLiteVersionedMemoryStore provides an opt-in local implementation. GuardedMemoryPort
 * exposes the same operations through policy and audit checks. Callers must not emulate
 * writeIf/deleteIf with separate read() and write()/delete() calls.
 */
export interface VersionedMemoryPort extends MemoryPort {
  readVersioned(address: MemoryAddress): Promise<VersionedMemoryRead>;
  writeIf(
    address: MemoryAddress,
    value: unknown,
    expectedVersion: number
  ): Promise<VersionedMemoryWriteResult>;
  deleteIf(
    address: MemoryAddress,
    expectedVersion: number
  ): Promise<VersionedMemoryDeleteResult>;
}

export interface PolicyContext {
  readonly attributes?: Readonly<Record<string, unknown>>;
}

export interface PolicyRequest {
  readonly actorId: string;
  readonly action: string;
  readonly resource: string;
  readonly context?: PolicyContext;
}

export interface PolicyDecision {
  readonly effect: "allow" | "deny";
  readonly reason: string;
}

export type PolicyExecutionLifecycleState =
  | "CREATED"
  | "AUTHORIZING"
  | "AUTHORIZED"
  | "RUNNING"
  | "STOP_REQUESTED"
  | "FINALIZING"
  | "TERMINAL"
  | "UNRESOLVED";

export type PolicyStopReason =
  | "CALLER_CANCELLED"
  | "POLICY_TIMEOUT"
  | "RUNTIME_SHUTDOWN"
  | "PARENT_CANCELLED";

export type PolicyTerminalOutcome =
  | "COMPLETED"
  | "CANCELLED"
  | "DENIED"
  | "TIMED_OUT"
  | "FAILED"
  | "UNRESOLVED";

export type PolicyCleanupStatus =
  | "NOT_REQUIRED"
  | "PENDING"
  | "COMPLETED"
  | "FAILED"
  | "UNRESOLVED";

export type PolicyRuntimeStatus =
  | "NOT_STARTED"
  | "RUNNING"
  | "STOP_REQUESTED"
  | "STOPPED"
  | "UNRESOLVED";

export interface PolicyExecutionRecord {
  readonly lifecycle: PolicyExecutionLifecycleState;
  readonly outcome: PolicyTerminalOutcome;
  readonly decision: PolicyDecision;
  readonly runtimeStatus: PolicyRuntimeStatus;
  readonly cleanupStatus: PolicyCleanupStatus;
  readonly stopReason?: PolicyStopReason;
  readonly candidateFrozen: true;
}

export interface PolicyCancellationCause {
  readonly code: PolicyStopReason;
  readonly message: string;
}

export interface PolicyEvaluationOptions {
  readonly signal?: AbortSignal;
  readonly parentSignal?: AbortSignal;
  /** Absolute monotonic deadline in milliseconds from performance.now()'s time origin. */
  readonly deadlineAt?: number;
  /** Runtime-owned monotonic deadline; if both monotonic deadline fields are supplied, the earlier one wins. */
  readonly deadlineAtMonotonic?: number;
  /** Runtime-owned registration boundary for asynchronous evaluator child work. This tracks settlement; it is not a same-process sandbox or a general resource broker. */
  readonly runChildActivity?: <T>(activity: (signal: AbortSignal) => T | Promise<T>) => Promise<T>;
  /** Immutable first-cause and subsequent-cause history for the current evaluation. */
  readonly getCancellationProvenance?: () => readonly PolicyCancellationCause[];
}

export interface PolicyShutdownOptions {
  readonly deadlineAtMonotonic: number;
}

export interface PolicyEngine {
  evaluate(request: PolicyRequest, options?: PolicyEvaluationOptions): Promise<PolicyDecision>;
  /** Stop accepting work and request termination of active policy evaluations. */
  shutdown?(options?: PolicyShutdownOptions): Promise<void>;
}

/** Caller-supplied authorization attributes. actorId is not authenticated by Core. */
export interface ProtectedOperationCaller {
  readonly actorId: string;
  readonly context?: PolicyContext;
}

/** Opaque operation reference; valid references are issued by the Core composition root. */
export interface ProtectedOperationHandle<TInput = unknown, TOutput = unknown> {
  readonly id: string;
}

export interface ProtectedOperationContext {
  /** Unique correlation identifier for this invocation, not the registered operation definition. */
  readonly operationId: string;
  /** Stable identifier of the registered operation definition. */
  readonly operationDefinitionId: string;
  readonly signal: AbortSignal;
  /**
   * Register asynchronous dependent work before it starts. Core retains an
   * independent settlement record until the activity and bookkeeping complete.
   * This tracking capability does not sandbox ambient APIs or grant resource handles.
   */
  readonly runChildActivity: <T>(activity: (signal: AbortSignal) => T | Promise<T>) => Promise<T>;
  /** Immutable first-cause and subsequent-cause history for this invocation. */
  readonly getCancellationProvenance: () => readonly PolicyCancellationCause[];
}

export interface ProtectedOperationDefinition<TInput, TOutput> {
  readonly id: string;
  readonly action: string;
  readonly resource: string;
  readonly validateInput: (value: unknown) => value is TInput;
  readonly handler: (
    input: TInput,
    context: ProtectedOperationContext
  ) => TOutput | Promise<TOutput>;
}

export type ProtectedOperationResult<TOutput> =
  | { readonly status: "executed"; readonly value: TOutput }
  | { readonly status: "denied"; readonly reason: string }
  | { readonly status: "failed"; readonly reason: string }
  | {
      readonly status: "audit_unresolved";
      readonly operationId: string;
      readonly eventId: string;
      readonly phase: "intent" | "cancellation" | "outcome";
      readonly auditState: "failed" | "unknown";
      readonly failureCode: AuditPersistenceErrorCode;
      readonly failures: readonly {
        readonly eventId: string;
        readonly phase: "intent" | "cancellation" | "outcome";
        readonly auditState: "failed" | "unknown";
        readonly failureCode: AuditPersistenceErrorCode;
      }[];
      readonly handlerOutcome?: "succeeded" | "failed";
    };

/** Execute-only capability supplied to modules; registration is not exposed. */
export interface ProtectedOperationPort {
  execute<TInput, TOutput>(
    operation: ProtectedOperationHandle<TInput, TOutput>,
    caller: ProtectedOperationCaller,
    input: TInput,
    options?: PolicyEvaluationOptions
  ): Promise<ProtectedOperationResult<TOutput>>;
}


export interface ModuleContext {
  readonly moduleId: string;
  /** Aborted synchronously when CoreEngine shutdown begins. */
  readonly shutdownSignal?: AbortSignal;
  readonly events: EventBusPort;
  readonly protectedOperations: ProtectedOperationPort;
  readonly memory?: MemoryPort;
  /** Present only when the guarded backing store supports atomic CAS operations. */
  readonly versionedMemory?: VersionedMemoryPort;
}

export interface CoreModule {
  readonly id: string;
  readonly version: string;
  readonly dependencies?: readonly string[];
  initialize?(context: ModuleContext): void | Promise<void>;
  start?(context: ModuleContext): void | Promise<void>;
  stop?(context: ModuleContext): void | Promise<void>;
}
