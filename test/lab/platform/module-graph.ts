export interface LabModuleNode {
  readonly id: string;
  readonly dependsOn: readonly string[];
  readonly capabilities: readonly string[];
}

export interface LabModulePlan {
  readonly orderedModules: readonly LabModuleNode[];
  readonly capabilities: readonly string[];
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
