import { existsSync } from "node:fs";
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { types } from "node:util";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CoreError } from "./core-error.js";
import type {
  PolicyCleanupStatus,
  PolicyDecision,
  PolicyEngine,
  PolicyExecutionLifecycleState,
  PolicyEvaluationOptions,
  PolicyExecutionRecord,
  PolicyRequest,
  PolicyRuntimeStatus,
  PolicyStopReason,
  PolicyTerminalOutcome
} from "./contracts.js";
import {
  isValidPolicyRequest,
  snapshotPolicyDecision,
  snapshotPolicyRequest
} from "./fail-closed-policy-engine.js";

const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_TERMINATION_GRACE_MS = 100;
const DEFAULT_KILL_WAIT_MS = 1_000;
const DEFAULT_MAX_CONCURRENT = 4;
const DEFAULT_MAX_OLD_SPACE_SIZE_MB = 128;
const MAX_TOTAL_OLD_SPACE_SIZE_MB = 4_096;
const MAX_TIMER_DELAY_MS = 2_147_483_647;

interface Candidate {
  readonly outcome: PolicyTerminalOutcome;
  readonly decision: PolicyDecision;
  readonly stopReason?: PolicyStopReason;
}

interface ActiveExecution {
  readonly completion: Promise<PolicyExecutionRecord>;
  cancel(reason: PolicyStopReason): void;
}

export interface PolicyExecutionEvent {
  readonly executionId: string;
  readonly state: PolicyExecutionLifecycleState;
}

export interface ProcessIsolatedPolicyEngineOptions {
  readonly moduleUrl: string;
  readonly timeoutMs?: number;
  readonly terminationGraceMs?: number;
  readonly killWaitMs?: number;
  readonly maxConcurrent?: number;
  readonly maxOldSpaceSizeMb?: number;
  readonly onStateChange?: (event: PolicyExecutionEvent) => void;
}

function deny(reason: string): PolicyDecision {
  return Object.freeze({ effect: "deny", reason });
}

function makeRecord(
  lifecycle: PolicyExecutionLifecycleState,
  outcome: PolicyTerminalOutcome,
  decision: PolicyDecision,
  runtimeStatus: PolicyRuntimeStatus,
  cleanupStatus: PolicyCleanupStatus,
  stopReason?: PolicyStopReason
): PolicyExecutionRecord {
  return Object.freeze({
    lifecycle,
    outcome,
    decision,
    runtimeStatus,
    cleanupStatus,
    candidateFrozen: true,
    ...(stopReason === undefined ? {} : { stopReason })
  });
}

function snapshotProcessOptions(value: unknown): ProcessIsolatedPolicyEngineOptions {
  if (typeof value !== "object" || value === null || types.isProxy(value) || Array.isArray(value)) {
    throw new TypeError("Process-isolated policy options must be a plain data record.");
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("Process-isolated policy options must be a plain data record.");
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const allowed = new Set([
    "moduleUrl", "timeoutMs", "terminationGraceMs", "killWaitMs",
    "maxConcurrent", "maxOldSpaceSizeMb", "onStateChange"
  ]);
  const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of Reflect.ownKeys(descriptors)) {
    if (typeof key !== "string" || !allowed.has(key)) {
      throw new TypeError("Process-isolated policy options contain unsupported properties.");
    }
    const descriptor = descriptors[key];
    if (!descriptor || !descriptor.enumerable ||
        !Object.prototype.hasOwnProperty.call(descriptor, "value")) {
      throw new TypeError("Process-isolated policy options require own enumerable data properties.");
    }
    result[key] = descriptor.value;
  }
  if (typeof result.moduleUrl !== "string" || result.moduleUrl.length > 4_096) {
    throw new TypeError("A valid bounded policy evaluator module URL is required.");
  }
  if (result.onStateChange !== undefined &&
      (typeof result.onStateChange !== "function" || types.isProxy(result.onStateChange))) {
    throw new TypeError("onStateChange must be a non-Proxy function.");
  }
  return Object.freeze(result) as unknown as ProcessIsolatedPolicyEngineOptions;
}

function normalizeModuleUrl(value: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError("A policy evaluator module URL is required.");
  }
  if (isAbsolute(value)) return pathToFileURL(value).href;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new TypeError("Policy evaluator module must be an absolute path or file URL.");
  }
  if (parsed.protocol !== "file:") {
    throw new TypeError("Policy evaluator module must use a file URL.");
  }
  return parsed.href;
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
  const snapshot: { signal?: AbortSignal; parentSignal?: AbortSignal; deadlineAt?: number } = {};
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

function signalAborted(signal: AbortSignal): boolean {
  const getter = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")?.get;
  return getter ? Reflect.apply(getter, signal, []) as boolean : true;
}

function signalReason(signal: AbortSignal): unknown {
  const getter = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "reason")?.get;
  return getter ? Reflect.apply(getter, signal, []) : undefined;
}

function addSignalListener(signal: AbortSignal, listener: () => void): void {
  Reflect.apply(EventTarget.prototype.addEventListener, signal, ["abort", listener, { once: true }]);
}

function removeSignalListener(signal: AbortSignal, listener: () => void): void {
  Reflect.apply(EventTarget.prototype.removeEventListener, signal, ["abort", listener]);
}

function reasonFromSignal(signal: AbortSignal, fallback: PolicyStopReason): PolicyStopReason {
  const reason: unknown = signalReason(signal);
  if (typeof reason !== "object" || reason === null || types.isProxy(reason)) return fallback;
  const descriptor = Object.getOwnPropertyDescriptor(reason, "code");
  if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, "value")) return fallback;
  const code: unknown = descriptor.value;
  if (code === "CALLER_CANCELLED" || code === "POLICY_TIMEOUT" ||
      code === "RUNTIME_SHUTDOWN" || code === "PARENT_CANCELLED") return code;
  return fallback;
}

function stopMessage(reason: PolicyStopReason): string {
  switch (reason) {
    case "CALLER_CANCELLED":
      return "Policy execution cancelled by caller.";
    case "PARENT_CANCELLED":
      return "Parent operation cancelled policy execution.";
    case "RUNTIME_SHUTDOWN":
      return "Runtime shutdown cancelled policy execution.";
    case "POLICY_TIMEOUT":
      return "Policy execution timed out.";
  }
}

function getChildRunnerPath(): { path: string; execArgv: string[] } {
  const directory = dirname(fileURLToPath(import.meta.url));
  const compiled = join(directory, "policy-evaluator-child.js");
  const source = join(directory, "policy-evaluator-child.ts");
  if (existsSync(compiled)) return { path: compiled, execArgv: [] };
  if (existsSync(source)) {
    return { path: source, execArgv: ["--experimental-strip-types"] };
  }
  throw new Error("Policy evaluator child-process runner was not found.");
}

export class ProcessIsolatedPolicyEngine implements PolicyEngine {
  private readonly moduleUrl: string;
  private readonly timeoutMs: number;
  private readonly terminationGraceMs: number;
  private readonly killWaitMs: number;
  private readonly maxConcurrent: number;
  private readonly maxOldSpaceSizeMb: number;
  private readonly onStateChange: ((event: PolicyExecutionEvent) => void) | undefined;
  private readonly active = new Map<string, ActiveExecution>();
  private shuttingDown = false;

  constructor(options: ProcessIsolatedPolicyEngineOptions) {
    const safeOptions = snapshotProcessOptions(options);
    this.moduleUrl = normalizeModuleUrl(safeOptions.moduleUrl);
    this.timeoutMs = safeOptions.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.terminationGraceMs = safeOptions.terminationGraceMs ?? DEFAULT_TERMINATION_GRACE_MS;
    this.killWaitMs = safeOptions.killWaitMs ?? DEFAULT_KILL_WAIT_MS;
    this.maxConcurrent = safeOptions.maxConcurrent ?? DEFAULT_MAX_CONCURRENT;
    this.maxOldSpaceSizeMb = safeOptions.maxOldSpaceSizeMb ?? DEFAULT_MAX_OLD_SPACE_SIZE_MB;
    this.onStateChange = safeOptions.onStateChange;

    if (!Number.isSafeInteger(this.timeoutMs) || this.timeoutMs <= 0 || this.timeoutMs > MAX_TIMER_DELAY_MS ||
        !Number.isSafeInteger(this.terminationGraceMs) || this.terminationGraceMs < 0 || this.terminationGraceMs > MAX_TIMER_DELAY_MS ||
        !Number.isSafeInteger(this.killWaitMs) || this.killWaitMs <= 0 || this.killWaitMs > MAX_TIMER_DELAY_MS ||
        !Number.isInteger(this.maxConcurrent) || this.maxConcurrent < 1 || this.maxConcurrent > 64 ||
        !Number.isInteger(this.maxOldSpaceSizeMb) || this.maxOldSpaceSizeMb < 16 || this.maxOldSpaceSizeMb > 4_096) {
      throw new RangeError("Policy runtime limits must be finite and positive, and within configured resource bounds.");
    }
    if (this.maxConcurrent * this.maxOldSpaceSizeMb > MAX_TOTAL_OLD_SPACE_SIZE_MB) {
      throw new RangeError("Aggregate policy child old-space budget exceeds the configured resource ceiling.");
    }
  }

  get activeExecutionCount(): number {
    return this.active.size;
  }

  async evaluate(
    request: PolicyRequest,
    options?: PolicyEvaluationOptions
  ): Promise<PolicyDecision> {
    const result = await this.evaluateDetailed(request, options);
    return result.decision;
  }

  async evaluateDetailed(
    request: PolicyRequest,
    options?: PolicyEvaluationOptions
  ): Promise<PolicyExecutionRecord> {
    const safeOptions = snapshotEvaluationOptions(options);
    if (!safeOptions) {
      return makeRecord("TERMINAL", "DENIED",
        deny("Policy evaluation options are invalid or unsafe; access denied."),
        "NOT_STARTED", "NOT_REQUIRED");
    }
    const input = snapshotPolicyRequest(request);
    if (!input || !isValidPolicyRequest(input)) {
      return makeRecord("TERMINAL", "DENIED",
        deny("Policy request is invalid or unsafe; access denied."),
        "NOT_STARTED", "NOT_REQUIRED");
    }
    if (this.shuttingDown) {
      return makeRecord("TERMINAL", "CANCELLED",
        deny("Runtime shutdown is in progress; access denied."),
        "NOT_STARTED", "NOT_REQUIRED", "RUNTIME_SHUTDOWN");
    }
    if (safeOptions.signal !== undefined && signalAborted(safeOptions.signal)) {
      const reason = reasonFromSignal(safeOptions.signal, "CALLER_CANCELLED");
      return makeRecord("TERMINAL", "CANCELLED", deny(stopMessage(reason)),
        "NOT_STARTED", "NOT_REQUIRED", reason);
    }
    if (safeOptions.parentSignal !== undefined && signalAborted(safeOptions.parentSignal)) {
      return makeRecord("TERMINAL", "CANCELLED", deny(stopMessage("PARENT_CANCELLED")),
        "NOT_STARTED", "NOT_REQUIRED", "PARENT_CANCELLED");
    }

    const deadlineRemaining = safeOptions.deadlineAt === undefined
      ? this.timeoutMs
      : safeOptions.deadlineAt - performance.now();
    if (deadlineRemaining <= 0) {
      return makeRecord("TERMINAL", "TIMED_OUT", deny(stopMessage("POLICY_TIMEOUT")),
        "NOT_STARTED", "NOT_REQUIRED", "POLICY_TIMEOUT");
    }
    if (this.active.size >= this.maxConcurrent) {
      return makeRecord("TERMINAL", "FAILED",
        deny("Policy runtime capacity is exhausted; access denied."),
        "NOT_STARTED", "NOT_REQUIRED");
    }

    const executionId = randomUUID();
    const timeoutMs = Math.min(this.timeoutMs, deadlineRemaining);
    const deadlineAt = safeOptions.deadlineAt === undefined
      ? performance.now() + timeoutMs
      : Math.min(safeOptions.deadlineAt, performance.now() + this.timeoutMs);
    const runner = getChildRunnerPath();
    const child = fork(runner.path, [this.moduleUrl], {
      cwd: process.cwd(),
      env: { NODE_ENV: "production" },
      execArgv: [...runner.execArgv, `--max-old-space-size=${this.maxOldSpaceSizeMb}`],
      silent: true,
      serialization: "advanced",
      windowsHide: true
    });

    // Evaluator diagnostics are discarded; they must never enter a public reason.
    child.stdout?.resume();
    child.stderr?.resume();

    let resolveCompletion!: (record: PolicyExecutionRecord) => void;
    const completion = new Promise<PolicyExecutionRecord>((resolve) => {
      resolveCompletion = resolve;
    });

    let candidate: Candidate | undefined;
    let candidateFrozen = false;
    let spawned = false;
    let closed = false;
    let resolved = false;
    let stopReason: PolicyStopReason | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let graceTimer: ReturnType<typeof setTimeout> | undefined;
    let killWaitTimer: ReturnType<typeof setTimeout> | undefined;
    let callerAbort: (() => void) | undefined;
    let parentAbort: (() => void) | undefined;

    const notify = (state: PolicyExecutionLifecycleState): void => {
      try {
        this.onStateChange?.({ executionId, state });
      } catch {
        // Observability callbacks must never alter policy execution.
      }
    };

    const clearTimers = (): void => {
      if (timeout !== undefined) clearTimeout(timeout);
      if (graceTimer !== undefined) clearTimeout(graceTimer);
      if (killWaitTimer !== undefined) clearTimeout(killWaitTimer);
      timeout = undefined;
      graceTimer = undefined;
      killWaitTimer = undefined;
    };

    const removeAbortListeners = (): void => {
      if (callerAbort && safeOptions.signal) removeSignalListener(safeOptions.signal, callerAbort);
      if (parentAbort && safeOptions.parentSignal) {
        removeSignalListener(safeOptions.parentSignal, parentAbort);
      }
    };

    const finishUnresolved = (): void => {
      if (resolved || closed) return;
      resolved = true;
      clearTimers();
      removeAbortListeners();
      notify("UNRESOLVED");
      resolveCompletion(makeRecord(
        "UNRESOLVED",
        "UNRESOLVED",
        deny("Policy process termination could not be confirmed; access denied."),
        "UNRESOLVED",
        "UNRESOLVED",
        stopReason
      ));
    };

    const scheduleHardTermination = (): void => {
      if (graceTimer !== undefined || closed || resolved) return;
      graceTimer = setTimeout(() => {
        if (closed || resolved) return;
        child.kill("SIGKILL");
        killWaitTimer = setTimeout(finishUnresolved, this.killWaitMs);
      }, this.terminationGraceMs);
    };

    const requestStop = (reason: PolicyStopReason): void => {
      if (candidateFrozen || resolved || closed) return;
      candidateFrozen = true;
      stopReason = reason;
      candidate = {
        outcome: reason === "POLICY_TIMEOUT" ? "TIMED_OUT" : "CANCELLED",
        decision: deny(stopMessage(reason)),
        stopReason: reason
      };
      notify("STOP_REQUESTED");
      if (spawned && child.connected) {
        try {
          child.send({ type: "cancel", reason });
        } catch {
          // The hard-termination path remains authoritative.
        }
      }
      scheduleHardTermination();
    };

    const freezeCandidate = (next: Candidate): void => {
      if (candidateFrozen || resolved || closed) return;
      candidateFrozen = true;
      candidate = next;
      if (next.outcome === "COMPLETED") notify("AUTHORIZED");
      notify("FINALIZING");
      scheduleHardTermination();
    };

    this.active.set(executionId, { completion, cancel: requestStop });
    notify("CREATED");
    notify("AUTHORIZING");

    if (safeOptions.signal) {
      callerAbort = () => requestStop(reasonFromSignal(safeOptions.signal!, "CALLER_CANCELLED"));
      addSignalListener(safeOptions.signal, callerAbort);
    }
    if (safeOptions.parentSignal) {
      parentAbort = () => requestStop("PARENT_CANCELLED");
      addSignalListener(safeOptions.parentSignal, parentAbort);
    }
    timeout = setTimeout(() => requestStop("POLICY_TIMEOUT"), timeoutMs);

    child.once("spawn", () => {
      spawned = true;
      if (candidateFrozen || this.shuttingDown) {
        if (!candidateFrozen) requestStop("RUNTIME_SHUTDOWN");
        if (graceTimer !== undefined) clearTimeout(graceTimer);
        child.kill("SIGKILL");
        killWaitTimer = setTimeout(finishUnresolved, this.killWaitMs);
        return;
      }
      try {
        child.send({
          type: "evaluate",
          request: input,
          deadlineBudgetMs: Math.max(0, deadlineAt - performance.now())
        });
      } catch {
        freezeCandidate({
          outcome: "FAILED",
          decision: deny("Policy runtime IPC failed; access denied.")
        });
      }
    });

    child.on("message", (raw: unknown) => {
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return;
      const message = raw as Record<string, unknown>;
      if (message.type === "started") {
        if (!candidateFrozen && !resolved) notify("RUNNING");
        return;
      }
      if (message.type === "result") {
        const decision = snapshotPolicyDecision(message.decision);
        if (!decision) {
          freezeCandidate({
            outcome: "DENIED",
            decision: deny("Policy evaluator returned an invalid decision; access denied.")
          });
          return;
        }
        freezeCandidate({
          outcome: decision.effect === "allow" ? "COMPLETED" : "DENIED",
          decision
        });
        return;
      }
      if (message.type === "error") {
        freezeCandidate({
          outcome: "FAILED",
          decision: deny("Policy evaluator process failed; access denied.")
        });
      }
    });

    child.once("error", () => {
      freezeCandidate({
        outcome: "FAILED",
        decision: deny("Policy evaluator process could not be started; access denied.")
      });
    });

    child.once("close", (code) => {
      closed = true;
      clearTimers();
      removeAbortListeners();
      this.active.delete(executionId);
      if (resolved) return;

      if (!candidateFrozen || !candidate) {
        candidateFrozen = true;
        candidate = {
          outcome: "FAILED",
          decision: deny("Policy evaluator process exited without a valid result; access denied.")
        };
      }

      let outcome = candidate.outcome;
      let decision = candidate.decision;
      if ((outcome === "COMPLETED" || outcome === "DENIED") && code !== 0) {
        outcome = "FAILED";
        decision = deny("Policy evaluator process exited abnormally; access denied.");
      }

      notify("TERMINAL");
      resolved = true;
      resolveCompletion(makeRecord(
        "TERMINAL",
        outcome,
        decision,
        "STOPPED",
        "COMPLETED",
        candidate.stopReason
      ));
    });

    if (safeOptions.signal !== undefined && signalAborted(safeOptions.signal)) {
      requestStop(reasonFromSignal(safeOptions.signal, "CALLER_CANCELLED"));
    } else if (safeOptions.parentSignal !== undefined && signalAborted(safeOptions.parentSignal)) {
      requestStop("PARENT_CANCELLED");
    }

    return completion;
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    const executions = [...this.active.values()];
    for (const execution of executions) execution.cancel("RUNTIME_SHUTDOWN");
    const results = await Promise.all(executions.map((execution) => execution.completion));
    if (results.some((result) => result.outcome === "UNRESOLVED")) {
      throw new CoreError(
        "POLICY_RUNTIME_UNRESOLVED",
        "One or more policy child processes remain unresolved; cleanup is not safe."
      );
    }
  }
}

