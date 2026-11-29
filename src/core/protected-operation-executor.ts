import { randomUUID } from "node:crypto";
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

/** Clone a policy context without invoking getters; reject cycles and exotic values. */
function cloneContextValue(value: unknown, ancestors: WeakSet<object>): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "object") throw new TypeError("Policy context contains a non-cloneable value.");
  if (ancestors.has(value)) throw new TypeError("Policy context cycles are not supported.");
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      const descriptors = Object.getOwnPropertyDescriptors(value);
      const result: unknown[] = new Array(value.length);
      for (const key of Reflect.ownKeys(descriptors)) {
        if (key === "length") continue;
        if (typeof key !== "string" || !/^(0|[1-9][0-9]*)$/.test(key)) {
          throw new TypeError("Policy context arrays cannot contain custom or symbol properties.");
        }
        const index = Number(key);
        const descriptor = descriptors[key];
        if (!Number.isSafeInteger(index) || index >= value.length ||
            !descriptor || !("value" in descriptor) || !descriptor.enumerable) {
          throw new TypeError("Policy context array accessors and hidden properties are not supported.");
        }
        result[index] = cloneContextValue(descriptor.value, ancestors);
      }
      return result;
    }
    if (!isPlainRecord(value)) throw new TypeError("Policy context must contain only plain records and arrays.");
    if (Object.getOwnPropertySymbols(value).length) throw new TypeError("Policy context symbol keys are not supported.");
    const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const key of Object.keys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
        throw new TypeError("Policy context accessors and hidden properties are not supported.");
      }
      result[key] = cloneContextValue(descriptor.value, ancestors);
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

function snapshotPolicyContext(value: unknown): PolicyRequest["context"] | undefined {
  if (value === undefined) return undefined;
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

  /** Remove a composition-time registration when its owning module cannot register. */
  unregister<TInput, TOutput>(operation: ProtectedOperationHandle<TInput, TOutput>): boolean {
    if (!operation || typeof operation !== "object") return false;
    const registration = this.registrations.get(operation as object);
    if (!registration) return false;
    this.registrations.delete(operation as object);
    this.operationIds.delete(registration.id);
    return true;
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

    try {
      if (!registration.validateInput(input)) return this.denied("Protected operation input is invalid.");
    } catch {
      return this.denied("Protected operation input validation failed.");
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
      if (decision.effect !== "allow") return this.denied(decision.reason);
      if (!this.accepting || !this.isCoreReady()) return this.denied("Core Engine is stopping; protected operation denied.");

      // Admission and registration are synchronous with respect to stop().
      const invocationId = randomUUID();
      let settleInvocation!: () => void;
      const settled = new Promise<void>((resolve) => { settleInvocation = resolve; });
      this.activeHandlers.set(invocationId, { controller: operationController, settled });
      try {
        const value = await registration.handler(input, Object.freeze({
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
