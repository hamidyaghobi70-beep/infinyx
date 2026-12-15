import { runLabScenario, type LabScenario, type LabScenarioResult } from "../support/scenario-harness.js";

export type LabScenarioGroup =
  | "smoke" | "security" | "fault" | "persistence"
  | "commerce" | "persona" | "full-system";

export interface LabCatalogEntry<T = unknown> extends LabScenario<T> {
  readonly group: LabScenarioGroup;
  readonly modules: readonly string[];
}

export interface LabCatalogSummary {
  readonly id: string;
  readonly description: string;
  readonly group: LabScenarioGroup;
  readonly modules: readonly string[];
}

export class LabScenarioCatalog {
  readonly #entries = new Map<string, LabCatalogEntry<unknown>>();

  register<T>(entry: LabCatalogEntry<T>): void {
    if (!entry || !/^[a-z0-9][a-z0-9-]{1,63}$/u.test(entry.id) ||
        typeof entry.description !== "string" || !entry.description.trim() ||
        typeof entry.run !== "function" ||
        !["smoke", "security", "fault", "persistence", "commerce", "persona", "full-system"].includes(entry.group) ||
        !Array.isArray(entry.modules) ||
        entry.modules.some((moduleId) => !/^[a-z][a-z0-9-]{1,63}$/u.test(moduleId))) {
      throw new TypeError("Lab catalog entry is invalid.");
    }
    if (this.#entries.has(entry.id)) throw new Error(`Lab scenario already registered: ${entry.id}`);
    this.#entries.set(entry.id, Object.freeze({ ...entry, modules: Object.freeze([...new Set(entry.modules)]) }));
  }

  list(group?: LabScenarioGroup): readonly LabCatalogSummary[] {
    return Object.freeze([...this.#entries.values()]
      .filter((entry) => group === undefined || entry.group === group)
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(({ id, description, group: scenarioGroup, modules }) =>
        Object.freeze({ id, description, group: scenarioGroup, modules })));
  }

  async run<T = unknown>(id: string): Promise<LabScenarioResult<T>> {
    const entry = this.#entries.get(id);
    if (!entry) throw new Error(`Lab scenario was not found: ${id}`);
    return await runLabScenario(entry as LabScenario<T>);
  }
}
