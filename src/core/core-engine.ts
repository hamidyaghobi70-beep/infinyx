import { AsyncLocalStorage } from "node:async_hooks";
import { types } from "node:util";
import { GuardedMemoryPort, getGuardedMemoryPortModuleId, revokeGuardedMemoryPort } from "./guarded-memory-port.js";
import type {
  CoreLifecycleState,
  CoreModule,
  EventBusPort,
  EventHandler,
  ModuleContext,
  ModuleLifecycleState,
  PolicyEngine,
  PolicyEvaluationOptions,
  ProtectedOperationCaller,
  ProtectedOperationDefinition,
  ProtectedOperationHandle,
  ProtectedOperationPort
} from "./contracts.js";
import { DefaultDenyPolicyEngine } from "./default-policy-engine.js";
import { FailClosedPolicyEngine } from "./fail-closed-policy-engine.js";
import { InMemoryEventBus } from "./event-bus.js";
import { CoreError } from "./core-error.js";
import { ModuleRegistry } from "./module-registry.js";
import { ProtectedOperationExecutor } from "./protected-operation-executor.js";

const MAX_TIMER_DELAY_MS = 2_147_483_647;
const CORE_ENGINE_OPTION_KEYS = new Set([
  "events",
  "policy",
  "memory",
  "policyTimeoutMs",
  "policyShutdownTimeoutMs",
  "protectedOperationDrainTimeoutMs"
]);

function snapshotCoreEngineOptions(value: unknown): CoreEngineOptions {
  if (typeof value !== "object" || value === null || types.isProxy(value) || Array.isArray(value)) {
    throw new TypeError("CoreEngine options must be a plain data object.");
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("CoreEngine options must be a plain data object.");
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const snapshot: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of Reflect.ownKeys(descriptors)) {
    if (typeof key !== "string" || !CORE_ENGINE_OPTION_KEYS.has(key)) {
      throw new TypeError("CoreEngine options contain an unsupported property.");
    }
    const descriptor = descriptors[key];
    if (!descriptor || !descriptor.enumerable || !Object.prototype.hasOwnProperty.call(descriptor, "value")) {
      throw new TypeError("CoreEngine options must use enumerable data properties.");
    }
    snapshot[key] = descriptor.value;
  }
  return Object.freeze(snapshot) as CoreEngineOptions;
}

function captureEventBusMethod(
  target: unknown,
  name: "subscribe" | "publish" | "publishIfSubscribed" | "hasSubscribers" | "closeAndDrain",
  optional = false
): ((...args: unknown[]) => unknown) | undefined {
  if ((typeof target !== "object" && typeof target !== "function") ||
      target === null || types.isProxy(target)) {
    throw new TypeError("Invalid CoreEngine event bus adapter.");
  }
  let current: object | null = target as object;
  const visited = new Set<object>();
  while (current !== null) {
    if (visited.has(current) || visited.size >= 64 || types.isProxy(current)) {
      throw new TypeError("Invalid CoreEngine event bus adapter.");
    }
    visited.add(current);
    const descriptor = Object.getOwnPropertyDescriptor(current, name);
    if (descriptor) {
      if (!Object.prototype.hasOwnProperty.call(descriptor, "value")) {
        throw new TypeError("CoreEngine event bus methods must be data properties.");
      }
      if (descriptor.value === undefined && optional) return undefined;
      if (typeof descriptor.value !== "function" || types.isProxy(descriptor.value)) {
        throw new TypeError("CoreEngine event bus methods must be non-Proxy functions.");
      }
      const method = descriptor.value as (...args: unknown[]) => unknown;
      return (...args: unknown[]) => Reflect.apply(method, target, args);
    }
    current = Object.getPrototypeOf(current) as object | null;
  }
  if (optional) return undefined;
  throw new TypeError("CoreEngine event bus is missing a required method.");
}

function snapshotEventBusPort(value: unknown): EventBusPort {
  const subscribe = captureEventBusMethod(value, "subscribe") as EventBusPort["subscribe"];
  const publish = captureEventBusMethod(value, "publish") as EventBusPort["publish"];
  const publishIfSubscribed = captureEventBusMethod(value, "publishIfSubscribed", true);
  const hasSubscribers = captureEventBusMethod(value, "hasSubscribers", true);
  const closeAndDrain = captureEventBusMethod(value, "closeAndDrain") as EventBusPort["closeAndDrain"];
  return Object.freeze({
    subscribe: <TPayload>(type: string, handler: EventHandler<TPayload>) =>
      Reflect.apply(subscribe, value, [type, handler]) as () => void,
    publish: <TPayload>(type: string, payload: TPayload) =>
      Reflect.apply(publish, value, [type, payload]) as Promise<void>,
    ...(publishIfSubscribed
      ? { publishIfSubscribed: <TPayload>(type: string, payload: TPayload) =>
          Reflect.apply(publishIfSubscribed, value, [type, payload]) as Promise<boolean> }
      : {}),
    ...(hasSubscribers
      ? { hasSubscribers: (type: string) =>
          Reflect.apply(hasSubscribers, value, [type]) as boolean }
      : {}),
    closeAndDrain: () => Reflect.apply(closeAndDrain, value, []) as Promise<void>
  });
}

function assertTimerDelay(name: string, value: number | undefined): void {
  if (value === undefined) return;
  if (!Number.isSafeInteger(value) || value <= 0 || value > MAX_TIMER_DELAY_MS) {
    throw new TypeError(`${name} must be a positive safe integer no greater than ${MAX_TIMER_DELAY_MS}.`);
  }
}

interface CleanupExecutionContext {
  readonly engine: CoreEngine;
  active: boolean;
}

function hasCoreErrorCode(value: unknown, code: string): boolean {
  if (typeof value !== "object" || value === null || types.isProxy(value) ||
      !(value instanceof CoreError)) return false;
  const descriptor = Object.getOwnPropertyDescriptor(value, "code");
  return descriptor !== undefined &&
    Object.prototype.hasOwnProperty.call(descriptor, "value") &&
    descriptor.value === code;
}

export interface CoreEngineOptions {
  readonly events?: EventBusPort;
  readonly policy?: PolicyEngine;
  /** Creates a module-specific guarded memory capability with versioned CAS operations; raw MemoryPort values are rejected. */
  readonly memory?: (moduleId: string) => GuardedMemoryPort;
  /** Maximum time allowed for an injected policy evaluation. Defaults to 5 seconds. */
  readonly policyTimeoutMs?: number;
  /** Policy shutdown upper bound; the smaller of this and protectedOperationDrainTimeoutMs is the shared stop deadline. Defaults to 30 seconds. */
  readonly policyShutdownTimeoutMs?: number;
  /** Handler-drain upper bound; the smaller of this and policyShutdownTimeoutMs is the shared stop deadline. Defaults to 30 seconds. */
  readonly protectedOperationDrainTimeoutMs?: number;
}

export class CoreEngine {
  readonly events: EventBusPort;
  readonly policy: PolicyEngine;
  readonly protectedOperations: ProtectedOperationPort;

  private readonly protectedOperationExecutor: ProtectedOperationExecutor;
  private readonly moduleRegistry = new ModuleRegistry();
  private readonly shutdownController = new AbortController();
  private lifecycle: CoreLifecycleState = "created";
  private readonly moduleStates = new Map<string, ModuleLifecycleState>();
  private initializedModules: CoreModule[] = [];
  private readonly cleanupInFlight = new Map<string, Promise<void>>();
  private readonly cleanupPhase = new Map<string, "stop" | "memory" | "complete">();
  private readonly completedStopHooks = new Set<string>();
  private readonly cleanupContext = new AsyncLocalStorage<CleanupExecutionContext>();
  private stopPromise: Promise<void> | undefined;
  private shutdownDeadlineAt: number | undefined;
  private readonly moduleMemory = new Map<string, GuardedMemoryPort>();

  private readonly options: CoreEngineOptions;

  constructor(options: CoreEngineOptions = {}) {
    this.options = snapshotCoreEngineOptions(options);
    assertTimerDelay("policyTimeoutMs", this.options.policyTimeoutMs);
    assertTimerDelay("policyShutdownTimeoutMs", this.options.policyShutdownTimeoutMs);
    assertTimerDelay("protectedOperationDrainTimeoutMs", this.options.protectedOperationDrainTimeoutMs);
    if (this.options.memory !== undefined &&
        (typeof this.options.memory !== "function" || types.isProxy(this.options.memory))) {
      throw new TypeError("CoreEngine memory factory must be a non-Proxy function.");
    }
    this.events = snapshotEventBusPort(this.options.events ?? new InMemoryEventBus());
    this.policy = this.options.policy
      ? new FailClosedPolicyEngine(this.options.policy, this.options.policyTimeoutMs)
      : new DefaultDenyPolicyEngine();
    this.protectedOperationExecutor = new ProtectedOperationExecutor(
      this.policy,
      () => this.lifecycle === "running"
    );
    this.protectedOperations = Object.freeze({
      execute: <TInput, TOutput>(
        operation: ProtectedOperationHandle<TInput, TOutput>,
        caller: ProtectedOperationCaller,
        input: TInput,
        options?: PolicyEvaluationOptions
      ) => this.protectedOperationExecutor.execute(operation, caller, input, options)
    });
  }

  get state(): CoreLifecycleState {
    return this.lifecycle;
  }

  getModules(): readonly CoreModule[] {
    return this.moduleRegistry.list();
  }

  /** Register protected handlers during composition, before modules receive context. */
  registerProtectedOperation<TInput, TOutput>(
    definition: ProtectedOperationDefinition<TInput, TOutput>
  ): ProtectedOperationHandle<TInput, TOutput> {
    if (this.lifecycle !== "created") {
      throw new CoreError(
        "INVALID_LIFECYCLE_TRANSITION",
        "Protected operations can only be registered before initialization."
      );
    }
    return this.protectedOperationExecutor.register(definition);
  }


  register(module: CoreModule): void {
    if (this.lifecycle !== "created") {
      throw new CoreError(
        "INVALID_LIFECYCLE_TRANSITION",
        "Modules can only be registered before initialization."
      );
    }
    const registered = this.moduleRegistry.register(module);
    this.moduleStates.set(registered.id, "registered");
  }

  getModuleStates(): ReadonlyMap<string, ModuleLifecycleState> {
    return new Map(this.moduleStates);
  }

  async initialize(): Promise<void> {
    this.assertState("created", "initialize");
    this.lifecycle = "initializing";

    try {
      for (const module of this.moduleRegistry.resolveStartOrder()) {
        this.moduleStates.set(module.id, "initializing");
        // Track before invoking the hook so rollback also cleans up a module
        // whose initialization failed after partially allocating resources.
        this.initializedModules.push(module);
        await module.initialize?.(this.createContext(module.id));
        this.moduleStates.set(module.id, "initialized");
      }
      this.lifecycle = "initialized";
    } catch (error) {
      const failedModule = [...this.moduleStates.entries()]
        .find(([, state]) => state === "initializing")?.[0];
      this.lifecycle = "failed";
      const rollbackDeadlineAt = this.createCleanupDeadline();
      this.shutdownDeadlineAt = rollbackDeadlineAt;
      this.shutdownController.abort("core_initialization_rollback");
      const cleanupErrors: unknown[] = [];
      let runtimeDrainTimedOut = false;
      try {
        await this.drainRuntimeWithinDeadline(rollbackDeadlineAt);
      } catch (drainError) {
        cleanupErrors.push(drainError);
        runtimeDrainTimedOut = this.isRuntimeDrainTimeout(drainError);
      }
      if (!runtimeDrainTimedOut) {
        cleanupErrors.push(...await this.cleanupInitializedModules(
          failedModule ? new Set([failedModule]) : new Set(),
          rollbackDeadlineAt
        ));
      }
      if (runtimeDrainTimedOut || cleanupErrors.some((error) =>
        hasCoreErrorCode(error, "MODULE_STOP_TIMEOUT") ||
        hasCoreErrorCode(error, "MODULE_MEMORY_DRAIN_TIMEOUT")
      )) this.lifecycle = "unresolved";
      const failure = new CoreError(
        "MODULE_INITIALIZATION_FAILED",
        "Core Engine module initialization failed.",
        { cause: error }
      );
      if (cleanupErrors.length) {
        throw new AggregateError([failure, ...cleanupErrors], "Initialization and rollback failed.");
      }
      throw failure;
    }
  }

  async start(): Promise<void> {
    this.assertState("initialized", "start");
    this.lifecycle = "starting";

    try {
      for (const module of this.moduleRegistry.resolveStartOrder()) {
        this.moduleStates.set(module.id, "starting");
        await module.start?.(this.createContext(module.id));
        this.moduleStates.set(module.id, "running");
      }
      this.lifecycle = "running";
    } catch (error) {
      const failedModule = [...this.moduleStates.entries()]
        .find(([, state]) => state === "starting")?.[0];
      this.lifecycle = "failed";
      const rollbackDeadlineAt = this.createCleanupDeadline();
      this.shutdownDeadlineAt = rollbackDeadlineAt;
      this.shutdownController.abort("core_start_rollback");
      const cleanupErrors: unknown[] = [];
      let runtimeDrainTimedOut = false;
      try {
        await this.drainRuntimeWithinDeadline(rollbackDeadlineAt);
      } catch (drainError) {
        cleanupErrors.push(drainError);
        runtimeDrainTimedOut = this.isRuntimeDrainTimeout(drainError);
      }
      if (!runtimeDrainTimedOut) {
        cleanupErrors.push(...await this.cleanupInitializedModules(
          failedModule ? new Set([failedModule]) : new Set(),
          rollbackDeadlineAt
        ));
      }
      if (runtimeDrainTimedOut || cleanupErrors.some((error) =>
        hasCoreErrorCode(error, "MODULE_STOP_TIMEOUT") ||
        hasCoreErrorCode(error, "MODULE_MEMORY_DRAIN_TIMEOUT")
      )) this.lifecycle = "unresolved";
      const failure = new CoreError(
        "MODULE_START_FAILED",
        "Core Engine module startup failed.",
        { cause: error }
      );
      if (cleanupErrors.length) {
        throw new AggregateError([failure, ...cleanupErrors], "Startup and rollback failed.");
      }
      throw failure;
    }
  }

  stop(): Promise<void> {
    const cleanupContext = this.cleanupContext.getStore();
    if (cleanupContext?.engine === this && cleanupContext.active) {
      return Promise.reject(new CoreError(
        "INVALID_LIFECYCLE_TRANSITION",
        "Re-entrant stop() from a module cleanup hook is not allowed."
      ));
    }
    if (this.stopPromise) return this.stopPromise;
    if (this.lifecycle === "stopped") return Promise.resolve();
    if (!["created", "initialized", "running", "failed", "unresolved"].includes(this.lifecycle)) {
      return Promise.reject(new CoreError(
        "INVALID_LIFECYCLE_TRANSITION",
        'Cannot stop Core Engine while it is "' + this.lifecycle + '".'
      ));
    }

    this.lifecycle = "stopping";
    const shutdownDeadlineAt = this.createCleanupDeadline();
    this.shutdownDeadlineAt = shutdownDeadlineAt;
    // Signal modules and close protected-handler admission synchronously.
    this.shutdownController.abort("core_shutdown");
    const protectedOperationDrain = this.protectedOperationExecutor.closeAdmissionAndDrain();
    // Close event admission synchronously with protected-operation admission.
    // EventBusPort requires an explicit drain capability; no silent no-op fallback.
    let eventDispatchDrain: Promise<void>;
    try {
      eventDispatchDrain = this.events.closeAndDrain();
    } catch (error) {
      eventDispatchDrain = Promise.reject(error);
    }
    // Install the shared promise before invoking shutdown hooks. Module cleanup
    // cannot begin until policy, protected handlers, and admitted event deliveries settle.
    const stopPromise = this.installStopPromise(() => {
      const policyShutdown = this.beginPolicyShutdown();
      return this.performStop(policyShutdown, protectedOperationDrain, eventDispatchDrain, shutdownDeadlineAt);
    });
    return stopPromise;
  }

  private isRuntimeDrainTimeout(error: unknown): boolean {
    if (hasCoreErrorCode(error, "POLICY_SHUTDOWN_TIMEOUT") ||
        hasCoreErrorCode(error, "PROTECTED_OPERATION_DRAIN_TIMEOUT") ||
        hasCoreErrorCode(error, "EVENT_DISPATCH_DRAIN_TIMEOUT") ||
        hasCoreErrorCode(error, "POLICY_RUNTIME_UNRESOLVED")) return true;
    return error instanceof AggregateError &&
      error.errors.some((nested) => this.isRuntimeDrainTimeout(nested));
  }

  private async drainRuntimeWithinDeadline(deadlineAt: number): Promise<void> {
    const settled = new Set<number>();
    const start = (operation: () => Promise<void>): Promise<void> => {
      try {
        return operation();
      } catch (error) {
        return Promise.reject(error);
      }
    };
    const work = [
      { code: "POLICY_SHUTDOWN_TIMEOUT", promise: start(() => this.beginPolicyShutdown()) },
      { code: "PROTECTED_OPERATION_DRAIN_TIMEOUT", promise: start(() => this.protectedOperationExecutor.closeAdmissionAndDrain()) },
      { code: "EVENT_DISPATCH_DRAIN_TIMEOUT", promise: start(() => this.events.closeAndDrain()) }
    ] as const;
    const observed = work.map(({ promise }, index) => promise.then(
      () => { settled.add(index); },
      (error: unknown) => { settled.add(index); throw error; }
    ));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const results = await Promise.race([
        Promise.allSettled(observed),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            const pendingIndex = work.findIndex((_item, index) => !settled.has(index));
            if (pendingIndex < 0) return;
            const pendingWork = work[pendingIndex];
            if (pendingWork === undefined) return;
            reject(new CoreError(
              pendingWork.code,
              "Runtime shutdown work did not settle before the rollback deadline; module cleanup was not started."
            ));
          }, Math.max(0, deadlineAt - performance.now()));
        })
      ]);
      const failures = results
        .filter((result): result is PromiseRejectedResult => result.status === "rejected")
        .map((result) => result.reason);
      if (failures.length > 0) {
        throw new AggregateError(failures, "One or more runtime shutdown operations failed during rollback.");
      }
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  private createCleanupDeadline(): number {
    const policyTimeoutMs = this.options.policyShutdownTimeoutMs ?? 30_000;
    const drainTimeoutMs = this.options.protectedOperationDrainTimeoutMs ?? 30_000;
    return performance.now() + Math.min(policyTimeoutMs, drainTimeoutMs);
  }

  private installStopPromise(start: () => Promise<void>): Promise<void> {
    let resolveWork!: () => void;
    let rejectWork!: (reason?: unknown) => void;
    const stopPromise = new Promise<void>((resolve, reject) => {
      resolveWork = resolve;
      rejectWork = reject;
    });
    this.stopPromise = stopPromise;

    try {
      void start().then(resolveWork, rejectWork);
    } catch (error) {
      rejectWork(error);
    }

    void stopPromise.then(
      () => {
        if (this.stopPromise === stopPromise) this.stopPromise = undefined;
      },
      () => {
        if (this.stopPromise === stopPromise) this.stopPromise = undefined;
      }
    );
    return stopPromise;
  }

  private beginPolicyShutdown(): Promise<void> {
    try {
      return this.policy.shutdown?.() ?? Promise.resolve();
    } catch (error) {
      return Promise.reject(error);
    }
  }

  private async performStop(
    policyShutdown: Promise<void>,
    protectedOperationDrain: Promise<void>,
    eventDispatchDrain: Promise<void>,
    deadlineAt: number
  ): Promise<void> {
    let policySettled = false;
    let drainSettled = false;
    let eventDrainSettled = false;
    const policyWork = policyShutdown.then(
      () => { policySettled = true; },
      (error: unknown) => { policySettled = true; throw error; }
    );
    const drainWork = protectedOperationDrain.then(
      () => { drainSettled = true; },
      (error: unknown) => { drainSettled = true; throw error; }
    );
    const eventWork = eventDispatchDrain.then(
      () => { eventDrainSettled = true; },
      (error: unknown) => { eventDrainSettled = true; throw error; }
    );
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.all([policyWork, drainWork, eventWork]),
        new Promise<never>((_resolve, reject) => {
          deadlineTimer = setTimeout(() => {
            const policyPending = !policySettled;
            const drainPending = !drainSettled;
            const eventPending = !eventDrainSettled;
            const policyTimedOut = policyPending;
            const code = policyTimedOut ? "POLICY_SHUTDOWN_TIMEOUT" :
              drainPending ? "PROTECTED_OPERATION_DRAIN_TIMEOUT" : "EVENT_DISPATCH_DRAIN_TIMEOUT";
            reject(new CoreError(
              code,
              policyTimedOut
                ? "Policy evaluations did not settle before the shared shutdown deadline; module cleanup was not started."
                : drainPending
                  ? "Protected-operation handlers did not settle before the shared shutdown deadline; module cleanup was not started."
                  : eventPending
                    ? "Event handlers did not settle before the shared shutdown deadline; module cleanup was not started."
                    : "Shutdown work did not settle before the shared deadline; module cleanup was not started."
            ));
          }, Math.max(0, deadlineAt - performance.now()));
        })
      ]);
    } catch (error) {
      const drainTimedOut = error instanceof CoreError &&
        error.code === "PROTECTED_OPERATION_DRAIN_TIMEOUT";
      const policyShutdownTimedOut = error instanceof CoreError &&
        error.code === "POLICY_SHUTDOWN_TIMEOUT";
      const policyRuntimeUnresolved = error instanceof CoreError &&
        error.code === "POLICY_RUNTIME_UNRESOLVED";
      const eventDrainTimedOut = error instanceof CoreError &&
        error.code === "EVENT_DISPATCH_DRAIN_TIMEOUT";
      const unresolved = drainTimedOut || policyShutdownTimedOut || policyRuntimeUnresolved || eventDrainTimedOut;
      this.lifecycle = unresolved ? "unresolved" : "failed";
      if (unresolved) throw error;
      throw new CoreError(
        "MODULE_STOP_FAILED",
        "Policy runtime shutdown or protected-operation drain failed; module cleanup was not started.",
        { cause: error }
      );
    } finally {
      if (deadlineTimer !== undefined) clearTimeout(deadlineTimer);
    }

    const errors = await this.cleanupInitializedModules(new Set(), deadlineAt);
    const moduleStopTimedOut = errors.some((error) => hasCoreErrorCode(error, "MODULE_STOP_TIMEOUT"));
    const moduleMemoryTimedOut = errors.some((error) => hasCoreErrorCode(error, "MODULE_MEMORY_DRAIN_TIMEOUT"));
    const moduleDrainUnresolved = moduleStopTimedOut || moduleMemoryTimedOut;
    this.lifecycle = moduleDrainUnresolved ? "unresolved" : errors.length ? "failed" : "stopped";

    if (errors.length) {
      throw new CoreError(
        moduleStopTimedOut ? "MODULE_STOP_TIMEOUT" :
          moduleMemoryTimedOut ? "MODULE_MEMORY_DRAIN_TIMEOUT" : "MODULE_STOP_FAILED",
        moduleStopTimedOut
          ? "One or more module stop hooks did not settle before the shared shutdown deadline."
          : moduleMemoryTimedOut
            ? "One or more module memory capabilities did not drain before the shared shutdown deadline."
            : "One or more modules failed to stop.",
        { cause: new AggregateError(errors) }
      );
    }
  }

  private createContext(moduleId: string): ModuleContext {
    const base = {
      moduleId,
      shutdownSignal: this.shutdownController.signal,
      ...(this.shutdownDeadlineAt === undefined ? {} : { shutdownDeadlineAt: this.shutdownDeadlineAt }),
      events: this.events,
      protectedOperations: this.protectedOperations
    };
    if (!this.options.memory) return Object.freeze(base);

    let memory = this.moduleMemory.get(moduleId);
    if (!memory) {
      const candidate = this.options.memory(moduleId);
      const candidateModuleId = getGuardedMemoryPortModuleId(candidate);
      if (candidateModuleId === undefined) {
        throw new CoreError(
          "INVALID_MEMORY_CAPABILITY",
          "Core Engine requires an exact GuardedMemoryPort capability."
        );
      }
      // Retain a valid but mis-scoped capability so rollback can revoke it.
      memory = candidate;
      this.moduleMemory.set(moduleId, memory);
      if (candidateModuleId !== moduleId) {
        throw new CoreError(
          "INVALID_MEMORY_CAPABILITY",
          "Core Engine requires a GuardedMemoryPort bound to the receiving module."
        );
      }
    }
    return Object.freeze({
      ...base,
      memory,
      ...(memory.supportsVersioned ? { versionedMemory: memory } : {})
    });
  }

  private async cleanupInitializedModules(
    preserveFailureIds: ReadonlySet<string> = new Set(),
    deadlineAt?: number
  ): Promise<unknown[]> {
    const errors: unknown[] = [];
    for (const module of [...this.initializedModules].reverse()) {
      // Never tear down a dependency while a dependent is still pending,
      // cleaning, or has failed cleanup. Successful dependents leave this queue.
      const unresolvedDependents = this.initializedModules.filter((dependent) =>
        dependent.id !== module.id &&
        (dependent.dependencies ?? []).includes(module.id)
      );
      if (unresolvedDependents.length > 0) {
        const names = unresolvedDependents.map((dependent) => dependent.id).join(", ");
        errors.push(new CoreError(
          "MODULE_DEPENDENCY_CLEANUP_BLOCKED",
          'Cannot clean up dependency "' + module.id +
            '" while dependent module(s) remain unresolved: ' + names + "."
        ));
        continue;
      }
      try {
        await this.cleanupModule(module, preserveFailureIds.has(module.id), deadlineAt);
      } catch (error) {
        errors.push(error);
      }
    }
    return errors;
  }

  private async waitForCleanupWithinDeadline(
    moduleId: string,
    cleanup: Promise<void>,
    deadlineAt?: number
  ): Promise<void> {
    if (deadlineAt === undefined) {
      await cleanup;
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        cleanup,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            // Memory revocation owns its own timeout classification after the
            // stop hook has settled; do not misreport it as a stop-hook timeout.
            if (this.cleanupPhase.get(moduleId) !== "stop") return;
            // A stop hook that outlives the shutdown budget must not retain an
            // open memory capability while its completion is unresolved.
            const memory = this.moduleMemory.get(moduleId);
            if (memory) void revokeGuardedMemoryPort(memory, deadlineAt).catch(() => undefined);
            reject(new CoreError(
              "MODULE_STOP_TIMEOUT",
              "A module stop hook did not settle before the shared shutdown deadline."
            ));
          }, Math.max(0, deadlineAt - performance.now()));
        })
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  private async cleanupModule(
    module: CoreModule,
    preserveFailure: boolean,
    deadlineAt?: number
  ): Promise<void> {
    const inFlight = this.cleanupInFlight.get(module.id);
    if (inFlight) {
      await this.waitForCleanupWithinDeadline(module.id, inFlight, deadlineAt);
      return;
    }
    if (deadlineAt !== undefined && performance.now() >= deadlineAt && module.stop) {
      const memory = this.moduleMemory.get(module.id);
      if (memory) void revokeGuardedMemoryPort(memory, deadlineAt).catch(() => undefined);
      throw new CoreError(
        "MODULE_STOP_TIMEOUT",
        "A module stop hook could not start before the shared shutdown deadline."
      );
    }
    const cleanup = (async (): Promise<void> => {
      this.moduleStates.set(module.id, "cleaning");
      this.cleanupPhase.set(module.id, "stop");
      const context: CleanupExecutionContext = { engine: this, active: true };
      try {
        await this.cleanupContext.run(context, async () => {
          if (!this.completedStopHooks.has(module.id)) {
            await module.stop?.(this.createContext(module.id));
            this.completedStopHooks.add(module.id);
          }
        });
        this.cleanupPhase.set(module.id, "memory");
        const memory = this.moduleMemory.get(module.id);
        if (memory) {
          try {
            await revokeGuardedMemoryPort(memory, deadlineAt);
          } catch (cause) {
            throw new CoreError(
              "MODULE_MEMORY_DRAIN_TIMEOUT",
              "Module memory operations did not drain before the shutdown deadline.",
              { cause }
            );
          }
        }
        this.cleanupPhase.set(module.id, "complete");
        this.moduleMemory.delete(module.id);
        this.completedStopHooks.delete(module.id);
        this.moduleStates.set(module.id, preserveFailure ? "failed" : "stopped");
        // Successful hooks leave the retry queue. Failed hooks remain queued
        // for an explicit later stop() call; successful siblings never rerun.
        this.initializedModules = this.initializedModules.filter(
          (initialized) => initialized.id !== module.id
        );
      } catch (error) {
        this.moduleStates.set(module.id, "failed");
        throw error;
      } finally {
        // Async resources created by the hook retain the same context object.
        // Deactivating it distinguishes detached callbacks from active re-entry.
        context.active = false;
      }
    })();

    this.cleanupInFlight.set(module.id, cleanup);
    try {
      await this.waitForCleanupWithinDeadline(module.id, cleanup, deadlineAt);
    } finally {
      // The underlying cleanup owns its map entry until it actually settles.
      // A caller timeout must not allow a retry to invoke the stop hook twice.
      void cleanup.then(
        () => {
          if (this.cleanupInFlight.get(module.id) === cleanup) {
            this.cleanupInFlight.delete(module.id);
            this.cleanupPhase.delete(module.id);
          }
        },
        () => {
          if (this.cleanupInFlight.get(module.id) === cleanup) {
            this.cleanupInFlight.delete(module.id);
            this.cleanupPhase.delete(module.id);
          }
        }
      );
    }
  }

  private assertState(expected: CoreLifecycleState, operation: string): void {
    if (this.lifecycle !== expected) {
      throw new CoreError(
        "INVALID_LIFECYCLE_TRANSITION",
        'Cannot ' + operation + ' Core Engine while it is "' + this.lifecycle + '".'
      );
    }
  }
}
