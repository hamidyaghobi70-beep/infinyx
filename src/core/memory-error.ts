export type MemoryErrorCode =
  | "MEMORY_INVALID_SCOPE"
  | "MEMORY_INVALID_ADDRESS"
  | "MEMORY_INVALID_VALUE"
  | "MEMORY_ACCESS_DENIED"
  | "MEMORY_AUDIT_UNAVAILABLE"
  | "MEMORY_BACKEND_FAILED"
  | "MEMORY_OUTCOME_UNKNOWN";

export type MemoryOutcomeUnknownPhase =
  | "decision_recording"
  | "prior_operation_lookup"
  | "backend_execution"
  | "audit_finalization";

export type MemoryEffectKnowledge =
  | "not_started"
  | "may_have_occurred"
  | "observed_succeeded";

export type MemoryOutcomeUnknownOperation = "read" | "write" | "delete";

/** Safe, structured context for an outcome that cannot yet be classified as success or failure. */
export interface MemoryOutcomeUnknownContext {
  readonly logicalOperationId: string;
  readonly executionId: string;
  readonly operation: MemoryOutcomeUnknownOperation;
  readonly phase: MemoryOutcomeUnknownPhase;
  readonly effect: MemoryEffectKnowledge;
}

/**
 * Error raised by the memory boundary. Messages are deliberately generic: policy
 * reasons, backend details and stored values are never included. Use `cause` and
 * the audit events for diagnostics.
 */
export class MemoryAccessError extends Error {
  constructor(
    public readonly code: MemoryErrorCode,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "MemoryAccessError";
  }
}

/**
 * A memory operation's effect or durable audit finalization is uncertain.
 * Callers may resolve the same logical operation ID, but must not blindly replay
 * the underlying memory operation.
 *
 * This error type is an API contract only. It does not allocate operation IDs,
 * perform reconciliation, or make MemoryPort operations idempotent by itself.
 */
export class MemoryOutcomeUnknownError extends MemoryAccessError {
  readonly logicalOperationId: string;
  readonly executionId: string;
  readonly operation: MemoryOutcomeUnknownOperation;
  readonly phase: MemoryOutcomeUnknownPhase;
  readonly effect: MemoryEffectKnowledge;
  readonly retry = "resolve_same_operation_only" as const;

  constructor(context: MemoryOutcomeUnknownContext) {
    const snapshot = snapshotOutcomeUnknownContext(context);
    super(
      "MEMORY_OUTCOME_UNKNOWN",
      "Memory operation outcome is unknown; resolve the same logical operation before retrying."
    );
    this.name = "MemoryOutcomeUnknownError";
    this.logicalOperationId = snapshot.logicalOperationId;
    this.executionId = snapshot.executionId;
    this.operation = snapshot.operation;
    this.phase = snapshot.phase;
    this.effect = snapshot.effect;
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function snapshotOutcomeUnknownContext(
  context: MemoryOutcomeUnknownContext
): Readonly<MemoryOutcomeUnknownContext> {
  if (!context || typeof context !== "object") {
    throw new TypeError("Outcome-unknown context is invalid.");
  }

  let logicalOperationId: unknown;
  let executionId: unknown;
  let operation: unknown;
  let phase: unknown;
  let effect: unknown;
  try {
    logicalOperationId = context.logicalOperationId;
    executionId = context.executionId;
    operation = context.operation;
    phase = context.phase;
    effect = context.effect;
  } catch {
    throw new TypeError("Outcome-unknown context is invalid.");
  }

  const validEffectForPhase =
    (phase === "decision_recording" && effect === "not_started") ||
    ((phase === "prior_operation_lookup" || phase === "backend_execution") &&
      effect === "may_have_occurred") ||
    (phase === "audit_finalization" && effect === "observed_succeeded");

  if (
    typeof logicalOperationId !== "string" || !UUID_PATTERN.test(logicalOperationId) ||
    typeof executionId !== "string" || !UUID_PATTERN.test(executionId) ||
    logicalOperationId.toLowerCase() === executionId.toLowerCase() ||
    (operation !== "read" && operation !== "write" && operation !== "delete") ||
    (phase !== "decision_recording" && phase !== "prior_operation_lookup" &&
      phase !== "backend_execution" && phase !== "audit_finalization") ||
    (effect !== "not_started" && effect !== "may_have_occurred" && effect !== "observed_succeeded") ||
    !validEffectForPhase
  ) {
    throw new TypeError("Outcome-unknown context is invalid.");
  }

  return Object.freeze({
    logicalOperationId,
    executionId,
    operation,
    phase,
    effect
  });
}
