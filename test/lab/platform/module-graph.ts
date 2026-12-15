export interface LabModuleNode {
  readonly id: string;
  readonly dependsOn: readonly string[];
  readonly capabilities: readonly string[];
}

export interface LabModulePlan {
  readonly orderedModules: readonly LabModuleNode[];
  readonly capabilities: readonly string[];
}

export interface LabSystemContext {
  readonly signal: AbortSignal;
  readonly state: Map<string, unknown>;
  emit(name: string, details?: Readonly<Record<string, string | number | boolean | null>>): void;
}

export interface LabModuleAdapter extends LabModuleNode {
  start(context: LabSystemContext): Promise<void>;
  stop(context: LabSystemContext): Promise<void>;
}

export interface LabSystemRunResult {
  readonly plan: LabModulePlan;
  readonly startedModules: readonly string[];
  readonly stoppedModules: readonly string[];
}

/** Resolve a synthetic full-product composition graph and reject missing/cyclic dependencies. */
export function resolveLabModulePlan(nodes: readonly LabModuleNode[]): LabModulePlan {
  const byId = new Map<string, LabModuleNode>();
  for (const node of nodes) {
    if (!node || !/^[a-z][a-z0-9-]{1,63}$/u.test(node.id) || byId.has(node.id) ||
        !Array.isArray(node.dependsOn) || !Array.isArray(node.capabilities) ||
        node.dependsOn.some((id) => typeof id !== "string") ||
        node.capabilities.some((capability) => typeof capability !== "string" || !/^[a-z][a-z0-9-]{1,63}$/u.test(capability))) {
      throw new TypeError("Lab module descriptor is invalid or duplicated.");
    }
    byId.set(node.id, Object.freeze({
      id: node.id,
      dependsOn: Object.freeze([...node.dependsOn]),
      capabilities: Object.freeze([...new Set(node.capabilities)])
    }));
  }

  const ordered: LabModuleNode[] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string): void => {
    const node = byId.get(id);
    if (!node) throw new Error(`Lab module dependency is missing: ${id}`);
    if (visiting.has(id)) throw new Error(`Lab module dependency cycle detected at: ${id}`);
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dependency of node.dependsOn) visit(dependency);
    visiting.delete(id);
    visited.add(id);
    ordered.push(node);
  };
  for (const id of byId.keys()) visit(id);

  return Object.freeze({
    orderedModules: Object.freeze(ordered),
    capabilities: Object.freeze([...new Set(ordered.flatMap((node) => node.capabilities))].sort())
  });
}

/** Starts module adapters in dependency order and unwinds them in reverse order. */
export class LabSystemHarness {
  readonly #adapters = new Map<string, LabModuleAdapter>();
  readonly #started: LabModuleAdapter[] = [];
  readonly #events: Array<{ sequence: number; name: string; details: Readonly<Record<string, string | number | boolean | null>> }> = [];
  #context?: LabSystemContext;
  #transitioning = false;

  get trace() {
    return Object.freeze(this.#events.map((event) => Object.freeze({
      ...event,
      details: Object.freeze({ ...event.details })
    })));
  }

  register(adapter: LabModuleAdapter): void {
    if (this.#context || this.#transitioning) throw new Error("Cannot register modules while a lab system is running or changing state.");
    if (!adapter || typeof adapter.start !== "function" || typeof adapter.stop !== "function" ||
        !/^[a-z][a-z0-9-]{1,63}$/u.test(adapter.id) || !Array.isArray(adapter.dependsOn) ||
        !Array.isArray(adapter.capabilities) ||
        adapter.dependsOn.some((id) => typeof id !== "string" || !/^[a-z][a-z0-9-]{1,63}$/u.test(id)) ||
        adapter.capabilities.some((capability) => typeof capability !== "string" ||
          !/^[a-z][a-z0-9-]{1,63}$/u.test(capability))) {
      throw new TypeError("Lab module adapter descriptor is invalid.");
    }
    if (this.#adapters.has(adapter.id)) throw new Error(`Lab module adapter already registered: ${adapter.id}`);
    this.#adapters.set(adapter.id, Object.freeze({
      id: adapter.id,
      dependsOn: Object.freeze([...adapter.dependsOn]),
      capabilities: Object.freeze([...new Set(adapter.capabilities)]),
      start: adapter.start,
      stop: adapter.stop
    }));
  }

  async start(signal: AbortSignal = new AbortController().signal): Promise<LabSystemRunResult> {
    if (this.#context || this.#transitioning) throw new Error("Lab system is already running or changing state.");
    const plan = resolveLabModulePlan([...this.#adapters.values()]);
    this.#transitioning = true;
    const context: LabSystemContext = Object.freeze({
      signal,
      state: new Map<string, unknown>(),
      emit: (name, details = {}) => {
        if (!/^[a-z][a-z0-9_.-]{1,63}$/u.test(name)) throw new TypeError("Lab system event name is invalid.");
        for (const [key, value] of Object.entries(details)) {
          if (!/^[a-z][a-z0-9_.-]{0,63}$/u.test(key) ||
              !(value === null || typeof value === "string" || typeof value === "boolean" ||
                (typeof value === "number" && Number.isFinite(value)))) {
            throw new TypeError("Lab system event details must be safe primitive values.");
          }
        }
        this.#events.push(Object.freeze({
          sequence: this.#events.length + 1,
          name,
          details: Object.freeze({ ...details })
        }));
      }
    });
    this.#context = context;
    try {
      for (const planned of plan.orderedModules) {
        if (signal.aborted) throw signal.reason ?? new Error("Lab system startup cancelled.");
        const adapter = this.#adapters.get(planned.id)!;
        this.#started.push(adapter);
        await adapter.start(context);
        context.emit("module.started", { module: adapter.id });
      }
      return Object.freeze({
        plan,
        startedModules: Object.freeze(this.#started.map((adapter) => adapter.id)),
        stoppedModules: Object.freeze([])
      });
    } catch (startupError) {
      const cleanupErrors = await this.#stopStarted(context);
      if (cleanupErrors.length === 0) this.#context = undefined;
      if (cleanupErrors.length) throw new AggregateError([startupError, ...cleanupErrors], "Lab system startup and rollback failed.");
      throw startupError;
    } finally {
      this.#transitioning = false;
    }
  }

  async stop(): Promise<LabSystemRunResult> {
    if (this.#transitioning) throw new Error("Lab system is already changing state.");
    const context = this.#context;
    if (!context) throw new Error("Lab system is not running.");
    this.#transitioning = true;
    const plan = resolveLabModulePlan([...this.#adapters.values()]);
    const startedModules = this.#started.map((adapter) => adapter.id);
    try {
      const cleanupErrors = await this.#stopStarted(context);
      if (cleanupErrors.length) throw new AggregateError(cleanupErrors, "One or more lab modules failed to stop.");
      this.#context = undefined;
      return Object.freeze({
        plan,
        startedModules: Object.freeze(startedModules),
        stoppedModules: Object.freeze([...startedModules].reverse())
      });
    } finally {
      this.#transitioning = false;
    }
  }

  async #stopStarted(context: LabSystemContext): Promise<unknown[]> {
    const errors: unknown[] = [];
    const stopping = [...this.#started].reverse();
    const failed: LabModuleAdapter[] = [];
    for (const adapter of stopping) {
      try {
        await adapter.stop(context);
        context.emit("module.stopped", { module: adapter.id });
      } catch (error) {
        errors.push(error);
        failed.push(adapter);
      }
    }
    this.#started.splice(0, this.#started.length, ...failed.reverse());
    return errors;
  }
}
