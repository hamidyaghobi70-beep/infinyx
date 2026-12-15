import { types } from "node:util";
import type {
  MemoryAddress,
  MemoryPort,
  PolicyEngine,
  PolicyRequest,
  VersionedMemoryDeleteResult,
  VersionedMemoryPort,
  VersionedMemoryRead,
  VersionedMemoryWriteResult
} from "./contracts.js";
import { MemoryAccessError } from "./memory-error.js";
import { snapshotPolicyDecision } from "./fail-closed-policy-engine.js";
import { snapshotBoundedPolicyData } from "./policy-input-snapshot.js";

/** Published before every memory operation is executed or refused. */
export const MEMORY_ACCESS_DECIDED_EVENT = "memory.access.decided";
/** Published (best effort) when the backing store fails after an allow decision. */
export const MEMORY_ACCESS_FAILED_EVENT = "memory.access.failed";
export const DEFAULT_MAX_MEMORY_VALUE_BYTES = 64 * 1024;
/** Default deadline for one policy evaluation. A timeout is a deny. */
export const DEFAULT_MEMORY_POLICY_TIMEOUT_MS = 5_000;
/** Default deadline for publishing one audit event. A timeout refuses an allowed operation. */
export const DEFAULT_MEMORY_AUDIT_TIMEOUT_MS = 5_000;
const MAX_TIMEOUT_MS = 2_147_483_647;
const TIMED_OUT = Symbol("timed out");
const memoryCapabilityRevokers = new WeakMap<object, (deadlineAt?: number) => Promise<void>>();
const memoryCapabilityScopes = new WeakMap<object, string>();

const MAX_SCOPE_SEGMENT_LENGTH = 128;
const MAX_NAMESPACE_LENGTH = 128;
const MAX_KEY_LENGTH = 256;
const MAX_ACTIVE_MEMORY_OPERATIONS = 256;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;

export type MemoryOperation = "read" | "write" | "delete";

/**
 * Identity binding for one guarded port. It must be issued by the composition root
 * from an authenticated principal. Core v1 does not authenticate: a module must never
 * be able to choose its own tenantId or actorId.
 */
export interface MemoryScope {
  readonly tenantId: string;
  readonly actorId: string;
  readonly moduleId: string;
}

/** Dedicated audit capability; never expose this sink through the module-visible EventBusPort. */
export interface MemoryAuditPort {
  publishDecision(event: MemoryAccessDecidedEvent): Promise<boolean>;
  publishFailure(event: MemoryAccessFailedEvent): Promise<void>;
}

export interface GuardedMemoryPortOptions {
  readonly store: MemoryPort;
  readonly policy: PolicyEngine;
  readonly audit: MemoryAuditPort;
  readonly scope: MemoryScope;
  /** Maximum serialized (UTF-8 JSON) value size. Defaults to 64 KiB. */
  readonly maxValueBytes?: number;
  /** Policy evaluation deadline in ms (1..2^31-1); defaults to 5000. Not cancelled. */
  readonly policyTimeoutMs?: number;
  /** Audit publication deadline in ms (1..2^31-1); defaults to 5000. Handlers are not cancelled. */
  readonly auditTimeoutMs?: number;
}

/** Audit payload. Never contains the stored value. */
export interface MemoryAccessDecidedEvent extends MemoryScope {
  readonly operation: MemoryOperation;
  readonly namespace: string;
  readonly key: string;
  readonly decision: "allow" | "deny";
  readonly reason: string;
}

export interface MemoryAccessFailedEvent extends MemoryScope {
  readonly operation: MemoryOperation;
  readonly namespace: string;
  readonly key: string;
  readonly errorName: string;
}

interface ResolvedTarget {
  readonly namespace: string;
  readonly key: string;
  readonly inner: MemoryAddress;
  readonly resource: string;
}

interface NormalizedDecision {
  readonly effect: "allow" | "deny";
  readonly reason: string;
}

function snapshotMemoryOptionRecord(
  value: unknown,
  allowedKeys: readonly string[],
  errorMessage: string
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || types.isProxy(value) || Array.isArray(value)) {
    throw new TypeError(errorMessage);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError(errorMessage);
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of Reflect.ownKeys(descriptors)) {
    if (typeof key !== "string" || !allowedKeys.includes(key)) throw new TypeError(errorMessage);
    const descriptor = descriptors[key];
    if (!descriptor || !descriptor.enumerable ||
        !Object.prototype.hasOwnProperty.call(descriptor, "value")) throw new TypeError(errorMessage);
    result[key] = descriptor.value;
  }
  return result;
}

function captureTrustedMethod(
  target: unknown,
  name: string,
  optional = false
): ((...args: unknown[]) => unknown) | undefined {
  if ((typeof target !== "object" && typeof target !== "function") ||
      target === null || types.isProxy(target)) throw new TypeError("Invalid memory adapter.");
  let current: object | null = target as object;
  const visited = new Set<object>();
  while (current !== null) {
    if (visited.has(current) || visited.size >= 64 || types.isProxy(current)) {
      throw new TypeError("Invalid memory adapter prototype chain.");
    }
    visited.add(current);
    const descriptor = Object.getOwnPropertyDescriptor(current, name);
    if (descriptor) {
      if (!Object.prototype.hasOwnProperty.call(descriptor, "value")) {
        throw new TypeError("Memory adapter methods must be data properties.");
      }
      if (descriptor.value === undefined && optional) return undefined;
      if (typeof descriptor.value !== "function" || types.isProxy(descriptor.value)) {
        throw new TypeError("Memory adapter methods must be non-Proxy functions.");
      }
      const method = descriptor.value as (...args: unknown[]) => unknown;
      return (...args: unknown[]) => Reflect.apply(method, target, args);
    }
    current = Object.getPrototypeOf(current) as object | null;
  }
  if (optional) return undefined;
  throw new TypeError("Required memory adapter method is missing.");
}

/**
 * Tenant-scoped, policy-checked, audited decorator over a MemoryPort.
 *
 * Enforced for every operation, in order:
 *   1. address and value validation (before any policy or backend call);
 *   2. policy evaluation, default-deny, fail-closed on errors or malformed decisions;
 *   3. audit event publication, fail-closed for allow decisions;
 *   4. backend call against an address that is namespaced by tenant.
 *
 * Values are stored as canonical JSON strings, so backends never receive live object
 * references and callers never receive references into stored data.
 *
 * This class provides isolation and access control logic only. Encryption at rest,
 * key management, retention, backup and durable audit storage are NOT provided.
 */
export class GuardedMemoryPort implements VersionedMemoryPort {
  readonly #storeRead: MemoryPort["read"];
  readonly #storeWrite: MemoryPort["write"];
  readonly #storeDelete: MemoryPort["delete"];
  readonly #storeReadVersioned: VersionedMemoryPort["readVersioned"] | undefined;
  readonly #storeWriteIf: VersionedMemoryPort["writeIf"] | undefined;
  readonly #storeDeleteIf: VersionedMemoryPort["deleteIf"] | undefined;
  readonly #policyEvaluate: PolicyEngine["evaluate"];
  readonly #auditPublishDecision: MemoryAuditPort["publishDecision"];
  readonly #auditPublishFailure: MemoryAuditPort["publishFailure"];
  readonly #scope: MemoryScope;
  readonly #maxValueBytes: number;
  readonly #policyTimeoutMs: number;
  readonly #auditTimeoutMs: number;
  #revoked = false;
  readonly #activeOperations = new Set<Promise<void>>();

  /** Module identity bound to this capability by the composition root. */
  get scopeModuleId(): string {
    return this.#scope.moduleId;
  }

  /** Whether the configured backing store supports the complete versioned contract. */
  get supportsVersioned(): boolean {
    return this.#storeReadVersioned !== undefined &&
      this.#storeWriteIf !== undefined &&
      this.#storeDeleteIf !== undefined;
  }

  constructor(options: GuardedMemoryPortOptions) {
    const safeOptions = snapshotMemoryOptionRecord(
      options,
      ["store", "policy", "audit", "scope", "maxValueBytes", "policyTimeoutMs", "auditTimeoutMs"],
      "GuardedMemoryPort options must contain only stable data properties."
    );
    const store = safeOptions.store;
    const policy = safeOptions.policy;
    const audit = safeOptions.audit;
    let storeRead: MemoryPort["read"];
    let storeWrite: MemoryPort["write"];
    let storeDelete: MemoryPort["delete"];
    let storeReadVersioned: VersionedMemoryPort["readVersioned"] | undefined;
    let storeWriteIf: VersionedMemoryPort["writeIf"] | undefined;
    let storeDeleteIf: VersionedMemoryPort["deleteIf"] | undefined;
    let policyEvaluate: PolicyEngine["evaluate"];
    let auditPublishDecision: MemoryAuditPort["publishDecision"];
    let auditPublishFailure: MemoryAuditPort["publishFailure"];
    try {
      storeRead = captureTrustedMethod(store, "read") as MemoryPort["read"];
      storeWrite = captureTrustedMethod(store, "write") as MemoryPort["write"];
      storeDelete = captureTrustedMethod(store, "delete") as MemoryPort["delete"];
      storeReadVersioned = captureTrustedMethod(store, "readVersioned", true) as VersionedMemoryPort["readVersioned"] | undefined;
      storeWriteIf = captureTrustedMethod(store, "writeIf", true) as VersionedMemoryPort["writeIf"] | undefined;
      storeDeleteIf = captureTrustedMethod(store, "deleteIf", true) as VersionedMemoryPort["deleteIf"] | undefined;
      policyEvaluate = captureTrustedMethod(policy, "evaluate") as PolicyEngine["evaluate"];
      auditPublishDecision = captureTrustedMethod(audit, "publishDecision") as MemoryAuditPort["publishDecision"];
      auditPublishFailure = captureTrustedMethod(audit, "publishFailure") as MemoryAuditPort["publishFailure"];
    } catch {
      throw new TypeError("GuardedMemoryPort dependencies must expose stable non-Proxy data methods.");
    }

    const maxValueBytes = safeOptions.maxValueBytes ?? DEFAULT_MAX_MEMORY_VALUE_BYTES;
    if (typeof maxValueBytes !== "number" || !Number.isSafeInteger(maxValueBytes) || maxValueBytes <= 0) {
      throw new TypeError("maxValueBytes must be a positive safe integer.");
    }
    const policyTimeoutMs = safeOptions.policyTimeoutMs ?? DEFAULT_MEMORY_POLICY_TIMEOUT_MS;
    const auditTimeoutMs = safeOptions.auditTimeoutMs ?? DEFAULT_MEMORY_AUDIT_TIMEOUT_MS;
    if (!isValidTimeout(policyTimeoutMs)) throw new TypeError(`policyTimeoutMs must be an integer from 1 to ${MAX_TIMEOUT_MS}.`);
    if (!isValidTimeout(auditTimeoutMs)) throw new TypeError(`auditTimeoutMs must be an integer from 1 to ${MAX_TIMEOUT_MS}.`);

    let scope: Record<string, unknown>;
    try {
      scope = snapshotMemoryOptionRecord(
        safeOptions.scope,
        ["tenantId", "actorId", "moduleId"],
        "Memory scope must contain only stable data properties."
      );
    } catch {
      throw new MemoryAccessError(
        "MEMORY_INVALID_SCOPE",
        "tenantId, actorId and moduleId must be non-empty strings without control characters."
      );
    }
    const tenantId = scope.tenantId;
    const actorId = scope.actorId;
    const moduleId = scope.moduleId;
    if (!isValidSegment(tenantId, MAX_SCOPE_SEGMENT_LENGTH) ||
        !isValidSegment(actorId, MAX_SCOPE_SEGMENT_LENGTH) ||
        !isValidSegment(moduleId, MAX_SCOPE_SEGMENT_LENGTH)) {
      throw new MemoryAccessError(
        "MEMORY_INVALID_SCOPE",
        "tenantId, actorId and moduleId must be non-empty strings without control characters."
      );
    }

    this.#storeRead = storeRead!;
    this.#storeWrite = storeWrite!;
    this.#storeDelete = storeDelete!;
    this.#storeReadVersioned = storeReadVersioned;
    this.#storeWriteIf = storeWriteIf;
    this.#storeDeleteIf = storeDeleteIf;
    this.#policyEvaluate = policyEvaluate!;
    this.#auditPublishDecision = auditPublishDecision!;
    this.#auditPublishFailure = auditPublishFailure!;
    this.#maxValueBytes = maxValueBytes;
    this.#policyTimeoutMs = policyTimeoutMs;
    this.#auditTimeoutMs = auditTimeoutMs;
    this.#scope = Object.freeze({ tenantId, actorId, moduleId } as MemoryScope);
    memoryCapabilityRevokers.set(this, (deadlineAt) => this.revokeAndDrain(deadlineAt));
    memoryCapabilityScopes.set(this, this.#scope.moduleId);
    Object.freeze(this);
  }

  read(address: MemoryAddress): Promise<unknown | null> {
    return this.trackOperation(async () => {
    const target = this.resolve(address);
    await this.authorize("read", target);

    return this.callStore("read", target, async () => {
      const stored = await this.#storeRead(target.inner);
      if (stored === null) return null;
      if (typeof stored !== "string") {
        throw new TypeError("Backing store returned a value that is not a serialized string.");
      }
      if (Buffer.byteLength(stored, "utf8") > this.#maxValueBytes) {
        throw new TypeError("Backing store value exceeds the configured byte limit.");
      }
      const parsed: unknown = JSON.parse(stored);
      const snapshot = snapshotBoundedPolicyData(parsed);
      if (!snapshot.ok) throw new TypeError("Backing store value exceeds bounded structured-data limits.");
      return snapshot.value;
    });
    });
  }


  write(address: MemoryAddress, value: unknown): Promise<void> {
    return this.trackOperation(async () => {
    const target = this.resolve(address);
    const serialized = this.serialize(value);
    await this.authorize("write", target);
    await this.callStore("write", target, () => this.#storeWrite(target.inner, serialized));
    });
  }


  delete(address: MemoryAddress): Promise<void> {
    return this.trackOperation(async () => {
    const target = this.resolve(address);
    await this.authorize("delete", target);
    await this.callStore("delete", target, () => this.#storeDelete(target.inner));
    });
  }


  readVersioned(address: MemoryAddress): Promise<VersionedMemoryRead> {
    return this.trackOperation(async () => {
    const target = this.resolve(address);
    await this.authorize("read", target);
    return this.callStore("read", target, async () => {
      const rawResult = await this.requireVersionedStore().readVersioned(target.inner);
      const resultSnapshot = snapshotBoundedPolicyData(rawResult);
      if (!resultSnapshot.ok || !isValidVersionedRead(resultSnapshot.value)) {
        throw new TypeError("Backing store returned an invalid versioned read.");
      }
      const result = resultSnapshot.value as VersionedMemoryRead;
      if (!result.exists) return result;
      if (typeof result.value !== "string") {
        throw new TypeError("Backing store returned a value that is not a serialized string.");
      }
      if (Buffer.byteLength(result.value, "utf8") > this.#maxValueBytes) {
        throw new TypeError("Backing store value exceeds the configured byte limit.");
      }
      const parsed: unknown = JSON.parse(result.value);
      const valueSnapshot = snapshotBoundedPolicyData(parsed);
      if (!valueSnapshot.ok) throw new TypeError("Backing store value exceeds bounded structured-data limits.");
      return { exists: true, value: valueSnapshot.value, version: result.version };
    });
    });
  }


  writeIf(
    address: MemoryAddress,
    value: unknown,
    expectedVersion: number
  ): Promise<VersionedMemoryWriteResult> {
    return this.trackOperation(async () => {
    const target = this.resolve(address);
    const serialized = this.serialize(value);
    assertExpectedVersion(expectedVersion);
    await this.authorize("write", target);
    return this.callStore("write", target, async () => {
      const result = await this.requireVersionedStore().writeIf(target.inner, serialized, expectedVersion);
      const snapshot = snapshotBoundedPolicyData(result);
      if (!snapshot.ok || !isValidVersionedWriteResult(snapshot.value)) {
        throw new TypeError("Backing store returned an invalid compare-and-set result.");
      }
      return snapshot.value as VersionedMemoryWriteResult;
    });
    });
  }


  deleteIf(
    address: MemoryAddress,
    expectedVersion: number
  ): Promise<VersionedMemoryDeleteResult> {
    return this.trackOperation(async () => {
    const target = this.resolve(address);
    assertExpectedVersion(expectedVersion);
    await this.authorize("delete", target);
    return this.callStore("delete", target, async () => {
      const result = await this.requireVersionedStore().deleteIf(target.inner, expectedVersion);
      const snapshot = snapshotBoundedPolicyData(result);
      if (!snapshot.ok || !isValidVersionedDeleteResult(snapshot.value)) {
        throw new TypeError("Backing store returned an invalid versioned delete result.");
      }
      return snapshot.value as VersionedMemoryDeleteResult;
    });
    });
  }


  private trackOperation<T>(action: () => Promise<T>): Promise<T> {
    if (this.#revoked) {
      return Promise.reject(new MemoryAccessError(
        "MEMORY_CAPABILITY_REVOKED",
        "Memory capability is closed and no longer accepts operations."
      ));
    }
    if (this.#activeOperations.size >= MAX_ACTIVE_MEMORY_OPERATIONS) {
      return Promise.reject(new MemoryAccessError(
        "MEMORY_CAPACITY_EXCEEDED",
        "Memory operation capacity has been reached."
      ));
    }
    let settle!: () => void;
    const settled = new Promise<void>((resolve) => { settle = resolve; });
    this.#activeOperations.add(settled);
    return (async () => {
      try {
        return await action();
      } finally {
        this.#activeOperations.delete(settled);
        settle();
      }
    })();
  }

  private async revokeAndDrain(deadlineAt?: number): Promise<void> {
    this.#revoked = true;
    const drain = (async () => {
      while (this.#activeOperations.size > 0) {
        await Promise.all([...this.#activeOperations]);
      }
    })();
    if (deadlineAt === undefined || this.#activeOperations.size === 0) {
      await drain;
      return;
    }
    const remainingMs = Math.max(0, deadlineAt - performance.now());
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        drain,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error(
            "Module memory operations did not drain before the shutdown deadline."
          )), remainingMs);
        })
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  private requireVersionedStore(): VersionedMemoryPort {
    if (!this.#storeReadVersioned || !this.#storeWriteIf || !this.#storeDeleteIf) {
      throw new TypeError("The configured memory store does not support atomic versioned operations.");
    }
    return {
      read: this.#storeRead,
      write: this.#storeWrite,
      delete: this.#storeDelete,
      readVersioned: this.#storeReadVersioned,
      writeIf: this.#storeWriteIf,
      deleteIf: this.#storeDeleteIf
    };
  }

  private resolve(address: MemoryAddress): ResolvedTarget {
    let namespace: unknown;
    let key: unknown;
    try {
      const snapshot = snapshotMemoryOptionRecord(
        address,
        ["namespace", "key"],
        "Memory address must contain only stable namespace and key data properties."
      );
      if (Reflect.ownKeys(snapshot).length !== 2) throw new TypeError("Invalid address shape.");
      namespace = snapshot.namespace;
      key = snapshot.key;
    } catch {
      throw new MemoryAccessError(
        "MEMORY_INVALID_ADDRESS",
        "Memory namespace and key must be own enumerable data properties on a plain record."
      );
    }
    if (!isValidSegment(namespace, MAX_NAMESPACE_LENGTH) ||
        !isValidSegment(key, MAX_KEY_LENGTH)) {
      throw new MemoryAccessError(
        "MEMORY_INVALID_ADDRESS",
        "Memory namespace and key must be non-empty strings without control characters within length limits."
      );
    }
    const tenant = encodeURIComponent(this.#scope.tenantId);
    const encodedNamespace = encodeURIComponent(namespace);
    return {
      namespace,
      key,
      inner: Object.freeze({ namespace: tenant + "/" + encodedNamespace, key }),
      resource: "memory://" + tenant + "/" + encodedNamespace + "/" + encodeURIComponent(key)
    };
  }

  private serialize(value: unknown): string {
    const snapshot = snapshotBoundedPolicyData(value);
    if (!snapshot.ok) {
      throw new MemoryAccessError(
        "MEMORY_INVALID_VALUE",
        "Memory value must be safe, bounded structured data."
      );
    }
    let serialized: unknown;
    try {
      serialized = JSON.stringify(snapshot.value);
    } catch (cause) {
      throw new MemoryAccessError(
        "MEMORY_INVALID_VALUE",
        "Memory value must be JSON-serializable.",
        { cause }
      );
    }
    if (typeof serialized !== "string") {
      throw new MemoryAccessError("MEMORY_INVALID_VALUE", "Memory value must be JSON-serializable.");
    }
    if (Buffer.byteLength(serialized, "utf8") > this.#maxValueBytes) {
      throw new MemoryAccessError(
        "MEMORY_INVALID_VALUE",
        "Memory value exceeds the configured byte limit."
      );
    }
    return serialized;
  }

  private async authorize(operation: MemoryOperation, target: ResolvedTarget): Promise<void> {
    const request: PolicyRequest = {
      actorId: this.#scope.actorId,
      action: `memory.${operation}`,
      resource: target.resource,
      context: {
        attributes: Object.freeze({
          tenantId: this.#scope.tenantId,
          moduleId: this.#scope.moduleId,
          namespace: target.namespace
        })
      }
    };

    let decision: NormalizedDecision;
    try {
      const result = await withTimeout(() => this.#policyEvaluate(request), this.#policyTimeoutMs);
      decision = result === TIMED_OUT
        ? { effect: "deny", reason: "Policy evaluation timed out." }
        : normalizeDecision(result);
    } catch {
      decision = { effect: "deny", reason: "Policy evaluation failed." };
    }

    const audit: MemoryAccessDecidedEvent = Object.freeze({
      ...this.#scope,
      operation,
      namespace: target.namespace,
      key: target.key,
      decision: decision.effect,
      reason: decision.reason
    });

    try {
      const published = await withTimeout(
        () => this.#auditPublishDecision(audit),
        this.#auditTimeoutMs
      );
      if (published !== true) {
        throw new Error(
          published === TIMED_OUT
            ? "Memory audit publication timed out."
            : "No memory audit subscriber was registered for atomic dispatch."
        );
      }
    } catch (cause) {
      // An allowed operation that cannot be audited is refused. A denial is refused
      // either way, so its outcome does not depend on the audit sink.
      if (decision.effect === "allow") {
        throw new MemoryAccessError(
          "MEMORY_AUDIT_UNAVAILABLE",
          "Memory access could not be audited and was refused.",
          { cause }
        );
      }
    }

    if (decision.effect !== "allow") {
      throw new MemoryAccessError("MEMORY_ACCESS_DENIED", "Memory access denied.");
    }
  }

  private async callStore<T>(
    operation: MemoryOperation,
    target: ResolvedTarget,
    action: () => Promise<T>
  ): Promise<T> {
    try {
      return await action();
    } catch (cause) {
      await this.reportFailure(operation, target, cause);
      throw new MemoryAccessError("MEMORY_BACKEND_FAILED", "Memory backend operation failed.", {
        cause
      });
    }
  }

  private async reportFailure(
    operation: MemoryOperation,
    target: ResolvedTarget,
    cause: unknown
  ): Promise<void> {
    const safeErrorName = typeof cause === "object" && cause !== null && !types.isProxy(cause) &&
      cause instanceof Error
      ? Object.getOwnPropertyDescriptor(cause, "name")?.value ?? "Error"
      : "UnknownError";
    const failure: MemoryAccessFailedEvent = Object.freeze({
      ...this.#scope,
      operation,
      namespace: target.namespace,
      key: target.key,
      errorName: typeof safeErrorName === "string" ? safeErrorName.slice(0, 128) : "Error"
    });

    try {
      // Failure reporting is best-effort and bounded by the same audit deadline.
      // A stalled subscriber must not delay propagation of the original backend error.
      await withTimeout(
        () => this.#auditPublishFailure(failure),
        this.#auditTimeoutMs
      );
    } catch {
      // Intentionally ignored: reporting must never mask the original backend failure.
    }
  }
}

function assertExpectedVersion(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError("expectedVersion must be a non-negative safe integer.");
  }
}

function isValidVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isValidVersionedRead(value: unknown): value is VersionedMemoryRead {
  if (!value || typeof value !== "object") return false;
  const result = value as { exists?: unknown; version?: unknown; value?: unknown };
  return isValidVersion(result.version) &&
    (result.exists === false || (result.exists === true && "value" in result));
}

function isValidVersionedWriteResult(value: unknown): value is VersionedMemoryWriteResult {
  if (!value || typeof value !== "object") return false;
  const result = value as { status?: unknown; version?: unknown; currentVersion?: unknown };
  return (result.status === "written" && isValidVersion(result.version)) ||
    (result.status === "conflict" && isValidVersion(result.currentVersion));
}

function isValidVersionedDeleteResult(value: unknown): value is VersionedMemoryDeleteResult {
  if (!value || typeof value !== "object") return false;
  const result = value as { status?: unknown; version?: unknown; currentVersion?: unknown };
  return ((result.status === "deleted" || result.status === "not_found") && isValidVersion(result.version)) ||
    (result.status === "conflict" && isValidVersion(result.currentVersion));
}

function isValidTimeout(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_TIMEOUT_MS;
}

/** A deadline does not cancel work; late fulfilment/rejection is consumed. */
function withTimeout<T>(work: () => Promise<T> | T, ms: number): Promise<T | typeof TIMED_OUT> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => { if (!settled) { settled = true; resolve(TIMED_OUT); } }, ms);
    Promise.resolve().then(work).then(
      (value) => { if (!settled) { settled = true; clearTimeout(timer); resolve(value); } },
      (error: unknown) => { if (!settled) { settled = true; clearTimeout(timer); reject(error); } }
    );
  });
}

function isValidSegment(value: unknown, maxLength: number): value is string {
  if (typeof value !== "string") return false;
  if (value.trim().length === 0 || value.length > maxLength) return false;
  if (CONTROL_CHARACTERS.test(value)) return false;
  try {
    // Lone surrogates make encodeURIComponent throw; reject them as malformed.
    encodeURIComponent(value);
  } catch {
    return false;
  }
  return true;
}

function normalizeDecision(result: unknown): NormalizedDecision {
  const decision = snapshotPolicyDecision(result);
  return decision
    ? { effect: decision.effect, reason: decision.reason }
    : { effect: "deny", reason: "Policy returned an invalid decision." };
}


/** Permanently closes a module memory capability and waits for admitted operations. */
export async function revokeGuardedMemoryPort(
  port: GuardedMemoryPort,
  deadlineAt?: number
): Promise<void> {
  const revoke = memoryCapabilityRevokers.get(port);
  if (!revoke) throw new TypeError("Unknown guarded memory capability.");
  await revoke(deadlineAt);
}

/** Returns the module binding only for an exact, frozen capability instance. */
export function getGuardedMemoryPortModuleId(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null || types.isProxy(value)) return undefined;
  if (Object.getPrototypeOf(value) !== GuardedMemoryPort.prototype) return undefined;
  return memoryCapabilityScopes.get(value);
}

/** Checks the exact frozen capability instance and its composition-root module binding. */
export function isGuardedMemoryPortForModule(value: unknown, moduleId: string): value is GuardedMemoryPort {
  return getGuardedMemoryPortModuleId(value) === moduleId;
}
