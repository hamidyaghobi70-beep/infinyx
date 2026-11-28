import { randomUUID } from "node:crypto";
import { types as utilTypes } from "node:util";
import type {
  PolicyEngine,
  PolicyEvaluationOptions,
  PolicyRequest,
  ProtectedOperationCaller,
  ProtectedOperationContext,
  ProtectedOperationDefinition,
  ProtectedOperationHandle,
  ProtectedOperationPort,
  ProtectedOperationResult
} from "./contracts.js";
import { isValidPolicyDecision, isValidPolicyRequest } from "./fail-closed-policy-engine.js";

const handleBrand: unique symbol = Symbol("ProtectedOperationHandle");

interface InternalHandle extends ProtectedOperationHandle {
  readonly [handleBrand]: true;
}

interface RegisteredOperation<TInput = unknown, TOutput = unknown> {
  readonly id: string;
  readonly action: string;
  readonly resource: string;
  readonly validateInput: (value: unknown) => value is TInput;
  readonly handler: (input: TInput, context: ProtectedOperationContext) => TOutput | Promise<TOutput>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

const MAX_SNAPSHOT_DEPTH = 64;
const MAX_SNAPSHOT_NODES = 10_000;
const MAX_SNAPSHOT_STRING_LENGTH = 1_000_000;
const MAX_SNAPSHOT_KEY_LENGTH = 1_024;
const MAX_SNAPSHOT_PROPERTIES_PER_OBJECT = 4_096;
const MAX_SNAPSHOT_TOTAL_BYTES = 4 * 1_024 * 1_024;

interface SnapshotBudget { nodes: number; totalBytes: number }

function addSnapshotBytes(budget: SnapshotBudget, value: string): void {
  budget.totalBytes += Buffer.byteLength(value, "utf8");
  if (budget.totalBytes > MAX_SNAPSHOT_TOTAL_BYTES) {
    throw new TypeError("Snapshot exceeds the permitted total byte size.");
  }
}

/** Clone plain data only, without invoking accessors; reject cycles and oversized graphs. */
function cloneContextValue(
  value: unknown,
  ancestors: WeakSet<object>,
  depth = 0,
  budget: SnapshotBudget = { nodes: 0, totalBytes: 0 }
): unknown {
  budget.nodes += 1;
  if (budget.nodes > MAX_SNAPSHOT_NODES || depth > MAX_SNAPSHOT_DEPTH) {
    throw new TypeError("Snapshot exceeds the permitted complexity.");
  }
  if (typeof value === "string") {
    if (value.length > MAX_SNAPSHOT_STRING_LENGTH) {
      throw new TypeError("Snapshot string exceeds the permitted length.");
    }
    addSnapshotBytes(budget, value);
    return value;
  }
  if (value === null || value === undefined || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "object") throw new TypeError("Snapshot contains a non-cloneable value.");
  // util.types.isProxy does not invoke user-defined Proxy traps. Reject before reflection.
  if (utilTypes.isProxy(value)) throw new TypeError("Snapshot Proxy values are not supported.");
  if (ancestors.has(value)) throw new TypeError("Snapshot cycles are not supported.");
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      if (value.length > MAX_SNAPSHOT_PROPERTIES_PER_OBJECT) {
        throw new TypeError("Snapshot array exceeds the permitted property count.");
      }
      if (Object.getPrototypeOf(value) !== Array.prototype) {
        throw new TypeError("Snapshot arrays must use the standard array prototype.");
      }
      const ownKeys = Reflect.ownKeys(value);
      if (ownKeys.length > MAX_SNAPSHOT_PROPERTIES_PER_OBJECT + 1) {
        throw new TypeError("Snapshot array exceeds the permitted property count.");
      }
      if (ownKeys.some((key) => typeof key === "symbol")) {
        throw new TypeError("Snapshot symbol keys are not supported.");
      }
      const result: unknown[] = [];
      for (let index = 0; index < value.length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
          throw new TypeError("Snapshot arrays must contain only dense data properties.");
        }
        result.push(cloneContextValue(descriptor.value, ancestors, depth + 1, budget));
      }
      if (ownKeys.length !== value.length + 1) {
        throw new TypeError("Snapshot arrays cannot contain custom properties.");
      }
      return result;
    }
    if (!isPlainRecord(value)) throw new TypeError("Snapshot must contain only plain records and arrays.");
    const ownKeys = Reflect.ownKeys(value);
    if (ownKeys.length > MAX_SNAPSHOT_PROPERTIES_PER_OBJECT) {
      throw new TypeError("Snapshot object exceeds the permitted property count.");
    }
    const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const key of ownKeys) {
      if (typeof key === "symbol") throw new TypeError("Snapshot symbol keys are not supported.");
      if (key.length > MAX_SNAPSHOT_KEY_LENGTH) {
        throw new TypeError("Snapshot key exceeds the permitted length.");
      }
      addSnapshotBytes(budget, key);
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
        throw new TypeError("Snapshot accessors and hidden properties are not supported.");
      }
      result[key] = cloneContextValue(descriptor.value, ancestors, depth + 1, budget);
    }
    return result;
  } finally {
    ancestors.delete(value);
  }
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return value;
  for (const key of Reflect.ownKeys(value)) {
    const child = (value as Record<PropertyKey, unknown>)[key];
    deepFreeze(child);
  }
  return Object.freeze(value);
}

function snapshotOperationInput<T>(value: T): T {
  const cloned = cloneContextValue(value, new WeakSet<object>());
  return deepFreeze(cloned) as T;
}

function snapshotPolicyContext(value: unknown): PolicyRequest["context"] | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "object" && value !== null && utilTypes.isProxy(value)) {
    throw new TypeError("Policy context Proxy values are not supported.");
  }
  if (!isPlainRecord(value)) throw new TypeError("Policy context must be a plain object.");
  const cloned = cloneContextValue(value, new WeakSet<object>());
  if (!isPlainRecord(cloned)) throw new TypeError("Policy context snapshot is invalid.");
  return deepFreeze(cloned) as PolicyRequest["context"];
}

/**
 * Central authorization-and-execution boundary. The lifecycle predicate is
 * owned by CoreEngine; only a running Core may admit protected operations.
 */
export class ProtectedOperationExecutor implements ProtectedOperationPort {
  private readonly registrations = new WeakMap<object, RegisteredOperation>();
  private readonly operationIds = new Set<string>();
  // This is in-memory, per-process object-identity duplicate suppression only.
  // It is not durable replay protection and does not provide exactly-once semantics.
  private readonly usedRequests = new WeakMap<object, WeakSet<object>>();
  private accepting = true;
  private readonly activeHandlers = new Map<string, {
    readonly controller: AbortController;
    readonly settled: Promise<void>;
  }>();

  constructor(
    private readonly policy: PolicyEngine,
    private readonly isCoreReady: () => boolean
  ) {}

  /**
   * Close handler admission synchronously, request cooperative cancellation,
   * and wait until every admitted handler has settled before module cleanup.
   */
  closeAdmissionAndDrain(): Promise<void> {
    this.accepting = false;
    for (const active of this.activeHandlers.values()) active.controller.abort("core_shutdown");
    return this.drainActiveHandlers();
  }

  private async drainActiveHandlers(): Promise<void> {
    while (this.activeHandlers.size > 0) {
      await Promise.all([...this.activeHandlers.values()].map((active) => active.settled));
    }
  }

  register<TInput, TOutput>(definition: ProtectedOperationDefinition<TInput, TOutput>): ProtectedOperationHandle<TInput, TOutput> {
    if (!definition || typeof definition.id !== "string" || !definition.id.trim() ||
      typeof definition.action !== "string" || !definition.action.trim() ||
      typeof definition.resource !== "string" || !definition.resource.trim() ||
      typeof definition.validateInput !== "function" || typeof definition.handler !== "function") {
      throw new TypeError("Protected operation registration is invalid.");
    }
    if (this.operationIds.has(definition.id)) throw new TypeError("Protected operation ID is already registered.");
    const handle: InternalHandle = Object.freeze({ id: definition.id, [handleBrand]: true as const });
    const registration: RegisteredOperation<TInput, TOutput> = Object.freeze({
      id: definition.id, action: definition.action, resource: definition.resource,
      validateInput: definition.validateInput, handler: definition.handler
    });
    this.registrations.set(handle, registration as RegisteredOperation);
    this.operationIds.add(definition.id);
    return handle;
  }

  async execute<TInput, TOutput>(
    operation: ProtectedOperationHandle<TInput, TOutput>,
    caller: ProtectedOperationCaller,
    input: TInput,
    options?: PolicyEvaluationOptions
  ): Promise<ProtectedOperationResult<TOutput>> {
    if (!this.accepting || !this.isCoreReady()) return this.denied("Core Engine is not running; protected operation denied.");
    const registration = operation && typeof operation === "object"
      ? this.registrations.get(operation as object) as RegisteredOperation<TInput, TOutput> | undefined
      : undefined;
    if (!registration) return this.denied("Unknown or unregistered protected operation.");
    if (!caller || typeof caller !== "object") return this.denied("Protected operation caller request is invalid.");

    let actorId: unknown;
    let callerContext: unknown;
    try {
      actorId = caller.actorId;
      callerContext = caller.context;
    } catch {
      return this.denied("Protected operation caller request could not be read.");
    }

    let snapshot: PolicyRequest["context"] | undefined;
    try {
      snapshot = snapshotPolicyContext(callerContext);
    } catch {
      return this.denied("Protected operation policy context is invalid or non-cloneable.");
    }
    const policyRequestCandidate = {
      actorId, action: registration.action, resource: registration.resource,
      ...(snapshot === undefined ? {} : { context: snapshot })
    };
    if (!isValidPolicyRequest(policyRequestCandidate)) return this.denied("Protected operation caller request is invalid.");

    let inputSnapshot: TInput;
    try {
      inputSnapshot = snapshotOperationInput(input);
      if (!registration.validateInput(inputSnapshot)) {
        return this.denied("Protected operation input is invalid.");
      }
    } catch {
      return this.denied("Protected operation input is invalid or cannot be safely snapshotted.");
    }

    const callerSignal = options?.signal;
    const parentSignal = options?.parentSignal;
    if (callerSignal?.aborted || parentSignal?.aborted) {
      return this.denied("Protected operation was cancelled before authorization.");
    }

    let used = this.usedRequests.get(operation as object);
    if (!used) { used = new WeakSet<object>(); this.usedRequests.set(operation as object, used); }
    if (used.has(caller as object)) return this.denied("This request object has already been used for this operation.");
    // Reservation is synchronous. A new object identity is a distinct in-memory request.
    used.add(caller as object);

    const operationController = new AbortController();
    let callerAbortListener: (() => void) | undefined;
    let parentAbortListener: (() => void) | undefined;
    if (callerSignal) {
      callerAbortListener = () => operationController.abort();
      callerSignal.addEventListener("abort", callerAbortListener, { once: true });
      if (callerSignal.aborted) operationController.abort();
    }
    if (parentSignal) {
      parentAbortListener = () => operationController.abort();
      parentSignal.addEventListener("abort", parentAbortListener, { once: true });
      if (parentSignal.aborted) operationController.abort();
    }

    try {
      if (!this.isCoreReady()) return this.denied("Core Engine is stopping or not running; protected operation denied.");
      if (operationController.signal.aborted) return this.denied("Protected operation was cancelled before authorization.");

      let decision: unknown;
      try {
        decision = await this.policy.evaluate(policyRequestCandidate, {
          signal: operationController.signal,
          ...(options?.deadlineAt === undefined ? {} : { deadlineAt: options.deadlineAt })
        });
      } catch {
        return this.denied("Policy evaluation failed; protected operation denied.");
      }

      // Recheck lifecycle and cancellation immediately before handler admission;
      // there is no await between these checks and invoking the handler.
      if (!this.isCoreReady()) return this.denied("Core Engine is stopping; protected operation denied.");
      if (operationController.signal.aborted) return this.denied("Protected operation was cancelled during authorization.");
      if (!isValidPolicyDecision(decision)) return this.denied("Policy returned an invalid decision; protected operation denied.");
      if (decision.effect !== "allow") return this.denied("Protected operation denied by policy.");
      if (!this.accepting || !this.isCoreReady()) return this.denied("Core Engine is stopping; protected operation denied.");

      // Admission and registration are synchronous with respect to stop().
      const invocationId = randomUUID();
      let settleInvocation!: () => void;
      const settled = new Promise<void>((resolve) => { settleInvocation = resolve; });
      this.activeHandlers.set(invocationId, { controller: operationController, settled });
      try {
        const value = await registration.handler(inputSnapshot, Object.freeze({
          operationId: invocationId,
          operationDefinitionId: registration.id,
          signal: operationController.signal
        }));
        return { status: "executed", value };
      } finally {
        this.activeHandlers.delete(invocationId);
        settleInvocation();
      }
    } catch {
      return { status: "failed", reason: "Protected operation handler failed." };
    } finally {
      if (callerSignal && callerAbortListener) callerSignal.removeEventListener("abort", callerAbortListener);
      if (parentSignal && parentAbortListener) parentSignal.removeEventListener("abort", parentAbortListener);
    }
  }

  private denied<T>(reason: string): ProtectedOperationResult<T> {
    return { status: "denied", reason };
  }
}
