import { AsyncLocalStorage } from "node:async_hooks";
import { GuardedMemoryPort } from "./guarded-memory-port.js";
import type {
  CoreLifecycleState,
  CoreModule,
  EventBusPort,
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

const MAX_EVENT_BUS_PROTOTYPE_DEPTH = 64;
type CapturedEventBusMethod = (...args: never[]) => unknown;

function captureEventBusMethod(
  target: object,
  name: keyof EventBusPort,
  required: boolean
): CapturedEventBusMethod | undefined {
  let current: object | null = target;
  const visited = new Set<object>();
  try {
    while (current !== null) {
      if (visited.has(current) || visited.size >= MAX_EVENT_BUS_PROTOTYPE_DEPTH) {
        throw new TypeError("Invalid Event Bus prototype chain.");
      }
      visited.add(current);
      const descriptor = Object.getOwnPropertyDescriptor(current, name);
      if (descriptor) {
        if (!Object.prototype.hasOwnProperty.call(descriptor, "value")) {
          throw new TypeError("Event Bus methods must be data properties.");
        }
        const method: unknown = descriptor.value;
        if (method === undefined && !required) return undefined;
        if (typeof method !== "function") {
          throw new TypeError("Event Bus method must be a function.");
        }
        return Function.prototype.bind.call(method, target) as CapturedEventBusMethod;
      }
      current = Object.getPrototypeOf(current) as object | null;
    }
  } catch {
    throw new TypeError("Event Bus capability must expose stable data methods.");
  }
  if (required) throw new TypeError("Event Bus capability must expose stable data methods.");
  return undefined;
}

function captureEventBus(target: EventBusPort): EventBusPort {
  const subscribe = captureEventBusMethod(target, "subscribe", true) as unknown as EventBusPort["subscribe"];
  const publish = captureEventBusMethod(target, "publish", true) as unknown as EventBusPort["publish"];
  const publishIfSubscribed = captureEventBusMethod(target, "publishIfSubscribed", false);
  const hasSubscribers = captureEventBusMethod(target, "hasSubscribers", false);
  return Object.freeze({
    subscribe,
    publish,
    ...(publishIfSubscribed ? {
      publishIfSubscribed: publishIfSubscribed as unknown as NonNullable<EventBusPort["publishIfSubscribed"]>
    } : {}),
    ...(hasSubscribers ? {
      hasSubscribers: hasSubscribers as unknown as NonNullable<EventBusPort["hasSubscribers"]>
    } : {})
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

export interface CoreEngineOptions {
  readonly events?: EventBusPort;
  readonly policy?: PolicyEngine;
  /** Creates a module-specific guarded memory capability; raw MemoryPort values are rejected. */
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
  private readonly cleanupContext = new AsyncLocalStorage<CleanupExecutionContext>();
  private stopPromise: Promise<void> | undefined;
  // Keep an in-flight policy shutdown shared across timeout/retry cycles.
  private policyShutdownPromise: Promise<void> | undefined;
  private readonly moduleMemory = new Map<string, GuardedMemoryPort>();

  constructor(private readonly options: CoreEngineOptions = {}) {
    assertTimerDelay("policyShutdownTimeoutMs", options.policyShutdownTimeoutMs);
    assertTimerDelay("protectedOperationDrainTimeoutMs", options.protectedOperationDrainTimeoutMs);
    this.events = captureEventBus(options.events ?? new InMemoryEventBus());
    this.policy = options.policy
      ? new FailClosedPolicyEngine(options.policy, options.policyTimeoutMs)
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

  /** Roll back a protected-operation registration before Core initialization. */
  unregisterProtectedOperation<TInput, TOutput>(
    operation: ProtectedOperationHandle<TInput, TOutput>
  ): boolean {
    if (this.lifecycle !== "created") {
      throw new CoreError(
        "INVALID_LIFECYCLE_TRANSITION",
        "Protected operations can only be unregistered before initialization."
      );
    }
    return this.protectedOperationExecutor.unregister(operation);
  }

  register(module: CoreModule): void {
    if (this.lifecycle !== "created") {
      throw new CoreError(
        "INVALID_LIFECYCLE_TRANSITION",
        "Modules can only be registered before initialization."
      );
    }
    const moduleId = this.moduleRegistry.register(module);
    this.moduleStates.set(moduleId, "registered");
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
      const cleanupErrors = await this.cleanupInitializedModules(
        failedModule ? new Set([failedModule]) : new Set()
      );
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
      const cleanupErrors = await this.cleanupInitializedModules(
        failedModule ? new Set([failedModule]) : new Set()
      );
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
    const policyTimeoutMs = this.options.policyShutdownTimeoutMs ?? 30_000;
    const drainTimeoutMs = this.options.protectedOperationDrainTimeoutMs ?? 30_000;
    const shutdownDeadlineAt = performance.now() + Math.min(policyTimeoutMs, drainTimeoutMs);
    // Signal modules and close protected-handler admission synchronously.
    this.shutdownController.abort("core_shutdown");
    const protectedOperationDrain = this.protectedOperationExecutor.closeAdmissionAndDrain();
    // Install the shared promise before invoking shutdown hooks. Module cleanup
    // cannot begin until policy shutdown and admitted handlers have settled.
    const stopPromise = this.installStopPromise(() => {
      const policyShutdown = this.beginPolicyShutdown();
      return this.performStop(policyShutdown, protectedOperationDrain, shutdownDeadlineAt);
    });
    return stopPromise;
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
    if (this.policyShutdownPromise) return this.policyShutdownPromise;

    let shutdown: Promise<void>;
    try {
      shutdown = Promise.resolve(this.policy.shutdown?.());
    } catch (error) {
      shutdown = Promise.reject(error);
    }
    this.policyShutdownPromise = shutdown;

    // A rejected shutdown may be explicitly retried. A still-pending shutdown
    // remains shared so a timeout cannot start a second concurrent shutdown.
    void shutdown.catch(() => {
      if (this.policyShutdownPromise === shutdown) {
        this.policyShutdownPromise = undefined;
      }
    });
    return shutdown;
  }

  private async performStop(
    policyShutdown: Promise<void>,
    protectedOperationDrain: Promise<void>,
    deadlineAt: number
  ): Promise<void> {
    let policySettled = false;
    let drainSettled = false;
    const policyWork = policyShutdown.then(
      () => { policySettled = true; },
      (error: unknown) => { policySettled = true; throw error; }
    );
    const drainWork = protectedOperationDrain.then(
      () => { drainSettled = true; },
      (error: unknown) => { drainSettled = true; throw error; }
    );
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.all([policyWork, drainWork]),
        new Promise<never>((_resolve, reject) => {
          deadlineTimer = setTimeout(() => {
            const policyPending = !policySettled;
            const drainPending = !drainSettled;
            const policyTimedOut = policyPending;
            reject(new CoreError(
              policyTimedOut ? "POLICY_SHUTDOWN_TIMEOUT" : "PROTECTED_OPERATION_DRAIN_TIMEOUT",
              policyTimedOut
                ? "Policy evaluations did not settle before the shared shutdown deadline; module cleanup was not started."
                : drainPending
                  ? "Protected-operation handlers did not settle before the shared shutdown deadline; module cleanup was not started."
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
      const unresolved = drainTimedOut || policyShutdownTimedOut || policyRuntimeUnresolved;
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

    const errors = await this.cleanupInitializedModules();
    this.lifecycle = errors.length ? "failed" : "stopped";

    if (errors.length) {
      throw new CoreError(
        "MODULE_STOP_FAILED",
        "One or more modules failed to stop.",
        { cause: new AggregateError(errors) }
      );
    }
  }

  private createContext(moduleId: string): ModuleContext {
    const base = {
      moduleId,
      shutdownSignal: this.shutdownController.signal,
      events: this.events,
      protectedOperations: this.protectedOperations
    };
    if (!this.options.memory) return Object.freeze(base);

    let memory = this.moduleMemory.get(moduleId);
    if (!memory) {
      const candidate = this.options.memory(moduleId);
      if (!(candidate instanceof GuardedMemoryPort) || candidate.scopeModuleId !== moduleId) {
        throw new CoreError(
          "INVALID_MEMORY_CAPABILITY",
          "Core Engine requires a GuardedMemoryPort bound to the receiving module."
        );
      }
      memory = candidate;
      this.moduleMemory.set(moduleId, memory);
    }
    return Object.freeze({ ...base, memory });
  }

  private async cleanupInitializedModules(
    preserveFailureIds: ReadonlySet<string> = new Set()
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
        await this.cleanupModule(module, preserveFailureIds.has(module.id));
      } catch (error) {
        errors.push(error);
      }
    }
    return errors;
  }

  private async cleanupModule(module: CoreModule, preserveFailure: boolean): Promise<void> {
    const inFlight = this.cleanupInFlight.get(module.id);
    if (inFlight) {
      await inFlight;
      return;
    }
    const cleanup = (async (): Promise<void> => {
      this.moduleStates.set(module.id, "cleaning");
      const context: CleanupExecutionContext = { engine: this, active: true };
      try {
        await this.cleanupContext.run(context, async () => {
          await module.stop?.(this.createContext(module.id));
        });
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
      await cleanup;
    } finally {
      if (this.cleanupInFlight.get(module.id) === cleanup) {
        this.cleanupInFlight.delete(module.id);
      }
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
