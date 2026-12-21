import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type {
  PolicyCancellationCause,
  PolicyDecision,
  PolicyEngine,
  PolicyEvaluationOptions,
  PolicyRequest,
  PolicyStopReason,
  PolicyShutdownOptions
} from "./contracts.js";

interface ActivePolicyChildActivity {
  readonly childActivityId: string;
  readonly parentEvaluationId: string;
  readonly capabilityId: "policy.runChildActivity";
  readonly controller: AbortController;
  readonly settled: Promise<void>;
  readonly cancellationCauses: PolicyCancellationCause[];
  settlementState: "REGISTERED" | "RUNNING" | "SETTLED";
}

export class PolicyDelegateShutdownError extends Error {
  readonly code = "POLICY_DELEGATE_SHUTDOWN_FAILED";

  constructor(cause: unknown) {
    super("Policy delegate shutdown failed.", { cause });
    this.name = "PolicyDelegateShutdownError";
  }
}

const DEFAULT_POLICY_TIMEOUT_MS = 5_000;
const MAX_TIMER_DELAY_MS = 2_147_483_647;

function deny(reason: string): PolicyDecision {
  return Object.freeze({ effect: "deny", reason });
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isSafeData(value: unknown, ancestors = new Set<object>()): boolean {
  if (value === null || typeof value === "string" || typeof value === "boolean" ||
      typeof value === "undefined") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || ancestors.has(value)) return false;
  if (!Array.isArray(value) && !isPlainRecord(value)) return false;
  ancestors.add(value);
  const descriptors = Object.getOwnPropertyDescriptors(value);
  for (const key of Reflect.ownKeys(descriptors)) {
    if (typeof key === "symbol" || (Array.isArray(value) && key === "length")) continue;
    const descriptor = descriptors[key as keyof typeof descriptors];
    if (!descriptor || !("value" in descriptor) ||
        !isSafeData(descriptor.value, ancestors)) {
      ancestors.delete(value);
      return false;
    }
  }
  ancestors.delete(value);
  return true;
}

function freezeDeep<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
}

export function snapshotPolicyRequest(request: PolicyRequest): PolicyRequest | undefined {
  try {
    if (!isSafeData(request)) return undefined;
    return freezeDeep(structuredClone(request));
  } catch {
    return undefined;
  }
}

export function isValidPolicyRequest(value: unknown): value is PolicyRequest {
  if (!isPlainRecord(value)) return false;
  if (!isNonEmptyString(value.actorId) || !isNonEmptyString(value.action) ||
      !isNonEmptyString(value.resource)) return false;
  if (value.context === undefined) return true;
  if (!isPlainRecord(value.context)) return false;
  const attributes = value.context.attributes;
  return attributes === undefined ||
    (isPlainRecord(attributes) &&
      Object.keys(attributes).every((key) => key.trim().length > 0));
}

export function isValidPolicyDecision(value: unknown): value is PolicyDecision {
  return isPlainRecord(value) &&
    (value.effect === "allow" || value.effect === "deny") &&
    isNonEmptyString(value.reason);
}

export function snapshotPolicyDecision(value: unknown): PolicyDecision | undefined {
  try {
    if (!isValidPolicyDecision(value)) return undefined;
    return Object.freeze({ effect: value.effect, reason: value.reason });
  } catch {
    return undefined;
  }
}

function cancellationMessage(reason: PolicyStopReason): string {
  switch (reason) {
    case "CALLER_CANCELLED":
      return "Policy evaluation cancelled by caller; access denied.";
    case "PARENT_CANCELLED":
      return "Parent operation cancelled policy evaluation; access denied.";
    case "RUNTIME_SHUTDOWN":
      return "Runtime shutdown cancelled policy evaluation; access denied.";
    case "POLICY_TIMEOUT":
      return "Policy evaluation timed out; access denied.";
  }
}

function reasonFromSignal(signal: AbortSignal, fallback: PolicyStopReason): PolicyStopReason {
  const reason: unknown = signal.reason;
  if (typeof reason === "object" && reason !== null && "code" in reason) {
    const code = reason.code;
    if (code === "CALLER_CANCELLED" || code === "POLICY_TIMEOUT" ||
        code === "RUNTIME_SHUTDOWN" || code === "PARENT_CANCELLED") return code;
  }
  return fallback;
}

/**
 * This wrapper is cooperative only. A delegate that ignores AbortSignal may
 * continue executing after this method returns. Use a process boundary when
 * hard execution termination is required.
 */
export class FailClosedPolicyEngine implements PolicyEngine {
  private shuttingDown = false;
  private readonly activeStops = new Set<(reason: PolicyStopReason) => void>();
  private readonly activeDelegates = new Set<Promise<unknown>>();
  private readonly activeEvaluationIds = new Set<string>();
  private readonly activeChildActivities = new Map<string, ActivePolicyChildActivity>();
  private shutdownPromise: Promise<void> | undefined;
  private shutdownSettled = false;

  get shutdownPending(): boolean { return this.shutdownPromise !== undefined && !this.shutdownSettled; }
  get pendingDelegateCount(): number { return this.activeDelegates.size; }
  get pendingChildActivityCount(): number { return this.activeChildActivities.size; }

  private runChildActivity<T>(
    evaluationId: string,
    signal: AbortSignal,
    activity: (signal: AbortSignal) => T | Promise<T>
  ): Promise<T> {
    if (this.shuttingDown || signal.aborted || !this.activeEvaluationIds.has(evaluationId)) {
      return Promise.reject(new Error("Policy child activity admission is closed."));
    }
    if (typeof activity !== "function") {
      return Promise.reject(new TypeError("Policy child activity must be a function."));
    }
    const childActivityId = randomUUID();
    const childController = new AbortController();
    const cancellationCauses: PolicyCancellationCause[] = [];
    let resolveSettled!: () => void;
    const settled = new Promise<void>((resolve) => { resolveSettled = resolve; });
    const child: ActivePolicyChildActivity = {
      childActivityId,
      parentEvaluationId: evaluationId,
      capabilityId: "policy.runChildActivity",
      controller: childController,
      settled,
      cancellationCauses,
      settlementState: "REGISTERED"
    };
    this.activeChildActivities.set(childActivityId, child);
    const abortChild = (): void => {
      const code = reasonFromSignal(signal, "PARENT_CANCELLED");
      if (!cancellationCauses.some((cause) => cause.code === code)) {
        cancellationCauses.push(Object.freeze({ code, message: cancellationMessage(code) }));
      }
      if (!childController.signal.aborted) childController.abort(signal.reason);
    };
    signal.addEventListener("abort", abortChild, { once: true });
    if (signal.aborted) abortChild();

    const result = Promise.resolve().then(() => {
      if (this.shuttingDown || childController.signal.aborted) {
        throw new Error("Policy child activity was cancelled before it started.");
      }
      child.settlementState = "RUNNING";
      return activity(childController.signal);
    });
    const finish = (): void => {
      child.settlementState = "SETTLED";
      signal.removeEventListener("abort", abortChild);
      this.activeChildActivities.delete(childActivityId);
      resolveSettled();
    };
    void result.then(finish, finish);
    return result;
  }

  constructor(
    private readonly delegate: PolicyEngine,
    private readonly timeoutMs = DEFAULT_POLICY_TIMEOUT_MS
  ) {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMER_DELAY_MS) {
      throw new RangeError(`Policy evaluation timeout must be a positive safe integer no greater than ${MAX_TIMER_DELAY_MS}.`);
    }
  }

  async evaluate(
    request: PolicyRequest,
    options?: PolicyEvaluationOptions
  ): Promise<PolicyDecision> {
    if (this.shuttingDown) return deny("Policy runtime is shutting down; access denied.");
    const input = snapshotPolicyRequest(request);
    if (!input) return deny("Policy request cannot be safely snapshotted; access denied.");
    if (!isValidPolicyRequest(input)) return deny("Policy request is invalid; access denied.");

    if (options?.signal?.aborted) {
      return deny(cancellationMessage(reasonFromSignal(options.signal, "CALLER_CANCELLED")));
    }
    if (options?.parentSignal?.aborted) {
      return deny(cancellationMessage("PARENT_CANCELLED"));
    }

    // Both public deadline fields are monotonic compatibility forms. Never mix
    // wall-clock time with performance.now(); the earliest supplied absolute
    // deadline is the single effective budget.
    const deadlineCandidates = [
      options?.deadlineAt,
      options?.deadlineAtMonotonic
    ].filter((value): value is number => value !== undefined);
    const deadlineAtMonotonic = deadlineCandidates.length > 0
      ? Math.min(...deadlineCandidates)
      : undefined;
    const remainingDeadlineMs = deadlineAtMonotonic === undefined
      ? this.timeoutMs
      : deadlineAtMonotonic - performance.now();
    if (remainingDeadlineMs <= 0) return deny(cancellationMessage("POLICY_TIMEOUT"));

    const effectiveTimeoutMs = Math.min(this.timeoutMs, remainingDeadlineMs);
    const controller = new AbortController();
    let stopReason: PolicyStopReason | undefined;
    const cancellationCauses: PolicyCancellationCause[] = [];
    let candidateFrozen = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let callerAbort: (() => void) | undefined;
    let parentAbort: (() => void) | undefined;

    let resolveAbort!: (decision: PolicyDecision) => void;
    const aborted = new Promise<PolicyDecision>((resolve) => {
      resolveAbort = resolve;
    });

    const stop = (reason: PolicyStopReason): void => {
      if (!cancellationCauses.some((cause) => cause.code === reason)) {
        cancellationCauses.push(Object.freeze({ code: reason, message: cancellationMessage(reason) }));
      }
      if (controller.signal.aborted || candidateFrozen) return;
      candidateFrozen = true;
      stopReason = reason;
      const cause: PolicyCancellationCause = Object.freeze({
        code: reason,
        message: cancellationMessage(reason)
      });
      controller.abort(cause);
      resolveAbort(deny(cause.message));
    };

    this.activeStops.add(stop);
    const evaluationId = randomUUID();
    this.activeEvaluationIds.add(evaluationId);

    if (options?.signal) {
      callerAbort = () => stop(reasonFromSignal(options.signal!, "CALLER_CANCELLED"));
      options.signal.addEventListener("abort", callerAbort, { once: true });
    }
    if (options?.parentSignal) {
      parentAbort = () => stop("PARENT_CANCELLED");
      options.parentSignal.addEventListener("abort", parentAbort, { once: true });
    }

    timeout = setTimeout(() => stop("POLICY_TIMEOUT"), effectiveTimeoutMs);

    try {
      if (options?.signal?.aborted) stop(reasonFromSignal(options.signal, "CALLER_CANCELLED"));
      if (options?.parentSignal?.aborted) stop("PARENT_CANCELLED");

      const delegateOptions: PolicyEvaluationOptions = {
        signal: controller.signal,
        ...(deadlineAtMonotonic === undefined ? {} : {
          deadlineAt: deadlineAtMonotonic,
          deadlineAtMonotonic
        }),
        runChildActivity: <T>(activity: (signal: AbortSignal) => T | Promise<T>) =>
          this.runChildActivity(evaluationId, controller.signal, activity),
        getCancellationProvenance: () => Object.freeze(cancellationCauses.map((cause) => Object.freeze({ ...cause })))
      };
      const evaluation = Promise.resolve()
        .then(() => {
          if (controller.signal.aborted) return undefined;
          return this.delegate.evaluate(input, delegateOptions);
        })
        .then((result) => {
          if (candidateFrozen) return undefined;
          const decision = snapshotPolicyDecision(result) ??
            deny("Policy evaluator returned an invalid decision; access denied.");
          candidateFrozen = true;
          return decision;
        });
      // The wrapper may return Deny on abort, but this promise tracks the
      // underlying delegate until it actually settles.
      const trackedEvaluation = evaluation.then(() => undefined, () => undefined);
      this.activeDelegates.add(trackedEvaluation);
      void trackedEvaluation.finally(() => {
        this.activeDelegates.delete(trackedEvaluation);
        this.activeEvaluationIds.delete(evaluationId);
        this.activeStops.delete(stop);
        if (callerAbort && options?.signal) options.signal.removeEventListener("abort", callerAbort);
        if (parentAbort && options?.parentSignal) options.parentSignal.removeEventListener("abort", parentAbort);
      });
      const result = await Promise.race([evaluation, aborted]);
      if (stopReason !== undefined) return deny(cancellationMessage(stopReason));
      return result ?? deny("Policy evaluator returned an invalid decision; access denied.");
    } catch {
      return stopReason !== undefined
        ? deny(cancellationMessage(stopReason))
        : deny("Policy evaluation failed; access denied.");
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
      // Keep cancellation listeners until the underlying delegate settles. The
      // wrapper may already have returned Deny while delegate work remains active.
    }
  }

  shutdown(options?: PolicyShutdownOptions): Promise<void> {
    if (this.shutdownPromise) return this.shutdownPromise;
    this.shuttingDown = true;
    for (const stop of [...this.activeStops]) stop("RUNTIME_SHUTDOWN");
    // Evaluator wrappers may already have returned while registered child work
    // remains pending. Keep cancellation reachable until each child settles.
    for (const child of this.activeChildActivities.values()) {
      if (!child.cancellationCauses.some((cause) => cause.code === "RUNTIME_SHUTDOWN")) {
        child.cancellationCauses.push(Object.freeze({
          code: "RUNTIME_SHUTDOWN",
          message: cancellationMessage("RUNTIME_SHUTDOWN")
        }));
      }
      if (!child.controller.signal.aborted) {
        child.controller.abort(Object.freeze({
          code: "RUNTIME_SHUTDOWN",
          message: cancellationMessage("RUNTIME_SHUTDOWN")
        }));
      }
    }

    let delegateShutdown: Promise<void>;
    try {
      delegateShutdown = Promise.resolve(this.delegate.shutdown?.(options)).catch((error: unknown) => {
        throw new PolicyDelegateShutdownError(error);
      });
    } catch (error) {
      delegateShutdown = Promise.reject(new PolicyDelegateShutdownError(error));
    }
    const active = [...this.activeDelegates];
    this.shutdownPromise = Promise.all([
      delegateShutdown,
      Promise.all(active),
      Promise.all([...this.activeChildActivities.values()].map((item) => item.settled))
    ]).then(() => {
      this.shutdownSettled = true;
    });
    void this.shutdownPromise.catch(() => { this.shutdownSettled = true; });
    return this.shutdownPromise;
  }
}
