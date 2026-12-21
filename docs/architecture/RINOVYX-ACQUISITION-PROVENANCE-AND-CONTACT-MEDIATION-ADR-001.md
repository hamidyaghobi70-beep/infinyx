# RINOVYX Acquisition Provenance and Contact Mediation — ADR 001

- Status: Accepted product/architecture decision; implementation is staged and public checkout remains disabled.
- Scope: customer/lead attribution, seller-vs-platform acquisition ownership, contact permissions, seller CRM visibility, marketing-agent behavior, and order provenance.
- Authority: Founder decision recorded 2026-12-13.

## Decision

RINOVYX MUST distinguish who acquired a buyer. A channel label such as `website` or `instagram` is not, by itself, proof of acquisition ownership.

Canonical acquisition classes:

- `seller_owned_channel`: the seller acquired the person through a channel controlled by the seller (seller Instagram/account, seller-paid advertising, prior audience/customer relationship, seller-operated website, or seller referral).
- `rinovyx_agent`: the RINOVYX Smart Marketing Agent acquired the prospect for the seller.
- `rinovyx_platform`: acquisition by another RINOVYX-owned platform surface or campaign.
- `unknown`: historical, missing, conflicting, or unverified provenance. This is the mandatory safe default.

The acquisition class is distinct from the transport/order origin (for example, seller panel, RINOVYX storefront, or external seller checkout) and distinct from the marketing channel (Instagram, website, referral, offline). These dimensions MUST NOT be collapsed into one field.

## Contact and data-access policy

### Seller-owned acquisition

- The seller may communicate directly with a buyer they acquired through their own channel, subject to applicable consent and privacy law.
- Seller-originated CRM records may expose the contact details entered or lawfully collected by that seller within that seller's tenant.
- If the seller-originated buyer later uses a RINOVYX storefront, the order's transport origin is still recorded separately. The fact that an order passed through the storefront does not silently convert the acquisition owner to RINOVYX.
- RINOVYX MUST disclose which order and support functions are actually mediated; it MUST NOT imply that a seller-owned relationship is universally blocked.

### RINOVYX-agent acquisition

- The buyer relationship is mediated by RINOVYX. Buyer-to-seller direct contact details and private contact channels MUST NOT be exposed to the seller.
- Customer communication, order status, support, complaints, returns, and follow-up MUST use RINOVYX-controlled interfaces until a separately approved, privacy-safe operational handoff exists.
- The seller receives only the minimum operational data needed to perform the seller's obligations. Delivery address/contact details require an approved logistics intermediary and purpose-limited disclosure.
- The marketing agent MUST route the buyer to an official RINOVYX storefront and MUST NOT disclose seller-controlled external contact destinations for these leads.

### Unknown or conflicting provenance

- Apply the more protective RINOVYX-mediated privacy posture.
- Do not infer seller ownership from a mutable channel string, a seller-entered note, a URL parameter, or an unverified campaign claim.
- Do not reveal private buyer details merely because a seller edits a CRM source field.

## Provenance integrity requirements

1. Persist acquisition class independently on the lead/customer and immutable order snapshot.
2. Preserve channel, campaign/referral identifier, acquisition timestamp, source actor/system, and evidence reference as separate fields.
3. Attribution must be created from a trusted campaign/referral path. Client-supplied `acquisition_source` is never authoritative.
4. Seller-owned campaign/referral evidence must be tenant-scoped and validated against an active seller-owned campaign/link.
5. RINOVYX-agent attribution must be written only by a platform-controlled agent operation, never by seller CRM endpoints.
6. Once an order is created, its acquisition class and evidence snapshot are immutable. Corrections use an append-only, audited correction event with actor, reason, prior value, and new value; no silent relabeling.
7. A seller must not be able to relabel an agent-originated lead as seller-originated to obtain direct contact access or bypass platform mediation.
8. Missing, expired, reused, mismatched, or tampered attribution evidence resolves to `unknown`, not seller ownership.
9. Enforce tenant isolation, least privilege, RLS, rate limits, audit logging, and data minimization on every read/write path.

## Financial and commercial policy — intentionally unresolved

- This ADR does not set, waive, or change commission rates.
- Whether seller-originated sales completed outside RINOVYX incur a RINOVYX commission is not decided here.
- Whether seller-originated buyers who complete an order inside the RINOVYX storefront are commissionable remains governed by the separately accepted financial terms and must be stated clearly to sellers before activation.
- Do not infer an exemption, additional fee, or altered commission from acquisition class alone.
- Any change to accepted financial terms requires a new policy version and the required seller re-acceptance.

## Current implementation reality (must not be overstated)

- Migration 076 adds canonical acquisition fields to customers and immutable acquisition snapshots to orders. Historical and unverified records default to `unknown` / `unverified`.
- A tenant-scoped active seller campaign code is validated by the customer API. A narrowly granted SECURITY DEFINER writer records `seller_owned_channel`, channel, campaign evidence ID, timestamp, and seller actor. Seller-supplied acquisition class fields are rejected; direct table mutation is blocked by the provenance trigger.
- The seller CRM API returns contact details only when acquisition is verified as `seller_owned_channel`. Agent, platform, unknown, and legacy/unverified records remain redacted. The seller panel labels acquisition class and explains that a source label alone is not proof.
- Order creation snapshots the customer's acquisition provenance in the database. The seller order API exposes that snapshot; later silent relabeling is blocked.
- The current marketing-agent endpoint still generates local-rule content drafts. It does not yet autonomously find/contact prospects, ingest social-platform leads, or create agent-originated customer records. No trusted `rinovyx_agent` attribution writer exists yet.
- The current storefront order path remains disabled/fail-closed. This ADR does not authorize enabling checkout, publishing, ad spend, external messaging, or financial operations.

## Required implementation sequence and acceptance gates

1. Introduce canonical acquisition provenance and a separate order-transport origin in the data contract; backfill historical records to `unknown` unless authoritative evidence proves otherwise.
2. Add trusted seller campaign/referral attribution and platform-agent attribution writers. Reject client attempts to submit privileged provenance values.
3. Snapshot acquisition provenance onto orders at creation; make it immutable and auditable.
4. Update seller CRM/order APIs and UI to show acquisition owner, channel, evidence state, and allowed contact mode without exposing private agent-originated buyer data.
5. Implement platform-mediated buyer messaging/support and a verified delivery-data handoff before any agent-originated order can proceed.
6. Add cross-tenant, source-tampering, replay, forged-code, unknown-source, privacy-redaction, and immutable-order tests.
7. Reconcile buyer terms, seller terms, and commission policy for each acquisition/transport combination; obtain Founder approval for any financial-policy change.
8. Keep public checkout fail-closed until all applicable checkout, payment verification, delivery, cancellation/return/refund, support, idempotency, and recovery gates pass.

## Acceptance matrix

| Acquisition class | Seller direct contact | Seller sees buyer PII | Buyer support path |
|---|---|---|---|
| seller_owned_channel | Allowed | Only seller-lawfully-collected CRM data | Seller channel; RINOVYX storefront support only where disclosed |
| rinovyx_agent | Prohibited by default | No; minimum operational fields only | RINOVYX-mediated |
| rinovyx_platform | Prohibited by default | No; minimum operational fields only | RINOVYX-mediated |
| unknown | Not granted by inference | No private contact disclosure | RINOVYX-mediated until verified |

## Explicit non-goals

This ADR does not authorize scraping Instagram/Facebook, sending unsolicited messages, purchasing ads, exposing buyer identities, changing commission, selecting a payment provider or carrier, running production migrations, or enabling public checkout.
