import type { LabExecutionBackend, LabExecutionRequest, LabExecutionResult } from "./contracts.js";
import { LabWorkspaceManager } from "./workspace-manager.js";

export interface LabProcessScenario extends Omit<LabExecutionRequest, "workspacePath"> {
  readonly id: string;
  readonly fixtures?: Readonly<Record<string, string>>;
}

export interface LabProcessScenarioResult {
  readonly id: string;
  readonly isolationLevel: LabExecutionBackend["isolationLevel"];
  readonly execution: LabExecutionResult;
}

/** Owns workspace lifetime and routes every process run through an explicit isolation backend. */
export class LabProcessRunner {
  constructor(
    private readonly workspaces: LabWorkspaceManager,
    private readonly backend: LabExecutionBackend
  ) {
    if (backend.isolationLevel !== "os-sandbox") {
      throw new Error("Lab process runner requires an operating-system isolation backend; unsafe fallback is disabled.");
    }
  }

  async run(scenario: LabProcessScenario, signal?: AbortSignal): Promise<LabProcessScenarioResult> {
    if (!scenario || !/^[a-z0-9][a-z0-9-]{1,31}$/u.test(scenario.id) ||
        !Array.isArray(scenario.args) || !Array.isArray(scenario.readOnlyPaths)) {
      throw new TypeError("Lab process scenario is invalid.");
    }
    const workspace = await this.workspaces.createWorkspace(scenario.id);
    try {
      for (const [path, content] of Object.entries(scenario.fixtures ?? {})) {
        await this.workspaces.writeFixture(workspace, path, content);
      }
      const request: LabExecutionRequest = {
        workspacePath: workspace.path,
        command: scenario.command,
        args: scenario.args,
        readOnlyPaths: scenario.readOnlyPaths,
        ...(scenario.env === undefined ? {} : { env: scenario.env }),
        ...(scenario.limits === undefined ? {} : { limits: scenario.limits })
      };
      const execution = await this.backend.run(request, signal);
      return Object.freeze({
        id: scenario.id,
        isolationLevel: this.backend.isolationLevel,
        execution
      });
    } finally {
      await this.workspaces.destroyWorkspace(workspace);
    }
  }
}
