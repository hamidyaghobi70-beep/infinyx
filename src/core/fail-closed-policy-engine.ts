import { types } from "node:util";
import { snapshotBoundedPolicyData } from "./policy-input-snapshot.js";
import type {
  PolicyCancellationCause,
  PolicyDecision,
  PolicyEngine,
  PolicyEvaluationOptions,
  PolicyRequest,
  PolicyStopReason
} from "./contracts.js";

const DEFAULT_POLICY_TIMEOUT_MS = 5_000;
const MAX_TIMER_DELAY_MS = 2_147_483_647;
const MAX_ACTIVE_POLICY_EVALUATIONS = 256;

function deny(reason: string): PolicyDecision {
  return Object.freeze({ effect: "deny", reason });
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  // Reject Proxies before Array.isArray() or prototype reflection can invoke traps.
  if (typeof value !== "object" || value === null || types.isProxy(value) || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function snapshotPolicyRequest(request: PolicyRequest): PolicyRequest | undefined {
  const snapshot = snapshotBoundedPolicyData(request);
  return snapshot.ok ? snapshot.value as PolicyRequest : undefined;
}

function isValidPolicyRequestSnapshot(value: unknown): value is PolicyRequest {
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

/** Public validation also snapshots first, so accessors and Proxies are never read. */
export function isValidPolicyRequest(value: unknown): value is PolicyRequest {
  const snapshot = snapshotBoundedPolicyData(value);
  return snapshot.ok && isValidPolicyRequestSnapshot(snapshot.value);
}

/**
 * Read a policy result through own property descriptors. Never dereference
 * untrusted properties: accessor getters must not execute at the trust boundary.
 *
 * The bounded snapshot rejects Proxy inputs before reflection. The descriptor
 * checks below therefore inspect only detached, non-Proxy data.
 */
export function snapshotPolicyDecision(value: unknown): PolicyDecision | undefined {
  try {
    // Reuse the bounded data snapshot so oversized strings, accessors, Proxies,
    // cycles, and unsupported object shapes are rejected before validation.
    const snapshot = snapshotBoundedPolicyData(value);
    if (!snapshot.ok) return undefined;
    const candidate: unknown = snapshot.value;
    if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
      return undefined;
    }
    const prototype = Object.getPrototypeOf(candidate);
    if (prototype !== Object.prototype && prototype !== null) return undefined;

    const descriptors = Object.getOwnPropertyDescriptors(candidate);
    const keys = Reflect.ownKeys(descriptors);
    if (keys.length !== 2 || !keys.includes("effect") || !keys.includes("reason")) {
      return undefined;
    }

    const effectDescriptor = descriptors.effect;
    const reasonDescriptor = descriptors.reason;
    if (!effectDescriptor || !effectDescriptor.enumerable || !("value" in effectDescriptor) ||
        !reasonDescriptor || !reasonDescriptor.enumerable || !("value" in reasonDescriptor)) {
      return undefined;
    }

    const effect: unknown = effectDescriptor.value;
    const reason: unknown = reasonDescriptor.value;
    if ((effect !== "allow" && effect !== "deny") || !isNonEmptyString(reason)) {
      return undefined;
    }

    return Object.freeze({ effect, reason });
  } catch {
    return undefined;
  }
}

export function isValidPolicyDecision(value: unknown): value is PolicyDecision {
  return snapshotPolicyDecision(value) !== undefined;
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

function snapshotEvaluationOptions(value: unknown): PolicyEvaluationOptions | undefined {
  if (value === undefined) return Object.freeze({});
  if (typeof value !== "object" || value === null || types.isProxy(value) || Array.isArray(value)) {
    return undefined;
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return undefined;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const allowed = new Set(["signal", "parentSignal", "deadlineAt"]);
  const snapshot: {
    signal?: AbortSignal;
    parentSignal?: AbortSignal;
    deadlineAt?: number;
  } = {};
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
        if (key === "signal") snapshot.signal = field as AbortSignal;
        else snapshot.parentSignal = field as AbortSignal;
      }
    } else {
      if (field !== undefined && (typeof field !== "number" || !Number.isFinite(field))) return undefined;
      if (field !== undefined) snapshot.deadlineAt = field as number;
    }
  }
  return Object.freeze(snapshot);
}

function capturePolicyMethod(
  target: unknown,
  name: "evaluate" | "shutdown",
  optional = false
): ((...args: unknown[]) => unknown) | undefined {
  if ((typeof target !== "object" && typeof target !== "function") ||
      target === null || types.isProxy(target)) {
    throw new TypeError("Policy delegate must be a non-Proxy object.");
  }
  let current: object | null = target as object;
  const visited = new Set<object>();
  while (current !== null) {
    if (visited.has(current) || visited.size >= 64 || types.isProxy(current)) {
      throw new TypeError("Policy delegate prototype chain is invalid.");
    }
    visited.add(current);
    const descriptor = Object.getOwnPropertyDescriptor(current, name);
    if (descriptor) {
      if (!Object.prototype.hasOwnProperty.call(descriptor, "value")) {
        throw new TypeError("Policy delegate methods must be data properties.");
      }
      if (descriptor.value === undefined && optional) return undefined;
      if (typeof descriptor.value !== "function" || types.isProxy(descriptor.value)) {
        throw new TypeError("Policy delegate methods must be non-Proxy functions.");
      }
      const method = descriptor.value as (...args: unknown[]) => unknown;
      return (...args: unknown[]) => Reflect.apply(method, target, args);
    }
    current = Object.getPrototypeOf(current) as object | null;
  }
  if (optional) return undefined;
  throw new TypeError("Policy delegate is missing its evaluate method.");
}

function readAbortSignalAborted(signal: AbortSignal): boolean {
  const getter = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")?.get;
  if (!getter) return true;
  return Reflect.apply(getter, signal, []) as boolean;
}

function readAbortSignalReason(signal: AbortSignal): unknown {
  const getter = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "reason")?.get;
  return getter ? Reflect.apply(getter, signal, []) : undefined;
}

function addAbortListener(signal: AbortSignal, listener: () => void): void {
  Reflect.apply(EventTarget.prototype.addEventListener, signal, ["abort", listener, { once: true }]);
}

function removeAbortListener(signal: AbortSignal, listener: () => void): void {
  Reflect.apply(EventTarget.prototype.removeEventListener, signal, ["abort", listener]);
}

function reasonFromSignal(signal: AbortSignal, fallback: PolicyStopReason): PolicyStopReason {
  const reason: unknown = readAbortSignalReason(signal);
  // AbortController.abort(reason) accepts arbitrary caller-owned values. Never
  // use `in` or property access here: a Proxy trap/getter must not interrupt
  // cancellation and leave the policy evaluation waiting for its timeout.
  if (typeof reason !== "object" || reason === null || types.isProxy(reason)) {
    return fallback;
  }
  const descriptor = Object.getOwnPropertyDescriptor(reason, "code");
  if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, "value")) {
    return fallback;
  }
  const code: unknown = descriptor.value;
  if (code === "CALLER_CANCELLED" || code === "POLICY_TIMEOUT" ||
      code === "RUNTIME_SHUTDOWN" || code === "PARENT_CANCELLED") return code;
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
  /** Tracks delegate settlement independently from the caller-facing fail-closed result. */
  private readonly activeEvaluations = new Set<Promise<unknown>>();
  private delegateShutdownPromise: Promise<void> | undefined;
  private readonly delegateEvaluate: (request: PolicyRequest, options?: PolicyEvaluationOptions) => Promise<PolicyDecision>;
  private readonly delegateShutdown: (() => unknown) | undefined;

  constructor(
    delegate: PolicyEngine,
    private readonly timeoutMs = DEFAULT_POLICY_TIMEOUT_MS
  ) {
    const evaluate = capturePolicyMethod(delegate, "evaluate")!;
    const shutdown = capturePolicyMethod(delegate, "shutdown", true);
    this.delegateEvaluate = (request, options) =>
      Reflect.apply(evaluate, delegate, [request, options]) as Promise<PolicyDecision>;
    this.delegateShutdown = shutdown
      ? () => Reflect.apply(shutdown, delegate, [])
      : undefined;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMER_DELAY_MS) {
      throw new RangeError(`Policy evaluation timeout must be a positive safe integer no greater than ${MAX_TIMER_DELAY_MS}.`);
    }
  }

  async evaluate(
    request: PolicyRequest,
    options?: PolicyEvaluationOptions
  ): Promise<PolicyDecision> {
    if (this.shuttingDown) return deny("Policy runtime is shutting down; access denied.");
    if (this.activeEvaluations.size >= MAX_ACTIVE_POLICY_EVALUATIONS) {
      return deny("Policy evaluation capacity has been reached; access denied.");
    }
    const safeOptions = snapshotEvaluationOptions(options);
    if (!safeOptions) return deny("Policy evaluation options are invalid; access denied.");
    const input = snapshotPolicyRequest(request);
    if (!input) return deny("Policy request cannot be safely snapshotted; access denied.");
    if (!isValidPolicyRequestSnapshot(input)) return deny("Policy request is invalid; access denied.");

    if (safeOptions.signal !== undefined && readAbortSignalAborted(safeOptions.signal)) {
      return deny(cancellationMessage(reasonFromSignal(safeOptions.signal, "CALLER_CANCELLED")));
    }
    if (safeOptions.parentSignal !== undefined && readAbortSignalAborted(safeOptions.parentSignal)) {
      return deny(cancellationMessage("PARENT_CANCELLED"));
    }

    const remainingDeadlineMs = safeOptions.deadlineAt === undefined
      ? this.timeoutMs
      : safeOptions.deadlineAt - performance.now();
    if (remainingDeadlineMs <= 0) return deny(cancellationMessage("POLICY_TIMEOUT"));

    const effectiveTimeoutMs = Math.min(this.timeoutMs, remainingDeadlineMs);
    const controller = new AbortController();
    let stopReason: PolicyStopReason | undefined;
    let candidateFrozen = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let callerAbort: (() => void) | undefined;
    let parentAbort: (() => void) | undefined;

    let resolveAbort!: (decision: PolicyDecision) => void;
    const aborted = new Promise<PolicyDecision>((resolve) => {
      resolveAbort = resolve;
    });

    const stop = (reason: PolicyStopReason): void => {
      if (readAbortSignalAborted(controller.signal) || candidateFrozen) return;
      candidateFrozen = true;
      stopReason = reason;
      const cause: PolicyCancellationCause = {
        code: reason,
        message: cancellationMessage(reason)
      };
      controller.abort(cause);
      resolveAbort(deny(cause.message));
    };

    this.activeStops.add(stop);

    if (safeOptions.signal) {
      callerAbort = () => stop(reasonFromSignal(safeOptions.signal!, "CALLER_CANCELLED"));
      addAbortListener(safeOptions.signal, callerAbort);
    }
    if (safeOptions.parentSignal) {
      parentAbort = () => stop("PARENT_CANCELLED");
      addAbortListener(safeOptions.parentSignal, parentAbort);
    }

    timeout = setTimeout(() => stop("POLICY_TIMEOUT"), effectiveTimeoutMs);

    try {
      if (safeOptions.signal !== undefined && readAbortSignalAborted(safeOptions.signal)) stop(reasonFromSignal(safeOptions.signal, "CALLER_CANCELLED"));
      if (safeOptions.parentSignal !== undefined && readAbortSignalAborted(safeOptions.parentSignal)) stop("PARENT_CANCELLED");

      const delegateOptions: PolicyEvaluationOptions = {
        signal: controller.signal,
        ...(safeOptions.deadlineAt === undefined ? {} : { deadlineAt: safeOptions.deadlineAt })
      };
      const evaluation = Promise.resolve()
        .then(() => {
          if (readAbortSignalAborted(controller.signal)) return undefined;
          return this.delegateEvaluate(input, delegateOptions);
        })
        .then((result) => {
          if (candidateFrozen) return undefined;
          const decision = snapshotPolicyDecision(result) ??
            deny("Policy evaluator returned an invalid decision; access denied.");
          candidateFrozen = true;
          return decision;
        });
      this.activeEvaluations.add(evaluation);
      void evaluation.then(
        () => this.activeEvaluations.delete(evaluation),
        () => this.activeEvaluations.delete(evaluation)
      );
      const result = await Promise.race([evaluation, aborted]);
      if (stopReason !== undefined) return deny(cancellationMessage(stopReason));
      return result ?? deny("Policy evaluator returned an invalid decision; access denied.");
    } catch {
      return stopReason !== undefined
        ? deny(cancellationMessage(stopReason))
        : deny("Policy evaluation failed; access denied.");
    } finally {
      this.activeStops.delete(stop);
      if (timeout !== undefined) clearTimeout(timeout);
      if (callerAbort && safeOptions.signal) {
        removeAbortListener(safeOptions.signal, callerAbort);
      }
      if (parentAbort && safeOptions.parentSignal) {
        removeAbortListener(safeOptions.parentSignal, parentAbort);
      }
    }
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    for (const stop of [...this.activeStops]) stop("RUNTIME_SHUTDOWN");
    // Cancellation is requested first, but delegate-owned resources must remain
    // available until every evaluator has actually settled.
    await Promise.allSettled([...this.activeEvaluations]);
    if (!this.delegateShutdownPromise) {
      const attempt = Promise.resolve().then(async () => { if (this.delegateShutdown) await this.delegateShutdown(); });
      this.delegateShutdownPromise = attempt;
      // A rejected hook may be retried; an in-flight or successful hook is never duplicated.
      void attempt.catch(() => {
        if (this.delegateShutdownPromise === attempt) this.delegateShutdownPromise = undefined;
      });
    }
    await this.delegateShutdownPromise;
  }
}
