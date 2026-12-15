import { AgentRuntime } from "../../../src/agent/agent-runtime.js";
import type { ModelPort, ModelCompletionRequest } from "../../../src/agent/model-port.js";

export interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason: Error) => void;
}

export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

export type ModelStep =
  | { readonly kind: "return"; readonly output: string }
  | { readonly kind: "throw"; readonly message: string }
  | { readonly kind: "deferred"; readonly gate: Deferred<string> };

export interface LabTraceEntry {
  readonly event: "model.started" | "model.returned" | "model.failed";
  readonly sequence: number;
  readonly callIndex: number;
  readonly aborted: boolean;
}

export class ScriptedModelPort implements ModelPort {
  readonly trace: LabTraceEntry[] = [];
  readonly requests: ModelCompletionRequest[] = [];

  constructor(private readonly steps: readonly ModelStep[]) {}

  async complete(request: ModelCompletionRequest): Promise<string> {
    const callIndex = this.requests.length + 1;
    this.requests.push(request);
    this.trace.push({
      event: "model.started",
      sequence: this.trace.length + 1,
      callIndex,
      aborted: request.signal.aborted
    });
    const step = this.steps[callIndex - 1];
    if (!step) throw new Error("Lab script has no response for this model call.");
    try {
      let output: string;
      if (step.kind === "return") output = step.output;
      else if (step.kind === "throw") throw new Error(step.message);
      else output = await step.gate.promise;
      this.trace.push({
        event: "model.returned",
        sequence: this.trace.length + 1,
        callIndex,
        aborted: request.signal.aborted
      });
      return output;
    } catch (error) {
      this.trace.push({
        event: "model.failed",
        sequence: this.trace.length + 1,
        callIndex,
        aborted: request.signal.aborted
      });
      throw error;
    }
  }
}

export interface LabTraceEvent {
  readonly sequence: number;
  readonly name: string;
  readonly details: Readonly<Record<string, string | number | boolean | null>>;
}

export interface LabScenarioContext {
  readonly signal: AbortSignal;
  emit(name: string, details?: Readonly<Record<string, string | number | boolean | null>>): void;
  addCleanup(cleanup: () => void | Promise<void>): void;
  abort(reason?: string): void;
}

export interface LabScenario<T = unknown> {
  readonly id: string;
  readonly description: string;
  readonly run: (context: LabScenarioContext) => Promise<T>;
}

export interface LabScenarioResult<T> {
  readonly id: string;
  readonly description: string;
  readonly result: T;
  readonly trace: readonly LabTraceEvent[];
}

export async function runLabScenario<T>(scenario: LabScenario<T>): Promise<LabScenarioResult<T>> {
  if (!scenario || typeof scenario !== "object" ||
      !/^[a-z0-9][a-z0-9-]{1,63}$/u.test(scenario.id) ||
      typeof scenario.description !== "string" || !scenario.description.trim() ||
      typeof scenario.run !== "function") {
    throw new TypeError("Lab scenario definition is invalid.");
  }

  const controller = new AbortController();
  const events: LabTraceEvent[] = [];
  const cleanups: Array<() => void | Promise<void>> = [];
  const context: LabScenarioContext = Object.freeze({
    signal: controller.signal,
    emit(name, details = {}) {
      if (!/^[a-z][a-z0-9_.-]{1,63}$/u.test(name)) {
        throw new TypeError("Lab trace event name is invalid.");
      }
      const safeDetails: Record<string, string | number | boolean | null> = {};
      for (const [key, value] of Object.entries(details)) {
        if (!/^[a-z][a-z0-9_.-]{0,63}$/u.test(key) ||
            !(value === null || typeof value === "string" || typeof value === "boolean" ||
              (typeof value === "number" && Number.isFinite(value)))) {
          throw new TypeError("Lab trace details must contain bounded primitive values.");
        }
        safeDetails[key] = value;
      }
      events.push(Object.freeze({
        sequence: events.length + 1,
        name,
        details: Object.freeze(safeDetails)
      }));
    },
    addCleanup(cleanup) {
      if (typeof cleanup !== "function") throw new TypeError("Lab cleanup must be a function.");
      cleanups.push(cleanup);
    },
    abort(reason = "scenario_cancelled") {
      if (!controller.signal.aborted) controller.abort(reason);
    }
  });

  let result!: T;
  let primaryError: unknown;
  let failed = false;
  try {
    result = await scenario.run(context);
  } catch (error) {
    primaryError = error;
    failed = true;
  }

  const cleanupErrors: unknown[] = [];
  for (const cleanup of cleanups.reverse()) {
    try { await cleanup(); } catch (error) { cleanupErrors.push(error); }
  }
  if (failed || cleanupErrors.length > 0) {
    const errors = [...(failed ? [primaryError] : []), ...cleanupErrors];
    throw errors.length === 1 ? errors[0] : new AggregateError(errors, "Lab scenario or cleanup failed.");
  }

  return Object.freeze({
    id: scenario.id,
    description: scenario.description.trim(),
    result,
    trace: Object.freeze([...events])
  });
}

export function createLabRuntime(
  model: ModelPort,
  options?: ConstructorParameters<typeof AgentRuntime>[1]
): AgentRuntime {
  const runtime = new AgentRuntime(model, options);
  runtime.start();
  return runtime;
}
