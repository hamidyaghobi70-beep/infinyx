import type { CoreModule, ModuleContext } from "./contracts.js";
import { isAuthenticatedPrincipal, type AuthenticatedPrincipal } from "./authenticated-principal.js";

export interface IntelligenceTaskRequest {
  readonly requestId: string;
  /** Must be copied from a verified authentication context by the host. */
  readonly principalId: string;
  /** Present in production dispatches; the object must carry the private verified-principal marker. */
  readonly principal?: AuthenticatedPrincipal;
  readonly tenantId: string;
  readonly agentId: string;
  readonly capability: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly signal?: AbortSignal;
}

export interface IntelligenceAgentInvocation {
  readonly requestId: string;
  readonly principalId: string;
  readonly tenantId: string;
  readonly capability: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly signal: AbortSignal;
}

export interface IntelligenceAgentPort {
  readonly id: string;
  readonly capabilities: readonly string[];
  execute(invocation: IntelligenceAgentInvocation): Promise<unknown>;
}

export interface IntelligenceAuthorizationRequest {
  readonly principalId: string;
  readonly principal?: AuthenticatedPrincipal;
  readonly tenantId: string;
  readonly agentId: string;
  readonly capability: string;
  readonly requestId: string;
  readonly signal: AbortSignal;
}

export interface IntelligenceAuthorizationPort {
  /** Must consult the host's verified identity, tenant membership and permission policy. */
  authorize(request: IntelligenceAuthorizationRequest): Promise<boolean>;
}

export type IntelligenceTaskResult =
  | { readonly status: "completed"; readonly requestId: string; readonly agentId: string; readonly result: unknown }
  | { readonly status: "denied"; readonly requestId: string; readonly reason: "authorization_denied" | "authorization_unavailable" }
  | { readonly status: "unavailable"; readonly requestId: string; readonly reason: "agent_missing" | "capability_missing" }
  | { readonly status: "cancelled"; readonly requestId: string }
  | { readonly status: "failed"; readonly requestId: string; readonly reason: "agent_execution_failed" };


export type AuthenticatedIntelligenceTaskInput = Omit<IntelligenceTaskRequest, "principalId" | "principal">;

/** Builds an immutable dispatch request from a principal verified by the auth layer. */
export function createAuthenticatedIntelligenceTaskRequest(
  principal: AuthenticatedPrincipal,
  request: AuthenticatedIntelligenceTaskInput
): IntelligenceTaskRequest {
  if (!isAuthenticatedPrincipal(principal)) {
    throw new TypeError("A verified authenticated principal is required.");
  }
  return Object.freeze({
    ...request,
    principalId: principal.userId,
    principal
  });
}

const ID = /^[a-z][a-z0-9-]{1,63}$/u;
const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const PRINCIPAL_ID = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/u;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function snapshotInput(value: unknown): Readonly<Record<string, unknown>> | undefined {
  if (!isPlainRecord(value)) return undefined;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const output: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  const keys = Reflect.ownKeys(descriptors);
  if (keys.length > 32) return undefined;
  for (const key of keys) {
    if (typeof key !== "string" || !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/u.test(key)) return undefined;
    const descriptor = descriptors[key];
    if (!descriptor || !("value" in descriptor) || descriptor.get || descriptor.set) return undefined;
    const item = descriptor.value;
    if (item === null || ["string", "number", "boolean"].includes(typeof item)) {
      if (typeof item === "string" && (item.length > 8_000 || CONTROL.test(item))) return undefined;
      if (typeof item === "number" && !Number.isFinite(item)) return undefined;
      output[key] = item;
    } else {
      return undefined;
    }
  }
  return Object.freeze(output);
}

function linkSignals(first?: AbortSignal, second?: AbortSignal) {
  const controller = new AbortController();
  const abortFirst = () => controller.abort(first?.reason ?? "caller_cancelled");
  const abortSecond = () => controller.abort(second?.reason ?? "runtime_shutdown");
  if (first?.aborted) abortFirst();
  else first?.addEventListener("abort", abortFirst, { once: true });
  if (second?.aborted) abortSecond();
  else second?.addEventListener("abort", abortSecond, { once: true });
  return {
    signal: controller.signal,
    dispose: () => {
      first?.removeEventListener("abort", abortFirst);
      second?.removeEventListener("abort", abortSecond);
    }
  };
}

/**
 * Central Intelligence Core: policy-gated dispatch across registered local agents.
 * No agent is callable until the module is running and the host authorizer grants
 * the exact principal + tenant + agent + capability tuple. Missing policy fails closed.
 */
export class IntelligenceCore implements CoreModule {
  readonly id = "intelligence-core";
  readonly version = "1.0.0";
  readonly dependencies = Object.freeze(["agent"]);
  private readonly agents = new Map<string, IntelligenceAgentPort>();
  private context: ModuleContext | undefined;
  private running = false;

  constructor(
    agents: readonly IntelligenceAgentPort[],
    private readonly authorization?: IntelligenceAuthorizationPort
  ) {
    if (!agents || agents.length === 0) {
      throw new TypeError("Intelligence Core requires at least one registered agent.");
    }
    for (const agent of agents) {
      const capabilities: unknown = agent?.capabilities;
      if (!agent || typeof agent.id !== "string" || !ID.test(agent.id) || !Array.isArray(capabilities) ||
          capabilities.length === 0 ||
          capabilities.some((capability: unknown) => typeof capability !== "string" || !ID.test(capability)) ||
          this.agents.has(agent.id)) {
        throw new TypeError("Intelligence agent registration is invalid or duplicated.");
      }
      this.agents.set(agent.id, Object.freeze({
        id: agent.id,
        capabilities: Object.freeze([...new Set(capabilities as string[])]),
        execute: agent.execute.bind(agent)
      }));
    }
  }

  initialize(context: ModuleContext): void {
    if (context.moduleId !== this.id || this.context) throw new Error("Intelligence Core initialization is invalid.");
    this.context = context;
    if (context.shutdownSignal?.aborted) this.running = false;
  }

  start(context: ModuleContext): void {
    if (context.moduleId !== this.id || !this.context || this.running || context.shutdownSignal?.aborted) {
      throw new Error("Intelligence Core lifecycle is invalid.");
    }
    this.running = true;
  }

  stop(context: ModuleContext): void {
    if (context.moduleId !== this.id) throw new Error("Intelligence Core received an invalid Core context.");
    this.running = false;
    this.context = undefined;
  }

  get registeredAgents(): readonly { readonly id: string; readonly capabilities: readonly string[] }[] {
    return Object.freeze([...this.agents.values()].map(({ id, capabilities }) =>
      Object.freeze({ id, capabilities })
    ));
  }

  async execute(value: IntelligenceTaskRequest | unknown): Promise<IntelligenceTaskResult> {
    const requestId = isPlainRecord(value) && typeof value.requestId === "string" && REQUEST_ID.test(value.requestId)
      ? value.requestId : "invalid-request";
    const moduleContext = this.context;
    if (!this.running || !moduleContext) {
      return { status: "unavailable", requestId, reason: "agent_missing" };
    }
    if (!isPlainRecord(value)) return { status: "failed", requestId, reason: "agent_execution_failed" };
    const allowedKeys = new Set(["requestId", "principalId", "principal", "tenantId", "agentId", "capability", "input", "signal"]);
    const descriptors = Object.getOwnPropertyDescriptors(value);
    if (Reflect.ownKeys(descriptors).some((key) => {
      if (typeof key !== "string" || !allowedKeys.has(key)) return true;
      const descriptor = descriptors[key];
      return !descriptor || !("value" in descriptor);
    })) {
      return { status: "failed", requestId, reason: "agent_execution_failed" };
    }
    const data = Object.fromEntries(Object.entries(descriptors).map(([key, descriptor]) => [key, descriptor.value])) as Record<string, unknown>;
    if (typeof data.requestId !== "string" || !REQUEST_ID.test(data.requestId) ||
        typeof data.principalId !== "string" || !PRINCIPAL_ID.test(data.principalId) ||
        (data.principal !== undefined && (!isAuthenticatedPrincipal(data.principal) || data.principal.userId !== data.principalId)) ||
        typeof data.tenantId !== "string" || !/^[0-9a-f-]{16,64}$/iu.test(data.tenantId) ||
        typeof data.agentId !== "string" || !ID.test(data.agentId) ||
        typeof data.capability !== "string" || !ID.test(data.capability) ||
        (data.signal !== undefined && !(data.signal instanceof AbortSignal))) {
      return { status: "failed", requestId, reason: "agent_execution_failed" };
    }
    const input = snapshotInput(data.input);
    if (!input) return { status: "failed", requestId, reason: "agent_execution_failed" };
    const agent = this.agents.get(data.agentId);
    if (!agent) return { status: "unavailable", requestId, reason: "agent_missing" };
    if (!agent.capabilities.includes(data.capability)) {
      return { status: "unavailable", requestId, reason: "capability_missing" };
    }
    const linked = linkSignals(data.signal as AbortSignal | undefined, moduleContext.shutdownSignal);
    try {
      if (linked.signal.aborted) return { status: "cancelled", requestId };
      if (!this.authorization) {
        return { status: "denied", requestId, reason: "authorization_unavailable" };
      }
      let authorized = false;
      try {
        authorized = await this.authorization.authorize({
          principalId: data.principalId,
          ...(data.principal === undefined ? {} : { principal: data.principal as AuthenticatedPrincipal }),
          tenantId: data.tenantId,
          agentId: data.agentId,
          capability: data.capability,
          requestId,
          signal: linked.signal
        });
      } catch {
        return { status: "denied", requestId, reason: "authorization_unavailable" };
      }
      if (linked.signal.aborted) return { status: "cancelled", requestId };
      if (!authorized) return { status: "denied", requestId, reason: "authorization_denied" };
      try {
        const result = await agent.execute({
          requestId,
          principalId: data.principalId,
          tenantId: data.tenantId,
          capability: data.capability,
          input,
          signal: linked.signal
        });
        if (linked.signal.aborted) return { status: "cancelled", requestId };
        return { status: "completed", requestId, agentId: agent.id, result };
      } catch {
        return linked.signal.aborted
          ? { status: "cancelled", requestId }
          : { status: "failed", requestId, reason: "agent_execution_failed" };
      }
    } finally {
      linked.dispose();
    }
  }
}
