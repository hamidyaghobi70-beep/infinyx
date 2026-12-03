export type CoreErrorCode =
  | "INVALID_MODULE"
  | "DUPLICATE_MODULE"
  | "UNKNOWN_DEPENDENCY"
  | "MODULE_DEPENDENCY_CYCLE"
  | "INVALID_LIFECYCLE_TRANSITION"
  | "MODULE_INITIALIZATION_FAILED"
  | "MODULE_START_FAILED"
  | "MODULE_STOP_FAILED"
  | "PROTECTED_OPERATION_SHUTDOWN_CONFIG_INVALID"
  | "PROTECTED_OPERATION_SHUTDOWN_FAILED"
  | "PROTECTED_OPERATION_DRAIN_TIMEOUT"
  | "POLICY_EVALUATION_DRAIN_TIMEOUT"
  | "POLICY_SHUTDOWN_FAILED"
  | "POLICY_DELEGATE_SHUTDOWN_FAILED"
  | "POLICY_SHUTDOWN_TIMEOUT"
  | "POLICY_RUNTIME_UNRESOLVED"
  | "MODULE_DEPENDENCY_CLEANUP_BLOCKED"
  | "INVALID_MEMORY_CAPABILITY";

export interface CoreErrorDetails {
  readonly blockerCodes: readonly CoreErrorCode[];
}

export class CoreError extends Error {
  public readonly details?: CoreErrorDetails;

  constructor(
    public readonly code: CoreErrorCode,
    message: string,
    options?: ErrorOptions,
    details?: CoreErrorDetails
  ) {
    super(message, options);
    this.name = "CoreError";
    if (details) {
      this.details = Object.freeze({
        blockerCodes: Object.freeze([...details.blockerCodes])
      });
    }
  }
}
