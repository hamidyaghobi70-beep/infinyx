import { randomUUID } from "node:crypto";
import { types } from "node:util";
import type {
  PolicyEngine,
  PolicyEvaluationOptions,
  PolicyRequest,
  ProtectedOperationCaller,
  ProtectedOperationContext,
  ProtectedOperationChildContext,
  ProtectedOperationDefinition,
  ProtectedOperationHandle,
  ProtectedOperationPort,
  ProtectedOperationResult
} from "./contracts.js";
import { isValidPolicyRequest, snapshotPolicyDecision } from "./fail-closed-policy-engine.js";
import { snapshotBoundedPolicyData } from "./policy-input-snapshot.js";

const handleBrand: unique symbol = Symbol("ProtectedOperationHandle");
const MAX_PROTECTED_OPERATIONS = 1_024;
const MAX_ACTIVE_PROTECTED_EXECUTIONS = 256;
const MAX_ACTIVE_PROTECTED_OPERATIONS = 256;
const MAX_PENDING_CHILD_ACTIVITIES = 1_024;
const MAX_GLOBAL_PENDING_CHILD_ACTIVITIES = 4_096;
const MAX_CHILD_ACTIVITY_DEPTH = 64;
let globalActiveProtectedOperations = 0;
let globalPendingChildActivities = 0;

interface InternalHandle extends ProtectedOperationHandle {
  readonly [handleBrand]: true;
}

interface ActiveHandler {
  readonly controller: AbortController;
  readonly settled: Promise<void>;
  readonly settle: () => void;
  pendingChildren: number;
  handlerSettled: boolean;
  childFailed: boolean;
}

interface ChildActivityScope {
  open: boolean;
  depth: number;
}

function settleHandlerIfComplete(active: ActiveHandler): void {
  if (active.handlerSettled && active.pendingChildren === 0) active.settle();
}

/**
 * Each child is reserved before its callback runs. A child scope remains open
 * until its task settles, allowing tracked descendants but rejecting late work.
 */
function createChildActivityContext(
  active: ActiveHandler,
  scope: ChildActivityScope
): ProtectedOperationChildContext {
  const runChild = <T>(
    start: (context: ProtectedOperationChildContext) => T | Promise<T>
  ): Promise<T> => {
    const reject = (message: string): Promise<T> => {
      const rejected = Promise.reject<T>(new Error(message));
      void rejected.catch(() => undefined);
      return rejected;
    };
    if (!scope.open) return reject("Child activity scope is already closed.");
    if (signalAborted(active.controller.signal)) {
      return reject("Child activity registration is closed after cancellation.");
    }
    if (active.pendingChildren >= MAX_PENDING_CHILD_ACTIVITIES) {
      return reject("Child activity concurrency limit exceeded.");
    }
    if (globalPendingChildActivities >= MAX_GLOBAL_PENDING_CHILD_ACTIVITIES) {
      return reject("Global child activity concurrency limit exceeded.");
    }
    if (scope.depth >= MAX_CHILD_ACTIVITY_DEPTH) {
      return reject("Child activity nesting limit exceeded.");
    }

    active.pendingChildren += 1;
    globalPendingChildActivities += 1;
    let released = false;
    const releaseReservation = (): void => {
      if (released) return;
      released = true;
      active.pendingChildren -= 1;
      globalPendingChildActivities -= 1;
      settleHandlerIfComplete(active);
    };

    const childScope: ChildActivityScope = { open: true, depth: scope.depth + 1 };
    let started: T | Promise<T>;
    try {
      started = start(createChildActivityContext(active, childScope));
    } catch (error) {
      childScope.open = false;
      active.childFailed = true;
      releaseReservation();
      const rejected = Promise.reject<T>(error);
      void rejected.catch(() => undefined);
      return rejected;
    }

    const tracked = Promise.resolve(started).then(
      (value) => {
        childScope.open = false;
        releaseReservation();
        return value;
      },
      (error: unknown) => {
        childScope.open = false;
        active.childFailed = true;
        releaseReservation();
        throw error;
      }
    );
    void tracked.catch(() => undefined);
    return tracked;
  };

  return Object.freeze({ runChild });
}

interface RegisteredOperation<TInput = unknown, TOutput = unknown> {
  readonly id: string;
  readonly action: string;
  readonly resource: string;
  readonly validateInput: (value: unknown) => value is TInput;
  readonly handler: (input: TInput, context: ProtectedOperationContext) => TOutput | Promise<TOutput>;
}


function isNativeAbortSignal(value: unknown): value is AbortSignal {
  if (typeof value !== "object" || value === null || types.isProxy(value)) return false;
  const getter = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")?.get;
  if (!getter) return false;
  try {
    Reflect.apply(getter, value, []);
    return true;
  } catch {
    return false;
  }
}

function snapshotProtectedOptions(value: unknown): PolicyEvaluationOptions | undefined {
  if (value === undefined) return Object.freeze({});
  if (typeof value !== "object" || value === null || types.isProxy(value) || Array.isArray(value)) {
    return undefined;
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return undefined;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const allowed = new Set(["signal", "parentSignal", "deadlineAt"]);
  const result: { signal?: AbortSignal; parentSignal?: AbortSignal; deadlineAt?: number } = {};
  for (const key of Reflect.ownKeys(descriptors)) {
    if (typeof key !== "string" || !allowed.has(key)) return undefined;
    const descriptor = descriptors[key];
    if (!descriptor || !descriptor.enumerable ||
        !Object.prototype.hasOwnProperty.call(descriptor, "value")) return undefined;
    const field: unknown = descriptor.value;
    if (key === "signal" || key === "parentSignal") {
      if (field !== undefined &&
          !isNativeAbortSignal(field)) return undefined;
      if (field !== undefined) {
        if (key === "signal") result.signal = field as AbortSignal;
        else result.parentSignal = field as AbortSignal;
      }
    } else {
      if (field !== undefined && (typeof field !== "number" || !Number.isFinite(field))) return undefined;
      if (field !== undefined) result.deadlineAt = field as number;
    }
  }
  return Object.freeze(result);
}

function signalAborted(signal: AbortSignal): boolean {
  const getter = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")?.get;
  return getter ? Reflect.apply(getter, signal, []) as boolean : true;
}

function addSignalListener(signal: AbortSignal, listener: () => void): void {
  Reflect.apply(EventTarget.prototype.addEventListener, signal, ["abort", listener, { once: true }]);
}

function removeSignalListener(signal: AbortSignal, listener: () => void): void {
  Reflect.apply(EventTarget.prototype.removeEventListener, signal, ["abort", listener]);
}

function snapshotRegistration<TInput, TOutput>(
  definition: ProtectedOperationDefinition<TInput, TOutput>
): RegisteredOperation<TInput, TOutput> {
  if (typeof definition !== "object" || definition === null || types.isProxy(definition)) {
    throw new TypeError("Protected operation registration must be a non-Proxy data record.");
  }
  const prototype = Object.getPrototypeOf(definition);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("Protected operation registration must be a plain data record.");
  }
  const descriptors = Object.getOwnPropertyDescriptors(definition);
  const allowed = new Set(["id", "action", "resource", "validateInput", "handler"]);
  const values: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of Reflect.ownKeys(descriptors)) {
    if (typeof key !== "string" || !allowed.has(key)) {
      throw new TypeError("Protected operation registration contains unsupported properties.");
    }
    const descriptor = descriptors[key];
    if (!descriptor || !descriptor.enumerable ||
        !Object.prototype.hasOwnProperty.call(descriptor, "value")) {
      throw new TypeError("Protected operation registration requires own enumerable data properties.");
    }
    values[key] = descriptor.value;
  }
  if (typeof values.id !== "string" || !/^[a-z][a-z0-9._-]{0,127}$/.test(values.id) ||
      typeof values.action !== "string" || !values.action.trim() || values.action.trim() !== values.action ||
      values.action.length > 128 || /[\u0000-\u001f\u007f-\u009f]/.test(values.action) ||
      typeof values.resource !== "string" || !values.resource.trim() || values.resource.trim() !== values.resource ||
      values.resource.length > 512 || /[\u0000-\u001f\u007f-\u009f]/.test(values.resource) ||
      typeof values.validateInput !== "function" || types.isProxy(values.validateInput) ||
      typeof values.handler !== "function" || types.isProxy(values.handler)) {
    throw new TypeError("Protected operation registration is invalid.");
  }
  return Object.freeze({
    id: values.id,
    action: values.action,
    resource: values.resource,
    validateInput: values.validateInput as (value: unknown) => value is TInput,
    handler: values.handler as (input: TInput, context: ProtectedOperationContext) => TOutput | Promise<TOutput>
  });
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
  private readonly activeHandlers = new Map<string, ActiveHandler>();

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
    for (const active of this.activeHandlers.values()) {
      if (!signalAborted(active.controller.signal)) {
        active.controller.abort({
          code: "RUNTIME_SHUTDOWN",
          message: "Runtime shutdown requested protected-operation cancellation."
        });
      }
    }
    return this.drainActiveHandlers();
  }

  private async drainActiveHandlers(): Promise<void> {
    while (this.activeHandlers.size > 0) {
      await Promise.all([...this.activeHandlers.values()].map((active) => active.settled));
    }
  }

  register<TInput, TOutput>(definition: ProtectedOperationDefinition<TInput, TOutput>): ProtectedOperationHandle<TInput, TOutput> {
    const registration = snapshotRegistration(definition);
    if (this.operationIds.has(registration.id)) throw new TypeError("Protected operation ID is already registered.");
    if (this.operationIds.size >= MAX_PROTECTED_OPERATIONS) {
      throw new RangeError("Protected operation registration capacity has been reached.");
    }
    const handle: InternalHandle = Object.freeze({ id: registration.id, [handleBrand]: true as const });
    this.registrations.set(handle, registration as RegisteredOperation);
    this.operationIds.add(registration.id);
    return handle;
  }

  private activeExecutions = 0;

  async execute<TInput, TOutput>(
    operation: ProtectedOperationHandle<TInput, TOutput>,
    caller: ProtectedOperationCaller,
    input: TInput,
    options?: PolicyEvaluationOptions
  ): Promise<ProtectedOperationResult<TOutput>> {
    if (this.activeExecutions >= MAX_ACTIVE_PROTECTED_EXECUTIONS) {
      return this.denied("Protected operation execution capacity has been reached.");
    }
    this.activeExecutions += 1;
    try {
      return await this.executeWithinCapacity(operation, caller, input, options);
    } finally {
      this.activeExecutions -= 1;
    }
  }

  private async executeWithinCapacity<TInput, TOutput>(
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
    if (!caller || typeof caller !== "object" || types.isProxy(caller)) {
      return this.denied("Protected operation caller request is invalid.");
    }
    const callerSnapshot = snapshotBoundedPolicyData(caller);
    if (!callerSnapshot.ok || typeof callerSnapshot.value !== "object" ||
        callerSnapshot.value === null || Array.isArray(callerSnapshot.value)) {
      return this.denied("Protected operation caller request is invalid.");
    }
    const callerRecord = callerSnapshot.value as Record<string, unknown>;
    const actorId = callerRecord.actorId;
    const callerContext = callerRecord.context;
    const policyRequestCandidate = {
      actorId,
      action: registration.action,
      resource: registration.resource,
      ...(callerContext === undefined ? {} : { context: callerContext })
    };
    if (!isValidPolicyRequest(policyRequestCandidate)) {
      return this.denied("Protected operation caller request is invalid.");
    }

    const inputSnapshot = snapshotBoundedPolicyData(input);
    if (!inputSnapshot.ok) return this.denied("Protected operation input is invalid.");
    const safeInput = structuredClone(inputSnapshot.value) as TInput;
    try {
      const validInput: unknown = registration.validateInput(safeInput);
      if (validInput !== true) return this.denied("Protected operation input is invalid.");
    } catch {
      return this.denied("Protected operation input validation failed.");
    }

    const safeOptions = snapshotProtectedOptions(options);
    if (!safeOptions) return this.denied("Protected operation options are invalid.");
    const callerSignal = safeOptions.signal;
    const parentSignal = safeOptions.parentSignal;
    if ((callerSignal && signalAborted(callerSignal)) ||
        (parentSignal && signalAborted(parentSignal))) {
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
      addSignalListener(callerSignal, callerAbortListener);
      if (signalAborted(callerSignal)) operationController.abort();
    }
    if (parentSignal) {
      parentAbortListener = () => operationController.abort();
      addSignalListener(parentSignal, parentAbortListener);
      if (signalAborted(parentSignal)) operationController.abort();
    }

    try {
      if (!this.isCoreReady()) return this.denied("Core Engine is stopping or not running; protected operation denied.");
      if (signalAborted(operationController.signal)) return this.denied("Protected operation was cancelled before authorization.");

      let decision: unknown;
      try {
        decision = await this.policy.evaluate(policyRequestCandidate, {
          signal: operationController.signal,
          ...(safeOptions.deadlineAt === undefined ? {} : { deadlineAt: safeOptions.deadlineAt })
        });
      } catch {
        return this.denied("Policy evaluation failed; protected operation denied.");
      }

      // Recheck lifecycle and cancellation immediately before handler admission;
      // there is no await between these checks and invoking the handler.
      if (!this.isCoreReady()) return this.denied("Core Engine is stopping; protected operation denied.");
      if (signalAborted(operationController.signal)) return this.denied("Protected operation was cancelled during authorization.");
      const safeDecision = snapshotPolicyDecision(decision);
      if (!safeDecision) return this.denied("Policy returned an invalid decision; protected operation denied.");
      if (safeDecision.effect !== "allow") return this.denied(safeDecision.reason);
      if (!this.accepting || !this.isCoreReady()) return this.denied("Core Engine is stopping; protected operation denied.");
      if (globalActiveProtectedOperations >= MAX_ACTIVE_PROTECTED_OPERATIONS) {
        return this.denied("Protected operation concurrency limit exceeded.");
      }

      // Reserve process-wide admission before invoking handler code. No await
      // separates the final lifecycle check, reservation, and registry insertion.
      const invocationId = randomUUID();
      let settleInvocation!: () => void;
      const settled = new Promise<void>((resolve) => { settleInvocation = resolve; });
      const active: ActiveHandler = {
        controller: operationController,
        settled,
        settle: () => settleInvocation(),
        pendingChildren: 0,
        handlerSettled: false,
        childFailed: false
      };
      const rootScope: ChildActivityScope = { open: true, depth: 0 };
      globalActiveProtectedOperations += 1;
      this.activeHandlers.set(invocationId, active);
      let value: TOutput | undefined;
      let handlerFailed = false;
      try {
        try {
          value = await registration.handler(safeInput, Object.freeze({
            operationId: invocationId,
            operationDefinitionId: registration.id,
            signal: operationController.signal,
            ...createChildActivityContext(active, rootScope)
          }));
        } catch {
          handlerFailed = true;
        } finally {
          // Existing child tasks may finish and register descendants; new root
          // child registrations are closed as soon as the handler settles.
          rootScope.open = false;
          active.handlerSettled = true;
          settleHandlerIfComplete(active);
        }

        await active.settled;
        if (handlerFailed || active.childFailed) {
          return { status: "failed", reason: "Protected operation handler or child activity failed." };
        }
        return { status: "executed", value: value as TOutput };
      } finally {
        this.activeHandlers.delete(invocationId);
        globalActiveProtectedOperations -= 1;
      }
    } catch {
      return { status: "failed", reason: "Protected operation handler failed." };
    } finally {
      if (callerSignal && callerAbortListener) removeSignalListener(callerSignal, callerAbortListener);
      if (parentSignal && parentAbortListener) removeSignalListener(parentSignal, parentAbortListener);
    }
  }

  private denied<T>(reason: string): ProtectedOperationResult<T> {
    return { status: "denied", reason };
  }
}
