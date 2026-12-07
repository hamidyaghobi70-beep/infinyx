# RINOVYX — Initial Revenue Product MVP Roadmap

**Status:** Founder-confirmed target market; scope proposal for staged implementation  
**Product:** RINOVYX  
**Target market:** Instagram shops and small online businesses  
**Repository foundation:** Modular Monolith / Private Alpha Core

## 1. Product purpose

## Persian product terminology

In the Persian interface, the domain concept `Lead` is presented as «فرصت خرید و فروش» (plural: «فرصت‌های خرید و فروش»). It means a potential buyer who has shown interest but is not yet a customer. `Customer` is presented as «مشتری». This is a user-facing terminology choice; keep the existing internal `lead` record type, API contracts, database values and metric identifiers stable unless a separately reviewed migration is approved.


RINOVYX helps small online sellers organize incoming customer interest, respond more effectively, follow up on leads, record orders, and understand where sales originate.

The first release should solve one coherent workflow:

**Lead captured → customer context recorded → seller reviews an AI reply suggestion → seller follows up → order recorded → source and outcome reported.**

RINOVYX is the product. The existing Core Engine and security foundations are supporting technical infrastructure, not a separate customer-facing product.

## 2. Target users and initial assumptions

Primary users:
- Owners/operators of Instagram-based shops.
- Small online sellers who currently manage customer conversations and orders manually.
- Small teams that need a shared, structured view of leads and orders.

Initial product assumptions to validate with pilot users:
- Many leads arrive through social conversations or referrals.
- Sellers need a simple manual workflow before deep platform integrations.
- A seller must remain in control of customer communication and commercial decisions.

The initial target does not imply that every Instagram account can be connected through an approved API. Until a specific official integration is reviewed and approved, leads and orders can be entered manually.

## 3. MVP capabilities

### P0 — Required for a useful private pilot

1. **Store profile**
   - Create and edit a shop profile.
   - Store display name, business category, contact details, and basic preferences.
   - Enforce tenant ownership and role-based access.

2. **Products**
   - Create, view, edit, and archive products.
   - Store name, description, SKU/reference, price and availability.
   - Validate inputs and preserve tenant isolation.

3. **Customers and leads**
   - Manually create and update customer/lead records.
   - Record contact channel, source, status, notes, and timestamps.
   - Support search and basic filtering.
   - Avoid collecting unnecessary personal data.

4. **AI sales assistant — suggestion only**
   - Generate a draft reply from seller-provided product and conversation context.
   - Show the relevant context used for the suggestion.
   - Require seller review and explicit approval before any message is sent.
   - Do not autonomously contact customers or claim that a message was delivered.
   - Apply approved provider, privacy, retention, and spend controls before enabling an external AI provider.

5. **Follow-up workflow**
   - Let the seller set a next-follow-up date and internal reminder.
   - Show due and overdue follow-ups in the shop workspace.
   - Keep reminders internal in the MVP; no external messaging automation.

6. **Orders**
   - Manually record an order, its items, quantities, price, status, and associated customer where known.
   - Preserve a clear order history and prevent unauthorized edits.
   - Do not treat an order record as proof of payment.

7. **Basic reporting**
   - Show lead counts, order counts, recorded sales totals, and lead/order source where known.
   - Clearly label manually entered or incomplete data.
   - Keep reports reconcilable to the underlying records.

### P1 — After the core workflow is validated

- CSV import/export with validation and privacy safeguards.
- Team invitations and carefully scoped staff roles.
- Product and customer activity timeline.
- Improved search, filters, and saved views.
- Subscription/account limits after pricing and packaging are approved.

### Explicitly out of MVP scope

- Autonomous agents or autonomous customer messaging.
- Unreviewed Instagram/Meta scraping, browser automation, or unofficial integrations.
- Agent marketplace, microservices, Kubernetes, distributed event streaming.
- Blockchain, wallet, or payment custody.
- Complex marketing automation and advanced BI.
- Commission calculation or payouts until the commercial model and accounting rules are approved.
- Public production launch or onboarding real customer data before release gates are met.

## 4. End-to-end acceptance workflow

A pilot-ready vertical slice must demonstrate:

1. An authenticated shop user can access only their own shop.
2. The user can create a product and a lead.
3. The user can record the lead's source and interaction context.
4. The assistant can produce a draft suggestion using only authorized context.
5. No external message is sent without an explicit seller approval action.
6. The user can schedule an internal follow-up.
7. The user can record an order and associate it with a lead/customer.
8. The report reflects the recorded lead, source, and order data accurately.
9. Cross-tenant access attempts are denied and tested.
10. AI/provider failure does not prevent manual lead and order management.

## 5. Engineering sequence

### Phase A — Foundation and product contracts

- Preserve the current Modular Monolith and Core Engine boundaries.
- Complete the approved private BFF/authenticated API integration only after provider, database, and key-management decisions are supplied.
- Define tenant-scoped domain contracts and data classification.
- Define migration, audit, retention, and authorization requirements for each entity.
- Update architecture and operations documentation to match actual runtime behavior.

**Exit evidence:** reviewed domain contracts, migrations, authorization matrix, tenant-isolation tests, and exact-head CI.

### Phase B — Store, product, lead, and order foundation

- Implement store profile and product workflows.
- Implement customer/lead records and source attribution.
- Implement manual order entry and status history.
- Add tenant-scoped repositories, validation, audit coverage, and tests.

**Exit evidence:** complete manual seller workflow without AI or external integrations.

### Phase C — AI sales assistant and follow-up

- Define a provider-neutral assistant interface.
- Add draft-only response generation and seller approval boundary.
- Add internal follow-up scheduling and due-work views.
- Add usage limits, redaction, failure handling, and provider cost controls after approval.

**Exit evidence:** tests prove no message is sent without seller approval; manual workflows continue during provider outage.

### Phase D — Private pilot readiness

- Validate usability with a small, explicitly approved pilot cohort.
- Complete privacy/retention, support, monitoring, backup/restore, and incident procedures.
- Validate reporting against source records.
- Resolve security review findings and document limitations.

**Exit evidence:** immutable candidate SHA, exact CI evidence, staging rehearsal, restore test, independent review, and separate Founder release approval.

## 6. Product and commercial decisions still open

The following are not assumed or pre-approved by this roadmap:

- Final product pricing and subscription tiers.
- Whether commissions are part of the business model.
- AI provider, budget, and usage limits.
- Official Meta/Instagram integration scope and permissions.
- Data retention, deletion, privacy notices, and customer support commitments.
- Hosting, PostgreSQL provider, external key manager, domain, and deployment target.
- Any payment collection or payout workflow.

Do not implement these choices by guessing. Record each as an explicit product/security decision before enabling the related capability.

## 7. Success measures for the first pilot

Measure outcomes rather than claiming a percentage of product completion:

- Time required to register and organize a new lead.
- Share of leads with a known source.
- Follow-ups completed on time.
- Seller acceptance/edit rate for AI draft suggestions.
- Lead-to-recorded-order conversion, with clear caveats about incomplete data.
- Accuracy of reported order totals against order records.
- Tenant-isolation and authorization test results.
- Availability of manual workflows when AI services are unavailable.

No numerical target is fixed until baseline data is collected from pilot users.

## 8. Safety and release boundaries

- The current repository's security foundations are not equivalent to a production-ready runtime.
- Keep PR #143 Draft and unmerged while engineering work and review continue.
- Do not expose the service publicly, provision cloud resources, connect external providers, or process real customer data without the required Founder approvals.
- Do not send customer messages autonomously.
- Treat passing CI as evidence only for the checks run on the exact tested SHA.
- Merge, release, deployment, and production activation require separate explicit approval.

## 9. Immediate next engineering deliverable

Before building all domain modules, produce a compact **RINOVYX Domain Model & Authorization Matrix** covering Store, Product, Lead/Customer, Follow-up, Order, and source attribution. Include entity ownership, fields, lifecycle transitions, tenant constraints, role permissions, audit events, and retention classification. Use it to drive migrations and vertical-slice implementation rather than creating disconnected CRUD endpoints.
