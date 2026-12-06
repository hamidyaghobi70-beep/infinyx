# RINOVYX — Revenue-First MVP Roadmap R0.2

- Document ID: RINOVYX-ROADMAP-001
- Revision: R0.2
- Status: DRAFT — PENDING FOUNDER REVIEW
- Supersedes: RINOVYX-MVP-PRODUCT-ROADMAP.md and RINOVYX-MVP-ROADMAP-RECONCILIATION-001.md as forward planning references; historical files remain unchanged.
- Operating mode: Zero-Budget Development
- Release target: Limited Private Pilot; not a production launch.

## 1. Product objective

RINOVYX is an AI-assisted sales-growth platform for Iranian Instagram sellers, small online stores and home businesses. The first release must prove one measurable commercial loop:

Marketing activity → attributable lead → sales support → follow-up → recorded order → verified sale → commission assessment.

The product's primary value is measurable customer acquisition and sales support. Commission is the monetization model, not the customer-facing product.

## 2. Commercial model

- Performance-based commission is the intended primary revenue model.
- No mandatory monthly subscription for the initial pilot.
- Commission applies only to eligible, verified and attributable sales.
- 5% is a proposed pilot default, not a universally approved final tariff.
- Merchant-specific flat rates require an explicit agreement and versioned rule.
- Progressive, marginal, volume-band and retroactive tiers are excluded from the MVP.
- No guaranteed sales, leads or marketing outcomes.

A recorded order or unverified payment report is not sufficient to establish commission eligibility. Contractual attribution windows, evidence requirements, refunds and maturity rules must be agreed before a pilot.

## 3. MVP scope

### P0 — Required
1. Store profile and tenant isolation.
2. Product catalogue.
3. Customer and lead records.
4. Manual source and campaign attribution.
5. Lightweight marketing workspace.
6. AI reply and product suggestions requiring seller review.
7. Internal follow-up reminders.
8. Manual order recording linked to customer and source.
9. Payment status and evidence recording.
10. Transparent commission preview and auditable financial records.
11. Basic store performance reporting.
12. Usage limits and cost controls.

### Excluded
- Autonomous customer messaging.
- Unapproved Instagram scraping or unofficial automation.
- Automatic collection, custody, wallet or payout.
- RINOVYX-funded advertising.
- Full marketplace or multi-vendor storefront.
- Complex multi-channel orchestration.
- Unbounded AI usage.
- Public production launch before release gates pass.

## 4. Delivery phases

### A — Domain and authorization contracts
Define Store, Product, Lead, Follow-up, Order, Attribution and Commission models, ownership, lifecycle, tenant boundaries, permissions, audit events and retention.

Exit evidence: reviewed domain model, authorization matrix and testable acceptance criteria.

### B — Manual commercial workflow
Complete store, product, lead, follow-up and order workflows without external AI or messaging dependencies.

Exit evidence: authenticated store can manage its own records and produce traceable order-source reports.

### C — Sales assistant
Add bounded AI suggestions for replies, product recommendations and marketing drafts. Seller approval remains mandatory before external publication or sending.

Exit evidence: provider failure does not break manual workflows; no external message is sent without seller approval.

### D — Commission and reconciliation
Complete attribution evidence, versioned commission rules, immutable assessment snapshots, disputes, adjustments and settlement reporting.

Exit evidence: reproducible and auditable calculations, tests, contract review and jurisdiction-specific legal/accounting review.

### E — Limited private pilot
Only after separate infrastructure authorization: isolated staging, synthetic-data tests, backup/restore rehearsal, monitoring, security review and pilot acceptance.

Exit evidence: exact candidate SHA, passing required CI, independent review and separate Founder release approval.

## 5. Zero-budget policy

Until a budget is explicitly approved:
- Continue documentation, architecture, code review and local/free CI tests.
- Do not purchase or activate hosting, databases, AI providers or external services.
- Do not provision staging resources or use production for testing.
- Do not onboard real customer data.
- Do not incur advertising or operational expenditure.
- Keep paid dependencies optional and document expected cost before activation.

Free tiers are not guaranteed to remain free or suitable for production.

## 6. Financial safeguards

- Base commission on verified eligible sales and agreed attribution.
- Preserve original assessments; corrections use linked adjustment records.
- Only POSTED adjustments affect financial balances.
- Keep disputed and undisputed amounts distinguishable.
- Align settlement and suspension with merchant contracts and legal/accounting review.
- No automatic collection, deduction, transfer or payout is authorized.
- The proposed 24-hour settlement and minimum suspension rules remain subject to contract, legal and accounting review before execution.

## 7. Cost and growth gates

Track cost per active store, AI/provider cost, cost per attributable lead, cost per eligible sale, commission revenue, contribution margin, refund/dispute/reversal rates, activation and repeat use. Scale only after measured evidence shows positive contribution margin, reliable attribution and manageable support cost.

## 8. Governance

This roadmap does not authorize paid procurement, service activation, persistent-environment migrations, Provider connections, external messaging, real financial operations, public release, merge, deployment or production onboarding. Each requires separate scoped authorization and relevant technical, security, legal and operational readiness.

## 9. Immediate deliverables

1. Domain model and authorization matrix reconciliation.
2. Commission and settlement policy-to-code reconciliation.
3. Identity revocation and session-security remediation design.
4. Runtime database least-privilege verification.
5. Consolidated release-readiness and unresolved-findings register.

Success criterion: demonstrate measurable incremental sales for pilot stores with reliable attribution, positive contribution margin and minimal fixed operating cost.
