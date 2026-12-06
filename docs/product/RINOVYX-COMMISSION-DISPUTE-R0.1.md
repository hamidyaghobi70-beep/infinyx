# RINOVYX Commission Dispute Workflow R0.1

- Document ID: RINOVYX-COMMISSION-DISPUTE-001
- Status: IMPLEMENTATION DRAFT — NOT APPROVED FOR PRODUCTION
- Branch: \`feature/rinovyx-dispute-workflow-mvp\`

## Implemented

- Tenant-isolated dispute cases linked to a specific commission assessment and, when already present, its daily settlement statement.
- Dispute reasons: cancelled order, refunded order, duplicate order, incorrect attribution, incorrect amount, or other.
- Submission requires a substantive description and may include an external evidence reference. The MVP does not store or verify uploaded files.
- One active dispute per assessment. A dispute submission places the assessment in \`disputed\` state and freezes the associated statement in \`disputed\` state; it does not erase or rewrite any financial ledger entry.
- Dispute submission is available to owner, admin, manager, and editor roles. Review is owner-only. A submitter cannot review their own case.
- Rejection restores the assessment and statement to their prior states only when no other active dispute still holds the statement.
- Approval leaves the assessment/statement frozen pending a separately authorized financial adjustment workflow.
- Every submission and review writes a security audit event. PostgreSQL RLS isolates cases by tenant.

## Financial boundary

Approval is not a posted adjustment and does not change the ledger, commission amount, or statement balance. No refund amount is calculated from an unverified claim. The next financial stage must create an immutable adjustment proposal, require an explicit posting action, and apply only POSTED adjustments to a future settlement statement. A rejected or merely approved adjustment must not change financial totals.

## Not implemented

- No automated refund, bank verification, payment provider, customer-money custody, or external evidence-file processing.
- No automatic dispute deadlines, notifications, arbitration, or legal adjudication.
- No financial adjustment posting or credit carry-forward yet.
- No production deployment, release, or merge.
