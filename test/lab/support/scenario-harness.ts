import { AgentRuntime } from "../../../src/agent/agent-runtime.js";
import type { AgentTaskResult } from "../../../src/agent/agent-contracts.js";
import type { ModelCompletionRequest, ModelPort } from "../../../src/agent/model-port.js";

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
  readonly callIndex: number;
  readonly at: number;
  readonly aborted: boolean;
}

export class ScriptedModelPort implements ModelPort {
  readonly trace: LabTraceEntry[] = [];
  readonly requests: ModelCompletionRequest[] = [];

  constructor(private readonly steps: readonly ModelStep[]) {}

  async complete(request: ModelCompletionRequest): Promise<string> {
    const taskId = request.prompt.match(/User task:\n([\s\S]*)$/u)?.[1]?.slice(0, 64) ?? "unidentified";
    this.requests.push(request);
    this.trace.push({ event: "model.started", callIndex, at: Date.now(), aborted: request.signal.aborted });
    const step = this.steps[this.requests.length - 1];
    if (!step) throw new Error("Lab script has no response for this model call.");
    try {
      let output: string;
      if (step.kind === "return") output = step.output;
      else if (step.kind === "throw") throw new Error(step.message);
      else output = await step.gate.promise;
      this.trace.push({ event: "model.returned", callIndex, at: Date.now(), aborted: request.signal.aborted });
      return output;
    } catch (error) {
      this.trace.push({ event: "model.failed", callIndex, at: Date.now(), aborted: request.signal.aborted });
      throw error;
    }
  }
}

export interface LabScenario {
  readonly id: string;
  readonly description: string;
  readonly run: () => Promise<readonly AgentTaskResult[]>;
}

export async function runLabScenario(scenario: LabScenario): Promise<{
  readonly id: string;
  readonly description: string;
  readonly results: readonly AgentTaskResult[];
}> {
  if (!/^[a-z0-9][a-z0-9-]{1,63}$/u.test(scenario.id) ||
      !scenario.description.trim() || typeof scenario.run !== "function") {
    throw new TypeError("Lab scenario definition is invalid.");
  }
  const results = await scenario.run();
  return Object.freeze({
    id: scenario.id,
    description: scenario.description,
    results: Object.freeze([...results])
  });
}

export function createLabRuntime(model: ModelPort, options?: ConstructorParameters<typeof AgentRuntime>[1]): AgentRuntime {
  const runtime = new AgentRuntime(model, options);
  runtime.start();
  return runtime;
}
