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
  /** Authenticated subject to which this grant is bound. */
  readonly principalId: string;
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

/**
 * Explicit read-only role policy. Operators receive operational state but not
 * cause metadata; security/quality reviewers may inspect the sanitized cause.
 * This matrix grants no mutation capability.
 */
export const DIAGNOSTICS_ROLE_FIELD_MATRIX: Readonly<Record<DiagnosticsRole, readonly ShutdownDiagnosticField[]>> =
  Object.freeze({
    runtime_operator: Object.freeze([
      "lifecycleState", "blockerCodes", "effectiveDrainDeadlineMs", "deadlineSource", "observedAt"
    ] as const),
    security_quality_reviewer: Object.freeze([...FIELDS])
  });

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

function copyRequestedFields(value: unknown): readonly ShutdownDiagnosticField[] | undefined {
  try {
    if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return undefined;
    const lengthDescriptor = Object.getOwnPropertyDescriptor(value, "length");
    const length = lengthDescriptor && "value" in lengthDescriptor ? lengthDescriptor.value : undefined;
    if (typeof length !== "number" || !Number.isSafeInteger(length) || length < 1 || length > FIELDS.length) {
      return undefined;
    }
    const result: ShutdownDiagnosticField[] = [];
    const seen = new Set<ShutdownDiagnosticField>();
    for (let index = 0; index < length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (!descriptor || !("value" in descriptor) ||
          typeof descriptor.value !== "string" ||
          !FIELDS.includes(descriptor.value as ShutdownDiagnosticField)) return undefined;
      const field = descriptor.value as ShutdownDiagnosticField;
      if (seen.has(field)) return undefined;
      seen.add(field);
      result.push(field);
    }
    return Object.freeze(result);
  } catch {
    return undefined;
  }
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
      typeof runtimeScope !== "string" || !runtimeScope.trim()) return undefined;
  try {
    const fields = copyRequestedFields(requestedFields);
    if (!fields) return undefined;
    const request: DiagnosticsAuthorizationRequest = Object.freeze({
      principalId,
      runtimeScope,
      capability: "diagnostics:read",
      requestedFields: fields
    });
    const grant: unknown = await authorizer.authorize(request);
    if (typeof grant !== "object" || grant === null || Array.isArray(grant)) return undefined;
    const prototype = Object.getPrototypeOf(grant);
    if (prototype !== Object.prototype && prototype !== null) return undefined;
    const principalDescriptor = Object.getOwnPropertyDescriptor(grant, "principalId");
    const roleDescriptor = Object.getOwnPropertyDescriptor(grant, "role");
    const scopeDescriptor = Object.getOwnPropertyDescriptor(grant, "runtimeScope");
    const fieldsDescriptor = Object.getOwnPropertyDescriptor(grant, "fields");
    const expiryDescriptor = Object.getOwnPropertyDescriptor(grant, "expiresAtMonotonic");
    if (!principalDescriptor || !("value" in principalDescriptor) ||
        !roleDescriptor || !("value" in roleDescriptor) ||
        !scopeDescriptor || !("value" in scopeDescriptor) ||
        !fieldsDescriptor || !("value" in fieldsDescriptor) ||
        !expiryDescriptor || !("value" in expiryDescriptor)) return undefined;
    const boundPrincipal = principalDescriptor.value;
    const role = roleDescriptor.value;
    const scope = scopeDescriptor.value;
    const expiry = expiryDescriptor.value;
    const grantedFields: unknown = fieldsDescriptor.value;
    if (boundPrincipal !== principalId ||
        (role !== "runtime_operator" && role !== "security_quality_reviewer") ||
        scope !== configuredScope ||
        typeof expiry !== "number" || !Number.isFinite(expiry) ||
        expiry <= performance.now() ||
        !Array.isArray(grantedFields)) return undefined;
    if (Object.getPrototypeOf(grantedFields) !== Array.prototype) return undefined;
    const grantLengthDescriptor = Object.getOwnPropertyDescriptor(grantedFields, "length");
    const grantLength = grantLengthDescriptor && "value" in grantLengthDescriptor
      ? grantLengthDescriptor.value
      : undefined;
    if (typeof grantLength !== "number" || !Number.isSafeInteger(grantLength) ||
        grantLength < 1 || grantLength > FIELDS.length) return undefined;
    const roleFields = DIAGNOSTICS_ROLE_FIELD_MATRIX[role as DiagnosticsRole];
    const allowed = new Set<ShutdownDiagnosticField>();
    for (let index = 0; index < grantLength; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(grantedFields, String(index));
      if (!descriptor || !("value" in descriptor) ||
          typeof descriptor.value !== "string" ||
          !FIELDS.includes(descriptor.value as ShutdownDiagnosticField)) return undefined;
      const field = descriptor.value as ShutdownDiagnosticField;
      if (allowed.has(field) || !roleFields.includes(field)) return undefined;
      allowed.add(field);
    }
    if (!fields.every((field) => allowed.has(field))) return undefined;
    return fields;
  } catch {
    return undefined;
  }
}
