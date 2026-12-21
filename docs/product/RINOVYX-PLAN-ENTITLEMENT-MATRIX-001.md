> **FUTURE-RELEASE DESIGN — NOT PART OF RINOVYX V1 (2026-12-20).** V1 is commission-only: seller panel, store creation and basic marketplace presence are free, with the approved flat 7% commission/deposit model. No paid subscription or plan entitlement is required or approved for V1. This draft is retained for possible later monetization research only; do not publish, activate, enforce or use it to restrict V1 sellers without a separate Founder decision.

# RINOVYX — Plan Entitlement Matrix

**Document ID:** RINOVYX-PLAN-ENTITLEMENT-MATRIX-001  
**Revision:** R0.3.0  
**Status:** FUTURE-RELEASE DESIGN — NOT APPROVED FOR RINOVYX V1 OR PUBLICATION  
**Parent architecture:** RINOVYX-HYBRID-REVENUE-ARCH-001 R0.1.0  
**Release:** HOLD

## 1. Purpose

This document proposes how the four subscription plans should package access to RINOVYX capabilities. It separates:
- feature availability;
- usage capacity;
- operational service level;
- commission contract terms.

A plan name is never an authorization grant. The backend must evaluate an effective, server-issued entitlement snapshot for the authenticated store.

## 2. Product evidence boundary

The current MVP roadmap identifies the following P0 workflow capabilities:
- Store profile management;
- product management;
- customer/lead management;
- AI reply suggestions that remain draft-only and require seller approval;
- internal follow-up reminders;
- manual order recording;
- basic reporting.

The roadmap identifies these as P1 candidates:
- CSV import/export;
- team invitations and scoped staff roles;
- product/customer activity timeline;
- improved search, filters, and saved views.

The roadmap explicitly excludes autonomous customer messaging, unreviewed Instagram automation, payment custody, and commission calculation/payout until separately approved.

This matrix does not imply that every capability is already implemented or release-ready. Product readiness and entitlement are separate controls.

## 3. Current catalog and feature-packaging status

The current Founder-approved catalog is version `2026-12-10.2`:

| Plan | Simultaneously active products | Monthly price |
|---|---:|---:|
| Free | 0–3 | Free |
| Base | 4–30 | 448,500 toman |
| Professional | 31–100 | 1,048,500 toman |
| Commercial | 101–300 | 2,235,000 toman |
| Enterprise | 301–1,000 | Custom quote |
| Special | Above 1,000 | Custom quote |

These are design-baseline prices and active-product capacity bands only. Paid offers remain draft/non-purchasable. The current V0.1 catalog has no free trial. Quarterly/semiannual/annual discounts are not approved.

Feature-to-plan assignments are **not approved**. This matrix does not imply that CSV import/export, team seats, activity timeline, advanced analytics, priority support, multiple stores or any other feature belongs to a particular tier. Feature readiness and server-side entitlement enforcement must be independently verified before publication.

## 4. Capacity dimensions

The only approved numeric plan quota is simultaneously active products, as shown in the current catalog. The following remain unset and must not be copied from historical proposals: active customers/leads, team seats, orders per billing period, data retention, exports, storage/image quotas and support response targets.

AI usage credits are not included as a free allowance. Paid AI quotas and provider classes are not approved. Local deterministic drafts do not consume external AI credits. Any future AI allowance must use measured provider costs, versioned metering coefficients, durable spend controls and separate activation approval.

Every future quota must define its exact unit, enforcement point, reset window/timezone, at-limit behavior, treatment of archived/deleted records, shared scope, audit and reporting behavior. Do not infer numeric quotas from the old Basic/Professional/Pro/Business draft.

## 5. Plan differentiation principles

The current approved catalog differentiates plans by simultaneously active product capacity and monthly price only. No additional feature-to-plan assignments are approved.

- **Free:** usable entry tier, up to 3 active products.
- **Base:** 4–30 active products.
- **Professional:** 31–100 active products.
- **Commercial:** 101–300 active products.
- **Enterprise:** 301–1,000 active products; custom quote.
- **Special:** above 1,000 active products; custom quote.

These labels and capacities do not promise team seats, multi-store support, advanced reporting, CSV operations, storage volumes, support SLAs or external AI allowances. Such features require separate product design, implementation, security testing, cost validation and Founder approval.

## 6. Commission relationship

Commission is not a plan entitlement.

- A store has a separately versioned Commission Agreement.
- Two stores on the same plan may have different commission terms only when separately approved under an authorized negotiation policy.
- A plan upgrade does not change commission automatically.
- A commission concession must include a reason, eligibility basis, effective period, approver, and immutable agreement version.
- Subscription discounts and commission discounts are distinct commercial instruments.

## 7. Runtime enforcement

- The UI may display plan labels, but API authorization must use a trusted server-side entitlement snapshot.
- Missing subscription, inactive/expired subscription, missing entitlement set, invalid effective period, or unknown feature key fails closed.
- The backend checks entitlements at every protected operation; hiding a UI control is not authorization.
- Entitlement snapshots are immutable and reference the exact plan and entitlement-set versions.
- Caching must have a bounded lifetime and be invalidated on subscription or entitlement state changes.
- Emergency restriction must be auditable and distinct from commission-debt suspension.
- Do not grant access based only on `plan_code`, request headers, local storage, JWT custom fields without a trusted issuer contract, or client-submitted feature lists.

## 8. Decisions required before publication

1. Approve a feature-to-plan matrix, without assuming that product capacity grants unrelated features.
2. Set customer/lead, team-seat, storage, export and history quotas from measured pilot usage and infrastructure costs.
3. Decide whether CSV and team features are paid add-ons or tier inclusions.
4. Define support commitments for Commercial, Enterprise and Special without promising unstaffed SLAs.
5. Confirm whether Enterprise/Special may include multi-store or multiple workspaces.
6. Define plan-change proration, renewal consent, downgrade timing and retained-data behavior.
7. Define expiry and recovery access consistent with the current financial decisions.
8. Approve any future billing-period discount or AI allowance separately. No free trial or free AI credits are included in the current V0.1 catalog.

## 9. Explicit non-authorization

This matrix does not authorize pricing, quotas, paid feature activation, database migrations, provider connection, payment collection, commission rate changes, role/grant changes, deployment, or release.

**Decision state:** Proposed packaging only. All plan versions remain unpublished and non-purchasable.


## 10. Current catalog decision addendum — R0.3.0

**Catalog version:** `2026-12-10.2`

| Plan | Active products | Monthly price |
|---|---:|---:|
| Free | 0–3 | Free |
| Base | 4–30 | 448,500 toman |
| Professional | 31–100 | 1,048,500 toman |
| Commercial | 101–300 | 2,235,000 toman |
| Enterprise | 301–1,000 | Custom quote |
| Special | Above 1,000 | Custom quote |

- No free trial in the current V0.1 catalog.
- No quarterly, semiannual or annual discount is approved.
- Active products are the only approved numeric plan quota.
- Active customer/lead quotas, team seats, storage, exports, retention, AI credits and support levels remain unapproved.
- No free AI credits; external AI use remains disabled until cost accounting and separate activation approval.
- All paid offers remain draft/non-purchasable until billing, server-side entitlements, legal review and separate Founder activation approval.
- The internal 8% AI-cost, 25% variable-cost and 75% contribution-margin targets are planning assumptions, not verified margins or customer commitments.

This addendum supersedes all prior four-plan names, prices, discount schedules and proposed numeric quotas.

## Commercial baseline clarification (R0.2.1)

The six-tier catalog version `2026-12-10.2` is the current Founder-approved design baseline for monthly prices and active-product capacity only. No free trial or multi-period discount is included. Other numeric quotas and feature-to-plan assignments remain unapproved. This does not publish or activate plans. A plan entitlement must never grant a feature that is not independently implemented, secured, tested and released.

The FIN-001 through FIN-010 documents define the financial domain, billing, metering, payment, ledger, security and verification boundaries. They remain DRAFT and do not authorize implementation or activation.
