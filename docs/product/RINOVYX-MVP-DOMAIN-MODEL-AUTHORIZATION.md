# RINOVYX — MVP Domain Model & Authorization Matrix

**Status:** Design proposal for Founder review; not an approved production policy  
**Product:** RINOVYX  
**Scope:** Private MVP for Instagram shops and small online businesses  
**Implementation status:** Documentation only. No schema, migration, API route, runtime, provider, or infrastructure change is authorized by this document.

## 1. Purpose and design rules

This document defines a coherent first domain model for the seller workflow:

**Store → Product → Lead/Customer → Follow-up → Order → Source attribution and reporting.**

The model is intentionally small. It should support manual seller workflows first and leave external integrations optional.

Design rules:

1. Every business record belongs to exactly one Store (tenant), except global reference data explicitly introduced later.
2. A request must derive its tenant scope from a trusted authenticated principal and verified active membership—not from a client-supplied tenant ID alone.
3. Every read and write is tenant-scoped. Cross-tenant access fails closed.
4. Authorization is checked at the operation and resource level, not merely at the router or UI.
5. AI output is an untrusted draft. It cannot send a message, change an order, or make a commercial commitment.
6. Order records are not payment records and do not prove that money was received.
7. Collect the minimum customer information needed for the seller's workflow.
8. Audit security-sensitive and commercially meaningful changes without copying secrets or unnecessary personal data into audit payloads.
9. Retention periods, deletion policy, pricing, commissions, payment processing, and external providers remain explicit Founder decisions.

## 2. Tenant and entity model

### 2.1 Store

**Purpose:** The tenant boundary and the seller's workspace.

Proposed fields:
- `id`: opaque stable identifier.
- `display_name`: required shop name.
- `business_category`: optional controlled or plain-text category.
- `public_contact`: optional business contact details intended for display.
- `timezone`: optional IANA timezone for reminders and reporting.
- `locale`: optional language/locale preference.
- `created_at`, `updated_at`: server-generated timestamps.
- `status`: proposed `active | suspended | closed`; transitions require an explicit administrative policy.

Ownership: Store is the tenant root. A trusted owner membership is associated with it. Store identity is not inferred from an Instagram handle or domain name.

Constraints:
- Store identifiers are immutable.
- A user may belong to multiple Stores only through separate memberships.
- Store suspension/closure behavior, including data access and retention, requires policy approval before implementation.

### 2.2 Product

**Purpose:** A seller-managed item or service that can be referenced by leads and orders.

Proposed fields:
- `id`, `store_id`.
- `name`: required.
- `description`: optional seller-authored description.
- `sku`: optional Store-unique reference; not assumed globally unique.
- `unit_price`: optional decimal amount represented with an explicit currency.
- `currency`: required when a price is present; ISO 4217 code.
- `availability`: proposed `available | unavailable`.
- `status`: proposed `active | archived`.
- `created_at`, `updated_at`.

Constraints:
- Product belongs to exactly one Store.
- Price is a seller-entered catalog value, not a payment or tax calculation.
- Historical order items retain a snapshot of product name, SKU/reference, unit price, and currency as recorded at order time; later catalog edits must not rewrite order history.
- Archived products remain readable where needed for historical orders but cannot be newly selected for an order unless an explicit policy permits it.

Lifecycle:
- Create → active.
- Active ↔ availability changes.
- Active → archived.
- Restore from archived only through an authorized operation.

### Persian interface terminology

Use «فرصت خرید و فروش» for the `Lead` concept and «مشتری» for `Customer` in Persian UI labels. A Lead is a potential buyer who has expressed interest but has not yet become a customer. Keep `lead` as the internal record type/API value; localization must not rename stored values or break existing integrations.

### 2.3 Lead and Customer

**Purpose:** Represent an inquiry and, when appropriate, the person or organization associated with it.

For MVP, use one Store-scoped customer/lead record with a clear lifecycle rather than creating duplicate records whenever an inquiry changes status. A later design may split Customer and Lead if real workflows require it.

Proposed fields:
- `id`, `store_id`.
- `display_name`: optional; may be a name or seller-chosen label.
- `contact_channel`: proposed `instagram | phone | email | website | referral | other`.
- `contact_value`: optional minimal contact handle/address; access restricted by role.
- `source`: optional normalized source category.
- `source_detail`: optional short seller-entered attribution label; avoid storing full conversation URLs or tracking identifiers by default.
- `status`: proposed `new | contacted | qualified | converted | not_interested | archived`.
- `notes`: optional seller-entered operational context; warn users not to enter sensitive or unnecessary personal information.
- `created_at`, `updated_at`, `last_contacted_at`: server-generated timestamps.

Constraints:
- A record belongs to one Store. Do not assume global customer identity or cross-store deduplication.
- Contact value is optional; a seller may track an inquiry without collecting direct contact details.
- Do not store full message histories in MVP unless a separately reviewed product/privacy design requires them.
- A converted lead may be linked to one or more orders according to an explicitly defined relationship; do not delete the lead when an order is created.
- Restrict contact data and notes to roles that need them. Avoid placing them in logs, analytics events, or AI prompts unless explicitly needed and approved.

Lifecycle:
- New → contacted → qualified → converted.
- New/contacted/qualified → not_interested or archived.
- Reopen/reactivate should be an explicit authorized transition with an audit event.
- Converted means linked to a recorded order or marked converted by an authorized seller; it does not mean paid.

### 2.4 Follow-up

**Purpose:** An internal task/reminder for a Store team member. It does not send a customer message.

Proposed fields:
- `id`, `store_id`.
- `lead_id`: required parent lead/customer.
- `assigned_to_membership_id`: optional active Store membership.
- `due_at`: required timestamp with timezone-aware interpretation.
- `status`: proposed `open | completed | cancelled`.
- `note`: optional short internal instruction; no sensitive data.
- `created_by_membership_id`, `created_at`, `updated_at`.
- `completed_at`, `completed_by_membership_id`: nullable completion metadata.

Constraints:
- Follow-up and parent lead must belong to the same Store.
- Assignee, creator, and completer must be valid memberships in that Store; historical actor references must remain auditable if a membership is later removed.
- Reminders are internal in MVP. No email, SMS, Instagram DM, push provider, or external scheduling service is implied.

Lifecycle:
- Open → completed.
- Open → cancelled.
- Completed/cancelled are terminal in the initial proposal; reopening requires a new follow-up or a separately authorized transition.

### 2.5 Order

**Purpose:** A seller-entered record of an agreed or placed sale.

Proposed fields:
- `id`, `store_id`.
- `customer_id`: optional link to a Store lead/customer.
- `order_reference`: Store-unique human-readable reference, if needed.
- `status`: proposed `draft | confirmed | fulfilled | cancelled`.
- `currency`: required ISO 4217 currency.
- `subtotal`, `discount_total`, `total`: decimal monetary values in the same currency; calculation rules and rounding must be specified before implementation.
- `seller_note`: optional operational note; do not store payment credentials or sensitive financial details.
- `created_by_membership_id`, `created_at`, `updated_at`.
- `confirmed_at`, `fulfilled_at`, `cancelled_at`: nullable timestamps.

Order items (child records):
- `id`, `order_id`, `product_id` nullable for custom/manual items.
- `item_name_snapshot`, `sku_snapshot` optional.
- `quantity`: positive bounded decimal/integer according to product rules.
- `unit_price_snapshot`, `currency`.
- `line_total`: derived using an approved rounding rule.

Constraints:
- Order and all order items are tenant-scoped through the parent order.
- Linked customer and product must belong to the same Store.
- Snapshot item details so catalog edits do not mutate historical orders.
- Monetary calculations must use decimal-safe arithmetic, never binary floating-point as the authoritative representation.
- An order status does not represent payment status. No payment method, gateway, settlement, refund, payout, or wallet entity is included in this MVP model.
- Editing confirmed orders should be restricted and auditable. Whether confirmed orders can be amended, and how corrections are represented, requires a final accounting/product decision.

Lifecycle:
- Draft → confirmed → fulfilled.
- Draft/confirmed → cancelled subject to role permission and audit.
- No implicit transition from fulfilled to cancelled. Corrections/refunds require a separately designed policy.

### 2.6 Source attribution

**Purpose:** Record where a lead or order originated, without building a marketing automation system.

Proposed MVP representation:
- `source`: controlled category such as `instagram_organic | instagram_ad | website | referral | repeat_customer | walk_in | other | unknown`.
- `source_detail`: optional short Store-local label, e.g. campaign nickname or referral description.
- `attributed_at`: server timestamp when the seller records or changes attribution.
- `attributed_by_membership_id`: actor who entered or changed it.

Rules:
- Attribution is seller-entered and may be unknown or incomplete.
- Preserve the lead's original source separately from an order's optional conversion source if later reporting needs both.
- Do not claim ad-platform verification, campaign spend, click attribution, or conversion tracking without an approved official integration.
- Attribution edits must be auditable. Reports must label manually entered data.

## 3. Proposed roles and permission matrix

**Important:** These roles and permissions are a product-design proposal, not a claim that the current repository's implemented role enum or permission catalog already matches them. Before implementation, map the proposal to the existing authorization policy and obtain Founder/security review.

Role meanings:
- **Owner:** accountable Store owner; highest Store-scoped authority.
- **Admin:** manages day-to-day Store configuration and team access, excluding ownership transfer.
- **Manager:** manages operational records and team workflow.
- **Staff:** handles assigned or ordinary sales work.
- **Viewer:** read-only access to explicitly non-sensitive operational views.

Legend: **Allow** = proposed; **Scoped** = only within assigned Store and operation scope; **No** = denied by default; **Review** = requires a separate policy decision.

| Capability | Owner | Admin | Manager | Staff | Viewer |
|---|---|---|---|---|---|
| Read Store profile | Allow | Allow | Allow | Allow | Allow |
| Edit Store profile | Allow | Allow | No | No | No |
| Read products | Allow | Allow | Allow | Allow | Allow |
| Create/edit/archive products | Allow | Allow | Allow | Scoped | No |
| Read leads/customers | Allow | Allow | Allow | Scoped | No |
| Create leads/customers | Allow | Allow | Allow | Scoped | No |
| Edit lead status/source/notes | Allow | Allow | Allow | Scoped | No |
| Read contact values | Allow | Allow | Allow | Scoped | No |
| Create/edit/cancel follow-ups | Allow | Allow | Allow | Scoped | No |
| Assign follow-ups to team | Allow | Allow | Allow | No | No |
| Read orders | Allow | Allow | Allow | Scoped | No |
| Create draft orders | Allow | Allow | Allow | Scoped | No |
| Confirm/fulfil orders | Allow | Allow | Allow | Review | No |
| Cancel confirmed orders | Allow | Review | Review | No | No |
| Read basic reports | Allow | Allow | Allow | Scoped | Review |
| Manage memberships/roles | Allow | Allow | No | No | No |
| Transfer Store ownership | Review | No | No | No | No |
| Export customer data | Review | Review | No | No | No |
| Permanently delete Store data | Review | Review | No | No | No |
| Configure AI/provider/spend | Review | No | No | No | No |

Least-privilege interpretation:
- A role does not automatically grant access to every record or field. Store membership, active status, assignment scope, and operation-specific checks still apply.
- Staff scoping must be defined before enabling assignment-based restrictions; if assignment semantics are not implemented, do not pretend the scope exists.
- Viewer access to contact data, notes, or reports is denied unless a reviewed policy explicitly grants it.
- Owner transfer, data export/deletion, provider configuration, and financial actions are intentionally not enabled by this matrix.
- Membership removal/suspension must follow the existing security lifecycle and must not permit an owner to remove or suspend their own last effective owner access.

## 4. Tenant isolation and authorization invariants

1. Resolve the authenticated user from a verified identity/session; never trust a user ID supplied in request JSON.
2. Resolve an active membership for the selected Store on every protected operation or through a safely bounded authorization context.
3. Bind the database transaction to the trusted Store tenant context before accessing tenant tables.
4. Use forced row-level security where supported, with a runtime database role that cannot bypass RLS.
5. Every child lookup must be constrained by Store ownership, including product, lead, follow-up, order, and order-item relationships.
6. Never accept a foreign entity ID as proof that the entity belongs to the current Store.
7. Return non-enumerating authorization errors where appropriate; do not reveal whether another Store's record exists.
8. Re-check authorization inside the transaction for sensitive mutations to reduce time-of-check/time-of-use gaps.
9. No background job may operate on tenant records without an explicit, validated tenant context and bounded service identity.
10. Cross-tenant analytics, global customer identity, and support impersonation are out of scope.

## 5. Audit event catalogue

Record actor, Store, action, target type/ID, outcome, timestamp, and a minimal change summary. Avoid raw contact values, message content, tokens, credentials, or full notes in audit payloads.

| Area | Events to audit |
|---|---|
| Store | profile changed; status changed; sensitive settings changed |
| Product | created; updated; archived/restored; price or availability changed |
| Lead/customer | created; updated; status changed; source changed; contact value changed; archived/reactivated |
| Follow-up | created; reassigned; due date changed; completed; cancelled |
| Order | created; confirmed; fulfilled; cancelled; material correction |
| Membership/authorization | membership status/role change; denied sensitive operation; owner-level action |
| Data governance | approved export; deletion request/state change; retention-policy execution, once such policies exist |
| AI boundary | draft generated; generation failed; seller approved/rejected/edited draft; never record or imply a send event unless a separately approved send capability exists |

Audit storage must remain append-only where the security foundation requires it. Audit failure behavior for each business mutation must be specified before implementation; do not silently swallow an audit write failure for a security-sensitive operation.

## 6. Data classification and minimization

| Data | Initial classification | Handling proposal |
|---|---|---|
| Store display name/category/timezone | Business operational | Tenant-scoped; ordinary access by Store members |
| Product descriptions/SKU/prices | Business operational | Tenant-scoped; snapshot values on order items |
| Customer display name | Personal data when identifying | Optional; restrict access |
| Contact handle/email/phone | Personal/contact data | Optional; restrict to roles with operational need; never log raw value |
| Lead notes | Potentially sensitive free text | Minimize; warn against sensitive data; restrict and redact from telemetry |
| Follow-up note | Internal operational text | Minimize; restrict to Store members with workflow access |
| Order and item values | Commercial/financial operational data | Tenant-scoped; decimal-safe; no payment credentials |
| AI prompt/context and generated draft | May contain personal/business data | Provider and retention review required before external processing; redact/minimize; seller review mandatory |
| Authentication/session/security material | Restricted security data | Keep in existing security controls; never copy to domain records or audit summaries |

This table is a handling proposal, not a legal determination. Applicable privacy notices, lawful basis, data-subject requests, international transfers, and retention obligations need qualified review before a real pilot with customer data.

## 7. Retention, deletion, and export — decisions intentionally open

No fixed retention period is selected here.

Before implementation or real-data use, decide:
- Retention period by entity and data category.
- Whether archived records are retained, anonymized, or deleted.
- How deletion requests affect linked orders and append-only audit evidence.
- Whether customer contact details can be erased while preserving legally required commercial records.
- Backup retention and deletion propagation.
- Export authorization, format, audit, and rate limits.
- AI provider retention and whether prompts/drafts may be used for provider improvement.

Do not add automatic deletion, indefinite retention, cross-tenant exports, or customer-data backups based on assumptions.

## 8. Reporting definitions for MVP

Proposed basic metrics:
- Leads created in a selected period, grouped by recorded source and status.
- Orders created/confirmed/fulfilled in a selected period.
- Recorded order totals grouped by currency; never sum different currencies without an approved conversion policy.
- Lead-to-order linkage count, clearly marked as incomplete where seller attribution is missing.
- Follow-ups due, completed, and overdue.

Reporting rules:
- Define whether period filters use Store timezone and document the choice.
- Derive totals from authorized tenant-scoped order records.
- Exclude cancelled orders from active-sales totals, while retaining them in operational counts.
- Do not label order totals as collected revenue or profit.
- No commission, tax, payment settlement, ad-spend ROI, or currency conversion calculations in MVP.

## 9. Acceptance tests required before domain implementation

- A user with no active membership cannot read or mutate Store data.
- A member of Store A cannot read, mutate, infer, or link records from Store B.
- A lead cannot be linked to an order in another Store.
- A follow-up cannot reference a lead or assignee from another Store.
- An order item cannot reference a product from another Store.
- Viewer and Staff permissions are denied for every capability not explicitly granted.
- Role changes and membership suspension take effect according to the approved authorization consistency model.
- Sensitive contact values and free-text notes do not appear in ordinary logs or audit payloads.
- Order snapshots remain unchanged after product edits.
- Monetary values are validated and calculated without binary floating-point authority.
- An order is never represented as paid solely because it is confirmed or fulfilled.
- AI failure does not block manual lead, follow-up, or order workflows.
- AI output cannot trigger a message send or change business records without a separate seller action.
- Audit events are emitted for the catalogue above, with tested failure behavior.
- Migration and repository tests exercise tenant isolation against the actual PostgreSQL RLS configuration.

## 10. Open decisions before implementation

The following require explicit review/approval; this document does not decide them:
- Final role names and exact permission mapping to the existing security role model.
- Whether Customer and Lead remain one entity or become separate entities.
- Staff assignment semantics and whether records are visible to all Store members.
- Order amendment/correction rules after confirmation.
- Monetary rounding, discounts, tax, and currency policy.
- Retention, deletion, export, backup, and privacy policy.
- AI provider, prompt data boundary, budget, and retention controls.
- Official Meta/Instagram API scope and permissions.
- Database/provider/key-management/deployment choices.
- Pricing, subscription limits, commissions, payments, and payouts.

## 11. Implementation boundary

This is a domain design artifact only. The next implementation step, after review, should be a narrowly scoped domain-contract and migration plan that maps these concepts onto the existing PostgreSQL tenant/RLS foundation. Do not generate migrations, business API routes, AI provider integrations, payment functionality, or runtime activation until the relevant design and operational decisions are approved.

PR #143 must remain Draft/Open/Unmerged. No merge, release, public deployment, or real customer-data processing is authorized by this document.
