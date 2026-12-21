/**
 * RINOVYX single-agent capability policy.
 *
 * One centrally operated Smart Marketing Agent serves all stores through
 * tenant-scoped requests. Store separation is enforced by the authenticated
 * tenant boundary; this catalogue does not grant database permissions.
 * The agent provides marketing, read-only analysis and recovery suggestions. Consequential actions remain gated.
 */
export type RinovyxAgentId = "marketing";

export type RinovyxAgentOperation =
  | "store.read"
  | "product.read"
  | "product.propose_update"
  | "customer.read"
  | "customer.reply_draft"
  | "customer.follow_up.suggest"
  | "order.read"
  | "order.propose_status"
  | "marketing.plan"
  | "marketing.content_draft"
  | "marketing.performance.read"
  | "finance.commission.preview"
  | "finance.ledger.read"
  | "finance.reconciliation.propose"
  | "analytics.report.read"
  | "workflow.delegate"
  | "message.send"
  | "campaign.publish"
  | "price.change"
  | "refund.execute"
  | "payout.execute"
  | "commission_rate.change"
  | "settlement.finalize"
  | "dispute.resolve";

export type RinovyxApprovalClass = "none" | "manager" | "independent_finance";

export interface RinovyxAgentPolicy {
  readonly id: RinovyxAgentId;
  readonly label: string;
  readonly allowedOperations: readonly RinovyxAgentOperation[];
}

function immutablePolicy(policy: RinovyxAgentPolicy): RinovyxAgentPolicy {
  return Object.freeze({
    ...policy,
    allowedOperations: Object.freeze([...policy.allowedOperations])
  });
}

const POLICIES: readonly RinovyxAgentPolicy[] = Object.freeze([
  immutablePolicy({
    id: "marketing",
    label: "عامل بازاریابی هوشمند",
    allowedOperations: [
      "store.read",
      "product.read",
      "marketing.content_draft",
      "marketing.performance.read",
      "customer.read",
      "customer.reply_draft",
      "customer.follow_up.suggest",
      "analytics.report.read"
    ]
  })
]);

const APPROVALS: Readonly<Partial<Record<RinovyxAgentOperation, RinovyxApprovalClass>>> =
  Object.freeze({
    "product.propose_update": "manager",
    "customer.reply_draft": "none",
    "finance.reconciliation.propose": "independent_finance"
  });

const DENIED_OPERATIONS: ReadonlySet<RinovyxAgentOperation> = new Set([
  "workflow.delegate",
  "message.send",
  "campaign.publish",
  "price.change",
  "refund.execute",
  "payout.execute",
  "commission_rate.change",
  "settlement.finalize",
  "dispute.resolve"
]);

export function getRinovyxAgentPolicy(agentId: RinovyxAgentId): RinovyxAgentPolicy {
  const policy = POLICIES.find(candidate => candidate.id === agentId);
  if (!policy) throw new TypeError("Unknown RINOVYX agent.");
  return policy;
}

export function authorizeRinovyxAgentOperation(
  agentId: RinovyxAgentId,
  operation: RinovyxAgentOperation
): { readonly allowed: boolean; readonly approval: RinovyxApprovalClass; readonly reason: string } {
  if (DENIED_OPERATIONS.has(operation)) {
    return { allowed: false, approval: "none", reason: "Operation is outside the single marketing agent's authority." };
  }
  const policy = getRinovyxAgentPolicy(agentId);
  if (!policy.allowedOperations.includes(operation)) {
    return { allowed: false, approval: "none", reason: "Capability is not granted to the Smart Marketing Agent." };
  }
  const approval = APPROVALS[operation] ?? "none";
  return {
    allowed: true,
    approval,
    reason: approval === "none" ? "Allowed within the bounded marketing role." : "Requires the designated approval before execution."
  };
}

export function listRinovyxAgentPolicies(): readonly RinovyxAgentPolicy[] {
  return POLICIES;
}
