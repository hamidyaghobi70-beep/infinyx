import { performance } from "node:perf_hooks";
import type { CoreErrorCode } from "./core-error.js";

export type ShutdownDiagnosticField =
  | "lifecycleState"
  | "blockerCodes"
  | "effectiveDrainDeadlineMs"
  | "deadlineSource"
  | "observedAt"
  | "cause";

export type DiagnosticsRole = "runtime_operator" | "security_quality_reviewer";

export interface DiagnosticsAuthorizationRequest {
  readonly principalId: string;
  readonly runtimeScope: string;
  readonly capability: "diagnostics:read";
  readonly requestedFields: readonly ShutdownDiagnosticField[];
}

export interface DiagnosticsGrant {
  readonly role: DiagnosticsRole;
  readonly runtimeScope: string;
  readonly fields: readonly ShutdownDiagnosticField[];
  /** Absolute monotonic expiry, checked on every read. */
  readonly expiresAtMonotonic: number;
}

export interface DiagnosticsAuthorizationPort {
  /** Must authenticate the principal and re-check current grants/revocation on every call. */
  authorize(request: DiagnosticsAuthorizationRequest): Promise<DiagnosticsGrant | undefined>;
}

export interface ShutdownDiagnosticsInput {
  readonly lifecycleState?: string;
  readonly blockerCodes?: readonly CoreErrorCode[];
  readonly effectiveDrainDeadlineMs?: number;
  readonly deadlineSource?: "default" | "explicit";
  readonly observedAt?: string;
  readonly cause?: unknown;
}

export interface ShutdownDiagnosticsSnapshot {
  readonly lifecycleState?: string;
  readonly blockerCodes?: readonly CoreErrorCode[];
  readonly effectiveDrainDeadlineMs?: number;
  readonly deadlineSource?: "default" | "explicit";
  readonly observedAt?: string;
  readonly cause?: Readonly<{ name?: string; code?: CoreErrorCode }>;
}

export type ShutdownDiagnosticsRead =
  | Readonly<{ status: "denied" }>
  | Readonly<{ status: "granted"; snapshot: ShutdownDiagnosticsSnapshot }>;

const FIELDS: readonly ShutdownDiagnosticField[] = Object.freeze([
  "lifecycleState", "blockerCodes", "effectiveDrainDeadlineMs", "deadlineSource", "observedAt", "cause"
]);

const ERROR_NAMES = new Set([
  "Error", "AggregateError", "EvalError", "RangeError", "ReferenceError",
  "SyntaxError", "TypeError", "URIError"
]);

const ERROR_PROTOTYPES = new Map<unknown, string>([
  [Error.prototype, "Error"],
  [AggregateError.prototype, "AggregateError"],
  [EvalError.prototype, "EvalError"],
  [RangeError.prototype, "RangeError"],
  [ReferenceError.prototype, "ReferenceError"],
  [SyntaxError.prototype, "SyntaxError"],
  [TypeError.prototype, "TypeError"],
  [URIError.prototype, "URIError"]
]);

const ERROR_CODES = new Set<CoreErrorCode>([
  "PROTECTED_OPERATION_DRAIN_TIMEOUT",
  "PROTECTED_OPERATION_SHUTDOWN_FAILED",
  "PROTECTED_OPERATION_SHUTDOWN_CONFIG_INVALID",
  "POLICY_EVALUATION_DRAIN_TIMEOUT",
  "POLICY_SHUTDOWN_FAILED",
  "POLICY_DELEGATE_SHUTDOWN_FAILED",
  "POLICY_SHUTDOWN_TIMEOUT",
  "POLICY_RUNTIME_UNRESOLVED",
  "MODULE_STOP_FAILED"
]);

function freezeTree<T>(value: T): T {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return value;
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !("value" in descriptor)) throw new TypeError("Diagnostic snapshots accept data properties only.");
    freezeTree(descriptor.value);
  }
  return Object.freeze(value);
}

function safeCause(value: unknown): Readonly<{ name?: string; code?: CoreErrorCode }> | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  let name: unknown;
  let code: unknown;
  try {
    const prototype = Object.getPrototypeOf(value);
    const expectedName = ERROR_PROTOTYPES.get(prototype);
    const nameDescriptor = Object.getOwnPropertyDescriptor(value, "name");
    const codeDescriptor = Object.getOwnPropertyDescriptor(value, "code");
    name = expectedName && (!nameDescriptor || ("value" in nameDescriptor && nameDescriptor.value === expectedName))
      ? expectedName
      : undefined;
    code = codeDescriptor && "value" in codeDescriptor ? codeDescriptor.value : undefined;
  } catch {
    return undefined;
  }
  const result: { name?: string; code?: CoreErrorCode } = {};
  if (typeof name === "string" && ERROR_NAMES.has(name)) result.name = name;
  if (typeof code === "string" && ERROR_CODES.has(code as CoreErrorCode)) result.code = code as CoreErrorCode;
  return Object.keys(result).length ? Object.freeze(result) : undefined;
}

/** Builds a new allowlisted value tree; never returns caller or runtime-owned objects. */
export function createShutdownDiagnosticsSnapshot(input: ShutdownDiagnosticsInput): ShutdownDiagnosticsSnapshot {
  const snapshot: {
    lifecycleState?: string;
    blockerCodes?: readonly CoreErrorCode[];
    effectiveDrainDeadlineMs?: number;
    deadlineSource?: "default" | "explicit";
    observedAt?: string;
    cause?: Readonly<{ name?: string; code?: CoreErrorCode }>;
  } = {};
  if (input.lifecycleState !== undefined) snapshot.lifecycleState = input.lifecycleState;
  if (input.blockerCodes !== undefined) {
    snapshot.blockerCodes = Object.freeze(input.blockerCodes.filter((code) => ERROR_CODES.has(code)));
  }
  if (input.effectiveDrainDeadlineMs !== undefined) snapshot.effectiveDrainDeadlineMs = input.effectiveDrainDeadlineMs;
  if (input.deadlineSource !== undefined) snapshot.deadlineSource = input.deadlineSource;
  if (input.observedAt !== undefined) snapshot.observedAt = input.observedAt;
  if (input.cause !== undefined) {
    const cause = safeCause(input.cause);
    if (cause) snapshot.cause = cause;
  }
  return freezeTree(snapshot);
}

export async function authorizeDiagnosticsRead(
  authorizer: DiagnosticsAuthorizationPort | undefined,
  principalId: string,
  runtimeScope: string,
  configuredScope: string | undefined,
  requestedFields: readonly ShutdownDiagnosticField[] = FIELDS
): Promise<readonly ShutdownDiagnosticField[] | undefined> {
  if (!authorizer || !configuredScope || runtimeScope !== configuredScope ||
      typeof principalId !== "string" || !principalId.trim() ||
      typeof runtimeScope !== "string" || !runtimeScope.trim() ||
      !Array.isArray(requestedFields) || requestedFields.length === 0 ||
      requestedFields.some((field) => !FIELDS.includes(field)) ||
      new Set(requestedFields).size !== requestedFields.length) return undefined;
  try {
    const fields = Object.freeze([...requestedFields]);
    const request: DiagnosticsAuthorizationRequest = Object.freeze({
      principalId,
      runtimeScope,
      capability: "diagnostics:read",
      requestedFields: fields
    });
    const grant = await authorizer.authorize(request);
    if (!grant || (grant.role !== "runtime_operator" && grant.role !== "security_quality_reviewer") ||
        grant.runtimeScope !== configuredScope ||
        !Number.isFinite(grant.expiresAtMonotonic) ||
        grant.expiresAtMonotonic <= performance.now() ||
        !Array.isArray(grant.fields) ||
        !fields.every((field) => grant.fields.includes(field))) return undefined;
    return fields;
  } catch {
    return undefined;
  }
}
