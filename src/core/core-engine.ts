import { AsyncLocalStorage } from "node:async_hooks";
import type { AuditPersistencePort } from "./audit-persistence.js";
import { performance } from "node:perf_hooks";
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
import { authorizeDiagnosticsRead, createShutdownDiagnosticsSnapshot } from "./shutdown-diagnostics.js";
import type { DiagnosticsAuthorizationPort, ShutdownDiagnosticField, ShutdownDiagnosticsRead } from "./shutdown-diagnostics.js";

const MAX_TIMER_DELAY_MS = 2_147_483_647;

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
  /** Private host-only correlation sink; never exposed through ModuleContext.events. */
  readonly protectedOperationLifecycleEvents?: EventBusPort;
  readonly policy?: PolicyEngine;
  /** Creates a module-specific guarded memory capability; raw MemoryPort values are rejected. */
  readonly memory?: (moduleId: string) => GuardedMemoryPort;
  /** Maximum time allowed for an injected policy evaluation. Defaults to 5 seconds. */
  readonly policyTimeoutMs?: number;
  /** @deprecated Compatibility alias; participates in the single shared ENG-002 drain budget. */
  readonly policyShutdownTimeoutMs?: number;
  /** @deprecated Compatibility alias; participates in the single shared ENG-002 drain budget. */
  readonly protectedOperationDrainTimeoutMs?: number;
  /** Shared monotonic drain barrier; module cleanup remains outside this ENG-002 deadline. */
  readonly protectedOperationShutdown?: { readonly drainDeadlineMs?: number };
  /** Host authentication/authorization boundary for read-only diagnostics. No default grants exist. */
  readonly diagnosticsAuthorizer?: DiagnosticsAuthorizationPort;
  /** Exact runtime/environment scope bound to diagnostics grants. */
  readonly diagnosticsScope?: string;
  /** Host-only durable Audit writer; never exposed through ModuleContext. */
  readonly auditPersistence?: AuditPersistencePort;
}

export class CoreEngine {
  readonly events: EventBusPort;
  readonly policy: PolicyEngine;
  private readonly protectedOperationLifecycleEvents: EventBusPort;
  readonly protectedOperations: ProtectedOperationPort;

  private readonly protectedOperationExecutor: ProtectedOperationExecutor;
  private readonly moduleRegistry = new ModuleRegistry();
  private readonly shutdownController = new AbortController();
  private lifecycle: CoreLifecycleState = "created";
  private readonly moduleStates = new Map<string, ModuleLifecycleState>();
  private initializedModules: CoreModule[] = [];
  private readonly cleanupInFlight = new Map<string, Promise<void>>();
  private readonly cleanupContext = new AsyncLocalStorage<CleanupExecutionContext>();
  private cleanupOwnerPromise: Promise<unknown[]> | undefined;
  private cleanupOwnerSettled = false;
  private cleanupOwnerForShutdown = false;
  private stopPromise: Promise<void> | undefined;
  private shutdownRequested = false;
  private startupHookPending = false;
  private allowLateCleanupAfterDeadline = false;
  private readonly drainDeadlineMs: number;
  private readonly deadlineSource: "default" | "explicit";
  private lastShutdownCause: unknown;
  private lastObservedBlockerCodes: CoreError["code"][] = [];
  private observationDeadlineAt: number | undefined;
  private shutdownInitiated = false;
  private drainCompleted = false;
  private drainPending = false;
  private policyShutdownPromise: Promise<void> | undefined;
  private readonly recoveryBlockers: CoreError[] = [];
  private readonly recoverySignal: Promise<void>;
  private resolveRecoverySignal!: () => void;
  private readonly moduleMemory = new Map<string, GuardedMemoryPort>();

  constructor(private readonly options: CoreEngineOptions = {}) {
    assertTimerDelay("policyShutdownTimeoutMs", options.policyShutdownTimeoutMs);
    assertTimerDelay("protectedOperationDrainTimeoutMs", options.protectedOperationDrainTimeoutMs);
    this.recoverySignal = new Promise<void>((resolve) => { this.resolveRecoverySignal = resolve; });
    const shutdownConfig: unknown = options.protectedOperationShutdown;
    let drainDeadlineMs = Math.min(
      options.policyShutdownTimeoutMs ?? 30_000,
      options.protectedOperationDrainTimeoutMs ?? 30_000
    );
    if (shutdownConfig !== undefined) {
      if (typeof shutdownConfig !== "object" || shutdownConfig === null || Array.isArray(shutdownConfig)) {
        throw new CoreError("PROTECTED_OPERATION_SHUTDOWN_CONFIG_INVALID", "Protected-operation shutdown configuration is invalid.");
      }
      if (Object.prototype.hasOwnProperty.call(shutdownConfig, "drainDeadlineMs")) {
        const value = (shutdownConfig as { drainDeadlineMs?: unknown }).drainDeadlineMs;
        if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > 2_147_483_647) {
          throw new CoreError("PROTECTED_OPERATION_SHUTDOWN_CONFIG_INVALID", "Protected-operation drainDeadlineMs must be a safe integer from 1 through 2147483647.");
        }
        drainDeadlineMs = value;
      }
    }
    this.drainDeadlineMs = drainDeadlineMs;
    this.deadlineSource = shutdownConfig !== undefined && typeof shutdownConfig === "object" && shutdownConfig !== null && Object.prototype.hasOwnProperty.call(shutdownConfig, "drainDeadlineMs") || options.policyShutdownTimeoutMs !== undefined || options.protectedOperationDrainTimeoutMs !== undefined
      ? "explicit"
      : "default";
    this.events = options.events ?? new InMemoryEventBus();
    this.protectedOperationLifecycleEvents = options.protectedOperationLifecycleEvents ?? new InMemoryEventBus();
    this.policy = options.policy
      ? new FailClosedPolicyEngine(options.policy, options.policyTimeoutMs)
      : new DefaultDenyPolicyEngine();
    this.protectedOperationExecutor = new ProtectedOperationExecutor(
      this.policy,
      () => this.lifecycle === "running",
      this.protectedOperationLifecycleEvents,
      options.auditPersistence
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

  /**
   * Request lifecycle cancellation synchronously. In-flight hooks remain
   * cooperative: their settlement is still required before module cleanup.
   */
  markStartupHookUnresolved(): void {
    if (!this.startupHookPending) return;
    if (this.lifecycle === "initializing" || this.lifecycle === "starting") {
      this.lifecycle = "unresolved";
    }
  }

  requestShutdown(
    reason: unknown = "core_shutdown",
    deadlineAtMonotonic?: number
  ): void {
    if (this.shutdownRequested) return;
    if (this.cleanupOwnerPromise && !this.cleanupOwnerSettled) {
      this.cleanupOwnerForShutdown = true;
    }
    if (deadlineAtMonotonic !== undefined && !Number.isFinite(deadlineAtMonotonic)) {
      throw new CoreError(
        "PROTECTED_OPERATION_SHUTDOWN_CONFIG_INVALID",
        "External shutdown deadline must be a finite monotonic timestamp."
      );
    }
    this.shutdownRequested = true;
    this.observationDeadlineAt = deadlineAtMonotonic
      ?? performance.now() + this.drainDeadlineMs;
    if (!this.shutdownController.signal.aborted) {
      this.shutdownController.abort(reason);
    }
    // Stop admission and cancel required work at request time, not after
    // startup hooks settle. Module cleanup remains gated on hook settlement.
    this.initiateShutdownOnce();
  }

  /**
   * Read-only diagnostics are available only through the host-supplied authorization
   * service. Authorization is rechecked on every call; modules never receive this API.
   */
  async readShutdownDiagnostics(
    principalId: string,
    runtimeScope: string,
    requestedFields?: readonly ShutdownDiagnosticField[]
  ): Promise<ShutdownDiagnosticsRead> {
    const authorizedFields = await authorizeDiagnosticsRead(
      this.options.diagnosticsAuthorizer, principalId, runtimeScope,
      this.options.diagnosticsScope, requestedFields
    );
    if (!authorizedFields) return Object.freeze({ status: "denied" as const });
    const input: {
      lifecycleState?: string;
      blockerCodes?: readonly CoreError["code"][];
      effectiveDrainDeadlineMs?: number;
      deadlineSource?: "default" | "explicit";
      observedAt?: string;
      cause?: unknown;
    } = {};
    if (authorizedFields.includes("lifecycleState")) input.lifecycleState = this.lifecycle;
    if (authorizedFields.includes("blockerCodes")) input.blockerCodes = this.lastObservedBlockerCodes;
    if (authorizedFields.includes("effectiveDrainDeadlineMs")) input.effectiveDrainDeadlineMs = this.drainDeadlineMs;
    if (authorizedFields.includes("deadlineSource")) input.deadlineSource = this.deadlineSource;
    if (authorizedFields.includes("observedAt")) input.observedAt = new Date().toISOString();
    if (authorizedFields.includes("cause")) input.cause = this.lastShutdownCause;
    const snapshot = createShutdownDiagnosticsSnapshot(input);
    return Object.freeze({ status: "granted" as const, snapshot });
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
    this.moduleRegistry.register(module);
    this.moduleStates.set(module.id, "registered");
  }

  getModuleStates(): ReadonlyMap<string, ModuleLifecycleState> {
    return new Map(this.moduleStates);
  }

  async initialize(): Promise<void> {
    this.assertState("created", "initialize");
    this.lifecycle = "initializing";

    try {
      for (const module of this.moduleRegistry.resolveStartOrder()) {
        if (this.shutdownRequested) {
          this.lifecycle = "unresolved";
          return;
        }
        this.moduleStates.set(module.id, "initializing");
        // Track before invoking the hook so rollback also cleans up a module
        // whose initialization failed after partially allocating resources.
        this.initializedModules.push(module);
        this.startupHookPending = true;
        await module.initialize?.(this.createContext(module.id));
        this.startupHookPending = false;
        if (this.shutdownRequested) {
          this.moduleStates.set(module.id, "stopping");
          this.lifecycle = "unresolved";
          return;
        }
        this.moduleStates.set(module.id, "initialized");
      }
      this.lifecycle = this.shutdownRequested ? "unresolved" : "initialized";
    } catch (error) {
      this.startupHookPending = false;
      const failedModule = [...this.moduleStates.entries()]
        .find(([, state]) => state === "initializing")?.[0];
      const failure = new CoreError(
        "MODULE_INITIALIZATION_FAILED",
        "Core Engine module initialization failed.",
        { cause: error }
      );
      // Shutdown owns rollback once cancellation has been requested. Do not
      // start a second cleanup path from the startup catch handler.
      if (this.shutdownRequested) {
        this.lifecycle = "unresolved";
        throw failure;
      }
      this.lifecycle = "failed";
      const cleanupOwner = this.runCleanupOwner(
        failedModule ? new Set([failedModule]) : new Set()
      );
      const cleanupErrors = await cleanupOwner;
      if (!this.cleanupOwnerForShutdown) this.releaseCleanupOwner(cleanupOwner);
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
        if (this.shutdownRequested) {
          this.lifecycle = "unresolved";
          return;
        }
        this.moduleStates.set(module.id, "starting");
        this.startupHookPending = true;
        await module.start?.(this.createContext(module.id));
        this.startupHookPending = false;
        if (this.shutdownRequested) {
          // A late successful start is eligible for cleanup, never Running.
          this.moduleStates.set(module.id, "stopping");
          this.lifecycle = "unresolved";
          return;
        }
        this.moduleStates.set(module.id, "running");
      }
      this.lifecycle = this.shutdownRequested ? "unresolved" : "running";
    } catch (error) {
      this.startupHookPending = false;
      const failedModule = [...this.moduleStates.entries()]
        .find(([, state]) => state === "starting")?.[0];
      const failure = new CoreError(
        "MODULE_START_FAILED",
        "Core Engine module startup failed.",
        { cause: error }
      );
      if (this.shutdownRequested) {
        this.lifecycle = "unresolved";
        throw failure;
      }
      this.lifecycle = "failed";
      const cleanupOwner = this.runCleanupOwner(
        failedModule ? new Set([failedModule]) : new Set()
      );
      const cleanupErrors = await cleanupOwner;
      if (!this.cleanupOwnerForShutdown) this.releaseCleanupOwner(cleanupOwner);
      if (cleanupErrors.length) {
        throw new AggregateError([failure, ...cleanupErrors], "Startup and rollback failed.");
      }
      throw failure;
    }
  }

  stop(options: {
    readonly deadlineAtMonotonic?: number;
    /** Internal host signal: permit safe cleanup after a startup hook settles late. */
    readonly allowCleanupAfterDeadline?: boolean;
  } = {}): Promise<void> {
    const cleanupContext = this.cleanupContext.getStore();
    if (cleanupContext?.engine === this && cleanupContext.active) {
      return Promise.reject(new CoreError(
        "INVALID_LIFECYCLE_TRANSITION",
        "Re-entrant stop() from a module cleanup hook is not allowed."
      ));
    }
    if (this.stopPromise) return this.stopPromise;
    if (this.lifecycle === "stopped") return Promise.resolve();
    if (this.startupHookPending) {
      return Promise.reject(new CoreError(
        "INVALID_LIFECYCLE_TRANSITION",
        'Cannot stop Core Engine while it is "' + this.lifecycle +
          '"; a startup lifecycle hook remains unresolved.'
      ));
    }
    if (this.recoveryBlockers.length > 0) return Promise.reject(this.primaryRecoveryError());
    if (options.deadlineAtMonotonic !== undefined && !Number.isFinite(options.deadlineAtMonotonic)) {
      return Promise.reject(new CoreError(
        "PROTECTED_OPERATION_SHUTDOWN_CONFIG_INVALID",
        "External shutdown deadline must be a finite monotonic timestamp."
      ));
    }
    if (!this.shutdownInitiated) {
      if (!["created", "initialized", "running", "failed", "unresolved"].includes(this.lifecycle)) {
        return Promise.reject(new CoreError(
          "INVALID_LIFECYCLE_TRANSITION",
          'Cannot stop Core Engine while it is "' + this.lifecycle + '".'
        ));
      }
      this.lifecycle = "stopping";
      const localDeadline = performance.now() + this.drainDeadlineMs;
      const externalDeadline = options.deadlineAtMonotonic;
      this.observationDeadlineAt = externalDeadline === undefined
        ? localDeadline
        : Math.min(localDeadline, externalDeadline);
    } else if (this.lifecycle === "stopping" && this.drainPending && !this.drainCompleted) {
      // A new bounded observation only. No shutdown initiation is repeated.
      const localDeadline = performance.now() + this.drainDeadlineMs;
      const externalDeadline = options.deadlineAtMonotonic;
      this.observationDeadlineAt = externalDeadline === undefined
        ? localDeadline
        : Math.min(localDeadline, externalDeadline);
    } else if (["created", "initialized", "running", "failed", "unresolved"].includes(this.lifecycle)) {
      // Shutdown may already have been initiated by requestShutdown() while a
      // startup hook was active. It is now safe to enter the drain/cleanup phase.
      this.lifecycle = "stopping";
      if (this.observationDeadlineAt === undefined) {
        this.observationDeadlineAt = options.deadlineAtMonotonic
          ?? performance.now() + this.drainDeadlineMs;
      }
    } else if (this.lifecycle !== "stopping") {
      return Promise.reject(new CoreError(
        "INVALID_LIFECYCLE_TRANSITION",
        'Cannot observe Core Engine shutdown while it is "' + this.lifecycle + '".'
      ));
    }
    if (options.allowCleanupAfterDeadline) {
      this.allowLateCleanupAfterDeadline = true;
    }
    return this.installStopPromise(() => {
      // The cancellation and required-work shutdown were already initiated at
      // request time. This call is idempotent for direct stop() consumers.
      this.requestShutdown("core_shutdown", this.observationDeadlineAt);
      this.initiateShutdownOnce();
      return this.performStop();
    });
  }

  private initiateShutdownOnce(): void {
    if (this.shutdownInitiated) return;
    this.shutdownInitiated = true;
    const deadlineAtMonotonic = this.observationDeadlineAt!;

    try {
      this.protectedOperationExecutor.beginShutdown();
    } catch (error) {
      this.enterRecovery(new CoreError(
        "PROTECTED_OPERATION_SHUTDOWN_FAILED",
        "Protected-operation shutdown initiation failed.",
        { cause: error }
      ));
    }

    let policyShutdown: Promise<void>;
    try {
      policyShutdown = Promise.resolve(
        this.policy.shutdown?.({ deadlineAtMonotonic }) ?? undefined
      );
    } catch (error) {
      this.enterRecovery(new CoreError(
        "POLICY_SHUTDOWN_FAILED",
        "Policy shutdown initiation failed.",
        { cause: error }
      ));
      policyShutdown = Promise.reject(error);
    }
    this.policyShutdownPromise = policyShutdown.catch((error: unknown) => {
      // A rejected policy.shutdown() is a shutdown failure regardless of
      // any legacy code carried by the delegate. Actual unsettled evaluation
      // work is reported separately as POLICY_EVALUATION_DRAIN_TIMEOUT.
      this.enterRecovery(new CoreError(
        "POLICY_SHUTDOWN_FAILED",
        "Policy shutdown failed after initiation.",
        { cause: error }
      ));
      // Convert to a fulfilled observation promise; the sticky blocker is
      // checked before cleanup, avoiding an unobserved rejection on recovery.
    });
    // Ensure a synchronous initiation failure is sticky even if the other
    // initiation path subsequently settles successfully.
  }

  private primaryRecoveryError(observedBlockers: readonly CoreError[] = this.recoveryBlockers): CoreError {
    const precedence: Partial<Record<CoreError["code"], number>> = {
      POLICY_SHUTDOWN_FAILED: 0,
      PROTECTED_OPERATION_SHUTDOWN_FAILED: 2,
      POLICY_EVALUATION_DRAIN_TIMEOUT: 3,
      PROTECTED_OPERATION_DRAIN_TIMEOUT: 4
    };
    // Keep one entry per stable code. Transient drain blockers are supplied
    // by the current observation attempt and are never persisted as recovery state.
    const uniqueBlockers = new Map<CoreError["code"], CoreError>();
    for (const blocker of observedBlockers) uniqueBlockers.set(blocker.code, blocker);
    const blockers = [...uniqueBlockers.values()].sort(
      (left, right) => (precedence[left.code] ?? Number.MAX_SAFE_INTEGER)
        - (precedence[right.code] ?? Number.MAX_SAFE_INTEGER)
    );
    const primary = blockers[0]!;
    this.lastObservedBlockerCodes = blockers.map((blocker) => blocker.code);
    this.lastShutdownCause = primary;
    return new CoreError(
      primary.code,
      primary.message,
      primary.cause === undefined ? undefined : { cause: primary.cause },
      { blockerCodes: blockers.map((blocker) => blocker.code) }
    );
  }

  private collectObservedDrainBlockers(): CoreError[] {
    const blockers = [...this.recoveryBlockers];
    if (this.policy instanceof FailClosedPolicyEngine && (
      this.policy.shutdownPending ||
      this.policy.pendingDelegateCount > 0 ||
      this.policy.pendingChildActivityCount > 0
    )) {
      blockers.push(new CoreError(
        "POLICY_EVALUATION_DRAIN_TIMEOUT",
        "Underlying policy evaluation or delegate work remained unsettled at the shared drain deadline."
      ));
    }
    if (
      this.protectedOperationExecutor.activeInvocationCount > 0 ||
      this.protectedOperationExecutor.activeChildActivityCount > 0
    ) {
      blockers.push(new CoreError(
        "PROTECTED_OPERATION_DRAIN_TIMEOUT",
        "Protected-operation handler or child activity remained unsettled at the shared drain deadline."
      ));
    }
    return blockers;
  }

  private enterRecovery(error: CoreError): void {
    this.lastShutdownCause = error;
    this.recoveryBlockers.push(error);
    this.resolveRecoverySignal();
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

  private async performStop(): Promise<void> {
    if (this.recoveryBlockers.length > 0) throw this.primaryRecoveryError();

    if (!this.drainCompleted) {
      const deadline = this.observationDeadlineAt ?? performance.now();
      const remaining = Math.max(0, deadline - performance.now());
      const drain = Promise.all([
        this.protectedOperationExecutor.drain(),
        this.policyShutdownPromise ?? Promise.resolve()
      ]).then(() => "drained" as const);
      const recovery = this.recoverySignal.then(() => "recovery" as const);
      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<"timeout">((resolve) => {
        timeoutHandle = setTimeout(() => resolve("timeout"), remaining);
      });
      let outcome: "drained" | "recovery" | "timeout";
      try {
        outcome = await Promise.race([drain, recovery, timeout]);
      } catch (error) {
        if (this.recoveryBlockers.length > 0) throw this.primaryRecoveryError();
        throw new CoreError("POLICY_SHUTDOWN_FAILED", "Policy shutdown failed; module cleanup was not started.", { cause: error });
      } finally {
        if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);
      }

      if (outcome === "recovery" || this.recoveryBlockers.length > 0) {
        throw this.primaryRecoveryError();
      }
      if (outcome === "timeout") {
        this.drainPending = true;
        if (this.allowLateCleanupAfterDeadline) {
          // The host may have already exited at the hard deadline. If required
          // work settles later, one shared cleanup owner may safely finish
          // cleanup without replaying lifecycle hooks.
          void drain.then(
            () => this.cleanupAfterLateDrain(),
            () => undefined
          );
        }
        const blockers = this.collectObservedDrainBlockers();
        if (blockers.length === 0) {
          blockers.push(new CoreError(
            "PROTECTED_OPERATION_DRAIN_TIMEOUT",
            "The drain deadline elapsed before cleanup eligibility could be established."
          ));
        }
        throw this.primaryRecoveryError(blockers);
      }
      if (performance.now() >= deadline && !this.allowLateCleanupAfterDeadline) {
        this.drainPending = true;
        const blockers = this.collectObservedDrainBlockers();
        if (blockers.length === 0) {
          blockers.push(new CoreError(
            "PROTECTED_OPERATION_DRAIN_TIMEOUT",
            "The monotonic drain deadline expired before the cleanup eligibility check."
          ));
        }
        throw this.primaryRecoveryError(blockers);
      }
      // A late startup hook may settle after the hard deadline. In that case
      // cleanup is permitted only after this required-work drain has settled.
      this.drainCompleted = true;
      this.drainPending = false;
    }

    // ENG-002 §7 explicitly limits this deadline to the concurrent drain
    // barrier; module cleanup has no accepted timeout/recovery contract.
    const cleanupOwner = this.cleanupOwnerForShutdown && this.cleanupOwnerPromise
      ? this.cleanupOwnerPromise
      : this.runCleanupOwner();
    const errors = await cleanupOwner;
    this.releaseCleanupOwner(cleanupOwner);
    this.lifecycle = errors.length ? "failed" : "stopped";
    if (errors.length === 0) {
      this.lastObservedBlockerCodes = [];
      this.lastShutdownCause = undefined;
    }
    if (errors.length) {
      throw new CoreError(
        "MODULE_STOP_FAILED",
        "One or more modules failed to stop.",
        { cause: new AggregateError(errors) }
      );
    }
  }

  private async cleanupAfterLateDrain(): Promise<void> {
    if (!this.drainPending || this.recoveryBlockers.length > 0) return;
    this.drainPending = false;
    this.drainCompleted = true;
    try {
      const cleanupOwner = this.cleanupOwnerForShutdown && this.cleanupOwnerPromise
        ? this.cleanupOwnerPromise
        : this.runCleanupOwner();
      const errors = await cleanupOwner;
      this.releaseCleanupOwner(cleanupOwner);
      this.lifecycle = errors.length ? "failed" : "stopped";
      if (errors.length) {
        this.lastShutdownCause = new CoreError(
          "MODULE_STOP_FAILED",
          "One or more modules failed to stop after late drain settlement.",
          { cause: new AggregateError(errors) }
        );
      } else {
        this.lastObservedBlockerCodes = [];
        this.lastShutdownCause = undefined;
      }
    } catch (error) {
      this.lifecycle = "failed";
      this.lastShutdownCause = error;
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
    return Object.freeze({
      ...base,
      memory,
      ...(memory.supportsVersioned ? { versionedMemory: memory } : {})
    });
  }

  private runCleanupOwner(
    preserveFailureIds: ReadonlySet<string> = new Set()
  ): Promise<unknown[]> {
    if (this.cleanupOwnerPromise) return this.cleanupOwnerPromise;
    const owner = this.cleanupInitializedModules(preserveFailureIds);
    this.cleanupOwnerPromise = owner;
    this.cleanupOwnerSettled = false;
    void owner.then(
      () => {
        if (this.cleanupOwnerPromise === owner) this.cleanupOwnerSettled = true;
      },
      () => {
        if (this.cleanupOwnerPromise === owner) this.cleanupOwnerSettled = true;
      }
    );
    return owner;
  }

  private releaseCleanupOwner(owner: Promise<unknown[]>): void {
    if (this.cleanupOwnerPromise !== owner) return;
    this.cleanupOwnerPromise = undefined;
    this.cleanupOwnerSettled = false;
    this.cleanupOwnerForShutdown = false;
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
