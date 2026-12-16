export type CoreErrorCode =
  | "INVALID_MODULE"
  | "DUPLICATE_MODULE"
  | "UNKNOWN_DEPENDENCY"
  | "MODULE_DEPENDENCY_CYCLE"
  | "INVALID_LIFECYCLE_TRANSITION"
  | "MODULE_INITIALIZATION_FAILED"
  | "MODULE_START_FAILED"
  | "MODULE_STOP_FAILED"
  | "MODULE_STOP_TIMEOUT"
  | "MODULE_MEMORY_DRAIN_TIMEOUT"
  | "PROTECTED_OPERATION_DRAIN_TIMEOUT"
  | "EVENT_DISPATCH_DRAIN_TIMEOUT"
  | "POLICY_SHUTDOWN_TIMEOUT"
  | "POLICY_RUNTIME_UNRESOLVED"
  | "MODULE_DEPENDENCY_CLEANUP_BLOCKED"
  | "INVALID_MEMORY_CAPABILITY";

export class CoreError extends Error {
  constructor(
    public readonly code: CoreErrorCode,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "CoreError";
  }
}
