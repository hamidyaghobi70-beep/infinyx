import { randomUUID } from "node:crypto";
import { AuditPersistenceError } from "./audit-persistence.js";
import type { AuditEventType, AuditPersistenceErrorCode, AuditPersistencePort } from "./audit-persistence.js";
import type {
  PolicyEngine,
  PolicyEvaluationOptions,
  PolicyRequest,
  ProtectedOperationCaller,
  ProtectedOperationContext,
  ProtectedOperationDefinition,
  ProtectedOperationHandle,
  ProtectedOperationPort,
  ProtectedOperationResult,
  PolicyCancellationCause,
  PolicyStopReason,
  EventBusPort
} from "./contracts.js";
import { isValidPolicyDecision, isValidPolicyRequest } from "./fail-closed-policy-engine.js";

const handleBrand: unique symbol = Symbol("ProtectedOperationHandle");

interface InternalHandle extends ProtectedOperationHandle {
  readonly [handleBrand]: true;
}

interface AuditFailure {
  readonly eventId: string;
  readonly phase: "intent" | "cancellation" | "outcome";
  readonly auditState: "failed" | "unknown";
  readonly failureCode: AuditPersistenceErrorCode;
}

interface ActiveInvocation {
  readonly operationId: string;
  readonly operationDefinitionId: string;
  readonly controller: AbortController;
  readonly settled: Promise<void>;
  readonly cancellationCauses: PolicyCancellationCause[];
  readonly auditFailures: AuditFailure[];
  auditTail: Promise<void>;
  handlerSettled: boolean;
}

interface ActiveChildActivity {
  readonly childActivityId: string;
  readonly parentOperationId: string;
  readonly capabilityId: "protected-operation.runChildActivity";
  readonly controller: AbortController;
  readonly settled: Promise<void>;
  readonly cancellationCauses: PolicyCancellationCause[];
  settlementState: "REGISTERED" | "RUNNING" | "SETTLED";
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
      const result = value.map((item) => cloneContextValue(item, ancestors));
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
  private readonly activeInvocations = new Map<string, ActiveInvocation>();
  private readonly activeChildActivities = new Map<string, ActiveChildActivity>();
  private closing = false;

  constructor(
    private readonly policy: PolicyEngine,
    private readonly isCoreReady: () => boolean,
    private readonly events?: EventBusPort,
    private readonly auditPersistence?: AuditPersistencePort
  ) {}

  get activeInvocationCount(): number { return this.activeInvocations.size; }
  get activeChildActivityCount(): number { return this.activeChildActivities.size; }

  beginShutdown(): void {
    if (this.closing) return;
    this.closing = true;
    for (const invocation of this.activeInvocations.values()) {
      if (!invocation.handlerSettled && this.recordCancellation(invocation.cancellationCauses, "RUNTIME_SHUTDOWN")) {
        this.publishLifecycleEvent("protected-operation.cancellation", {
          operationId: invocation.operationId, code: "RUNTIME_SHUTDOWN"
        });
        void this.appendAuditEvent(invocation, "protected-operation.cancellation", "cancellation").catch(() => undefined);
      }
      if (!invocation.controller.signal.aborted) {
        invocation.controller.abort(Object.freeze({ code: "RUNTIME_SHUTDOWN" }));
      }
    }
    // Child work can outlive its parent handler. Keep its cancellation handle
    // independently reachable until the child settles.
    for (const child of this.activeChildActivities.values()) {
      this.recordCancellation(child.cancellationCauses, "RUNTIME_SHUTDOWN");
      if (!child.controller.signal.aborted) {
        child.controller.abort(Object.freeze({ code: "RUNTIME_SHUTDOWN" }));
      }
    }
  }

  async drain(): Promise<void> {
    // Re-snapshot after every settlement wave. A handler can register a child
    // while the initial drain is already waiting for that handler to settle.
    while (this.activeInvocations.size > 0 || this.activeChildActivities.size > 0) {
      const pending = [
        ...[...this.activeInvocations.values()].map((item) => item.settled),
        ...[...this.activeChildActivities.values()].map((item) => item.settled)
      ];
      if (pending.length === 0) continue;
      await Promise.all(pending);
    }
  }

  private recordCancellation(causes: PolicyCancellationCause[], code: PolicyStopReason): boolean {
    if (causes.some((cause) => cause.code === code)) return false;
    const messages: Record<PolicyStopReason, string> = {
      CALLER_CANCELLED: "Caller cancellation requested.",
      PARENT_CANCELLED: "Parent cancellation requested.",
      POLICY_TIMEOUT: "Policy evaluation timed out.",
      RUNTIME_SHUTDOWN: "Runtime shutdown requested cancellation."
    };
    causes.push(Object.freeze({ code, message: messages[code] }));
    return true;
  }

  private publishLifecycleEvent(type: string, payload: Readonly<Record<string, string>>): void {
    if (!this.events) return;
    void this.events.publish(type, Object.freeze({ ...payload })).catch(() => undefined);
  }

  private appendAuditEvent(
    invocation: ActiveInvocation,
    eventType: AuditEventType,
    phase: AuditFailure["phase"]
  ): Promise<void> {
    if (!this.auditPersistence) return Promise.resolve();
    const eventId = randomUUID();
    const occurredAt = new Date().toISOString();
    const append = invocation.auditTail.catch(() => undefined).then(async () => {
      try {
        const receipt = await this.auditPersistence!.append({
          eventId,
          schemaVersion: 1,
          eventType,
          operationId: invocation.operationId,
          operationDefinitionId: invocation.operationDefinitionId,
          occurredAt,
          payload: {}
        });
        if (receipt.eventId !== eventId ||
          (receipt.status !== "committed" && receipt.status !== "already_committed") ||
          !Number.isSafeInteger(receipt.sequence) || receipt.sequence < 1 ||
          !Number.isFinite(Date.parse(receipt.committedAt))) {
          throw new AuditPersistenceError(
            "AUDIT_COMMIT_UNKNOWN",
            "Audit append returned an invalid commit receipt.",
            eventId
          );
        }
      } catch (error) {
        const auditError = error instanceof AuditPersistenceError
          ? error
          : new AuditPersistenceError(
              "AUDIT_STORAGE_UNAVAILABLE",
              "Audit persistence could not confirm the lifecycle event.",
              eventId,
              { cause: error }
            );
        invocation.auditFailures.push({
          eventId,
          phase,
          auditState: auditError.code === "AUDIT_COMMIT_UNKNOWN" ? "unknown" : "failed",
          failureCode: auditError.code
        });
        throw auditError;
      }
    });
    invocation.auditTail = append;
    return append;
  }

  private unresolvedAuditResult<TOutput>(
    invocation: ActiveInvocation,
    handlerOutcome?: "succeeded" | "failed"
  ): ProtectedOperationResult<TOutput> | undefined {
    const failure = invocation.auditFailures[0];
    if (!failure) return undefined;
    return {
      status: "audit_unresolved",
      operationId: invocation.operationId,
      eventId: failure.eventId,
      phase: failure.phase,
      auditState: failure.auditState,
      failureCode: failure.failureCode,
      failures: Object.freeze(invocation.auditFailures.map(item => Object.freeze({ ...item }))),
      ...(handlerOutcome === undefined ? {} : { handlerOutcome })
    };
  }

  private cancellationReason(signal: AbortSignal, fallback: PolicyStopReason): PolicyStopReason {
    try {
      const reason: unknown = signal.reason;
      if (typeof reason !== "object" || reason === null) return fallback;
      const descriptor = Object.getOwnPropertyDescriptor(reason, "code");
      const code = descriptor && "value" in descriptor ? descriptor.value : undefined;
      return code === "CALLER_CANCELLED" || code === "PARENT_CANCELLED" ||
        code === "POLICY_TIMEOUT" || code === "RUNTIME_SHUTDOWN" ? code : fallback;
    } catch {
      return fallback;
    }
  }

  private runChildActivity<T>(
    parentOperationId: string,
    parentSignal: AbortSignal,
    activity: (signal: AbortSignal) => T | Promise<T>
  ): Promise<T> {
    if (this.closing || parentSignal.aborted || !this.activeInvocations.has(parentOperationId)) {
      return Promise.reject(new Error("Child activity admission is closed."));
    }
    if (typeof activity !== "function") {
      return Promise.reject(new TypeError("Child activity must be a function."));
    }

    const childActivityId = randomUUID();
    const controller = new AbortController();
    const cancellationCauses: PolicyCancellationCause[] = [];
    let resolveSettled!: () => void;
    const settled = new Promise<void>((resolve) => { resolveSettled = resolve; });
    const child: ActiveChildActivity = {
      childActivityId,
      parentOperationId,
      capabilityId: "protected-operation.runChildActivity",
      controller,
      settled,
      cancellationCauses,
      settlementState: "REGISTERED"
    };
    // Publish the child record before installing listeners or scheduling user code.
    this.activeChildActivities.set(childActivityId, child);
    const parentAbort = () => {
      this.recordCancellation(cancellationCauses, this.cancellationReason(parentSignal, "PARENT_CANCELLED"));
      if (!controller.signal.aborted) {
        controller.abort(parentSignal.reason ?? Object.freeze({ code: "PARENT_CANCELLED" }));
      }
    };
    parentSignal.addEventListener("abort", parentAbort, { once: true });
    if (parentSignal.aborted) parentAbort();

    const result = Promise.resolve().then(() => {
      if (this.closing || controller.signal.aborted) {
        throw new Error("Child activity was cancelled before it started.");
      }
      child.settlementState = "RUNNING";
      return activity(controller.signal);
    });
    const finish = (): void => {
      child.settlementState = "SETTLED";
      parentSignal.removeEventListener("abort", parentAbort);
      this.activeChildActivities.delete(childActivityId);
      resolveSettled();
    };
    void result.then(finish, finish);
    return result;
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
    if (this.closing || !this.isCoreReady()) return this.denied("Core Engine is not running; protected operation denied.");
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
    const cancellationCauses: PolicyCancellationCause[] = [];
    let activeInvocation: ActiveInvocation | undefined;
    let resolveActiveSettled: (() => void) | undefined;
    let callerAbortListener: (() => void) | undefined;
    let parentAbortListener: (() => void) | undefined;
    if (callerSignal) {
      callerAbortListener = () => {
        if (this.recordCancellation(cancellationCauses, "CALLER_CANCELLED") && activeInvocation && !activeInvocation.handlerSettled) {
          this.publishLifecycleEvent("protected-operation.cancellation", {
            operationId: activeInvocation.operationId, code: "CALLER_CANCELLED"
          });
          void this.appendAuditEvent(activeInvocation, "protected-operation.cancellation", "cancellation").catch(() => undefined);
        }
        if (!operationController.signal.aborted) {
          operationController.abort(Object.freeze({ code: "CALLER_CANCELLED" }));
        }
      };
      callerSignal.addEventListener("abort", callerAbortListener, { once: true });
      if (callerSignal.aborted) callerAbortListener();
    }
    if (parentSignal) {
      parentAbortListener = () => {
        if (this.recordCancellation(cancellationCauses, "PARENT_CANCELLED") && activeInvocation && !activeInvocation.handlerSettled) {
          this.publishLifecycleEvent("protected-operation.cancellation", {
            operationId: activeInvocation.operationId, code: "PARENT_CANCELLED"
          });
          void this.appendAuditEvent(activeInvocation, "protected-operation.cancellation", "cancellation").catch(() => undefined);
        }
        if (!operationController.signal.aborted) {
          operationController.abort(Object.freeze({ code: "PARENT_CANCELLED" }));
        }
      };
      parentSignal.addEventListener("abort", parentAbortListener, { once: true });
      if (parentSignal.aborted) parentAbortListener();
    }

    try {
      if (this.closing || !this.isCoreReady()) return this.denied("Core Engine is stopping or not running; protected operation denied.");
      if (operationController.signal.aborted) return this.denied("Protected operation was cancelled before authorization.");

      let decision: unknown;
      try {
        decision = await this.policy.evaluate(policyRequestCandidate, {
          signal: operationController.signal,
          ...(options?.deadlineAt === undefined ? {} : { deadlineAt: options.deadlineAt }),
          ...(options?.deadlineAtMonotonic === undefined ? {} : {
            deadlineAtMonotonic: options.deadlineAtMonotonic
          })
        });
      } catch {
        return this.denied("Policy evaluation failed; protected operation denied.");
      }

      // Recheck lifecycle and cancellation immediately before handler admission;
      // there is no await between these checks and invoking the handler.
      if (this.closing || !this.isCoreReady()) return this.denied("Core Engine is stopping; protected operation denied.");
      if (operationController.signal.aborted) return this.denied("Protected operation was cancelled during authorization.");
      if (!isValidPolicyDecision(decision)) return this.denied("Policy returned an invalid decision; protected operation denied.");
      if (decision.effect !== "allow") return this.denied(decision.reason);
      if (!this.isCoreReady()) return this.denied("Core Engine is stopping; protected operation denied.");

      if (this.closing || !this.isCoreReady()) return this.denied("Core Engine is stopping; protected operation denied.");

      const operationId = randomUUID();
      let resolveSettled!: () => void;
      const settled = new Promise<void>((resolve) => { resolveSettled = resolve; });
      resolveActiveSettled = resolveSettled;
      const invocation: ActiveInvocation = {
        operationId,
        operationDefinitionId: registration.id,
        controller: operationController,
        settled,
        cancellationCauses,
        auditFailures: [],
        auditTail: Promise.resolve(),
        handlerSettled: false
      };
      activeInvocation = invocation;
      this.activeInvocations.set(operationId, invocation);

      try {
        await this.appendAuditEvent(invocation, "protected-operation.intent", "intent");
      } catch {
        await invocation.auditTail.catch(() => undefined);
        return this.unresolvedAuditResult<TOutput>(invocation)!;
      }
      this.publishLifecycleEvent("protected-operation.intent", {
        operationId, operationDefinitionId: registration.id, lifecycleState: "ADMITTED"
      });

      if (operationController.signal.aborted || this.closing || !this.isCoreReady()) {
        await invocation.auditTail.catch(() => undefined);
        return this.unresolvedAuditResult<TOutput>(invocation) ??
          this.denied("Protected operation was cancelled before handler admission.");
      }

      let handlerOutcome: "succeeded" | "failed";
      let handlerResult: ProtectedOperationResult<TOutput>;
      try {
        // Handler admission follows the confirmed durable intent receipt.
        const value = await Promise.resolve(registration.handler(input, Object.freeze({
          operationId,
          operationDefinitionId: registration.id,
          signal: operationController.signal,
          getCancellationProvenance: () => Object.freeze(invocation.cancellationCauses.map((cause) => Object.freeze({ ...cause }))),
          runChildActivity: <T>(activity: (signal: AbortSignal) => T | Promise<T>) =>
            this.runChildActivity(operationId, operationController.signal, activity)
        })));
        handlerOutcome = "succeeded";
        handlerResult = { status: "executed", value };
      } catch {
        handlerOutcome = "failed";
        handlerResult = { status: "failed", reason: "Protected operation handler failed." };
      }
      invocation.handlerSettled = true;

      try {
        await this.appendAuditEvent(invocation, "protected-operation.outcome", "outcome");
      } catch {
        // The handler may already have performed a side effect. Never replay it.
      }
      await invocation.auditTail.catch(() => undefined);
      const unresolved = this.unresolvedAuditResult<TOutput>(invocation, handlerOutcome);
      if (unresolved) return unresolved;

      this.publishLifecycleEvent("protected-operation.outcome", {
        operationId,
        operationDefinitionId: registration.id,
        lifecycleState: handlerOutcome === "succeeded" ? "SETTLED_SUCCEEDED" : "SETTLED_FAILED"
      });
      return handlerResult;
    } catch {
      return { status: "failed", reason: "Protected operation execution failed." };
    } finally {
      if (activeInvocation) {
        await activeInvocation.auditTail.catch(() => undefined);
        this.activeInvocations.delete(activeInvocation.operationId);
        resolveActiveSettled?.();
      }
      if (callerSignal && callerAbortListener) callerSignal.removeEventListener("abort", callerAbortListener);
      if (parentSignal && parentAbortListener) parentSignal.removeEventListener("abort", parentAbortListener);
    }
  }

  private denied<T>(reason: string): ProtectedOperationResult<T> {
    return { status: "denied", reason };
  }
}
