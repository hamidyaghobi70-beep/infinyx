/**
 * RINOVYX task-agent policy catalogue.
 *
 * This is an application-side deny-by-default capability map. It does not
 * grant database permissions and must be mirrored by server/database policy.
 * Agents can prepare work; consequential commercial actions remain gated.
 */
export type RinovyxAgentId =
  | "coordinator"
  | "marketing"
  | "sales"
  | "support"
  | "finance"
  | "analytics"
  | "product";

export type RinovyxAgentOperation =
  | "store.read"
  | "product.read"
  | "product.propose_update"
  | "customer.read"
  | "customer.reply_draft"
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
  immutablePolicy({ id: "coordinator", label: "عامل مرکزی", allowedOperations: ["workflow.delegate"] }),
  immutablePolicy({ id: "marketing", label: "عامل بازاریابی هوشمند", allowedOperations: [
    "store.read", "product.read", "marketing.plan", "marketing.content_draft",
    "marketing.performance.read"
  ] }),
  immutablePolicy({ id: "sales", label: "عامل فروش هوشمند", allowedOperations: [
    "store.read", "product.read", "customer.read", "order.read", "customer.reply_draft"
  ] }),
  immutablePolicy({ id: "support", label: "عامل پشتیبانی هوشمند", allowedOperations: [
    "customer.read", "order.read", "customer.reply_draft"
  ] }),
  immutablePolicy({ id: "finance", label: "عامل مالی و حسابداری", allowedOperations: [
    "order.read", "finance.commission.preview", "finance.ledger.read",
    "finance.reconciliation.propose"
  ] }),
  immutablePolicy({ id: "analytics", label: "عامل تحلیل و هوش تجاری", allowedOperations: [
    "store.read", "product.read", "order.read", "marketing.performance.read",
    "finance.ledger.read", "analytics.report.read"
  ] }),
  immutablePolicy({ id: "product", label: "عامل مدیریت محصولات", allowedOperations: [
    "product.read", "product.propose_update"
  ] })
]);

const APPROVALS: Readonly<Partial<Record<RinovyxAgentOperation, RinovyxApprovalClass>>> =
  Object.freeze({
    "product.propose_update": "manager",
    "customer.reply_draft": "none",
    "finance.reconciliation.propose": "independent_finance"
  });

const DENIED_OPERATIONS: ReadonlySet<RinovyxAgentOperation> = new Set([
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
    return { allowed: false, approval: "none", reason: "Operation is outside autonomous agent authority." };
  }
  const policy = getRinovyxAgentPolicy(agentId);
  if (!policy.allowedOperations.includes(operation)) {
    return { allowed: false, approval: "none", reason: "Agent capability is not granted." };
  }
  const approval = APPROVALS[operation] ?? "none";
  return {
    allowed: true,
    approval,
    reason: approval === "none" ? "Allowed within the agent's bounded role." : "Requires the designated approval before execution."
  };
}

export function listRinovyxAgentPolicies(): readonly RinovyxAgentPolicy[] {
  return POLICIES;
}
