import {
  authorizeRinovyxAgentOperation,
  type RinovyxAgentId,
  type RinovyxAgentOperation,
  type RinovyxApprovalClass
} from "./rinovyx-agent-catalog.js";

export interface RinovyxAgentOperationRequest {
  readonly agentId: RinovyxAgentId;
  readonly operation: RinovyxAgentOperation;
  readonly payload: unknown;
}

export interface RinovyxAgentOperationExecutor {
  execute(
    agentId: RinovyxAgentId,
    operation: RinovyxAgentOperation,
    payload: unknown
  ): Promise<unknown>;
}

export type RinovyxAgentOperationResult =
  | { readonly status: "completed"; readonly value: unknown }
  | { readonly status: "denied"; readonly reason: string }
  | { readonly status: "approval_required"; readonly approval: Exclude<RinovyxApprovalClass, "none"> }
  | { readonly status: "error"; readonly code: "OPERATION_FAILED" };

/**
 * The only application gateway for invoking agent-owned operations.
 * Approval-gated work is returned to the caller and is never executed here.
 * Persistence/RLS must independently enforce the same authority boundary.
 */
export class RinovyxAgentOperationGateway {
  constructor(private readonly executor: RinovyxAgentOperationExecutor) {
    if (!executor || typeof executor.execute !== "function") {
      throw new TypeError("A valid agent operation executor is required.");
    }
  }

  async run(request: RinovyxAgentOperationRequest): Promise<RinovyxAgentOperationResult> {
    if (!request || typeof request !== "object") {
      return { status: "denied", reason: "Operation request is invalid." };
    }

    let decision: ReturnType<typeof authorizeRinovyxAgentOperation>;
    try {
      decision = authorizeRinovyxAgentOperation(request.agentId, request.operation);
    } catch {
      return { status: "denied", reason: "Agent identity or operation is not recognized." };
    }

    if (!decision.allowed) return { status: "denied", reason: decision.reason };
    if (decision.approval !== "none") {
      return { status: "approval_required", approval: decision.approval };
    }

    try {
      const value = await this.executor.execute(
        request.agentId,
        request.operation,
        request.payload
      );
      return { status: "completed", value };
    } catch {
      return { status: "error", code: "OPERATION_FAILED" };
    }
  }
}
