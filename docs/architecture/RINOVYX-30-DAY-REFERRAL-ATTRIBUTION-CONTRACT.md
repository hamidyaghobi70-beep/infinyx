# RINOVYX 30-Day Referral Attribution Contract

**Status:** domain policy and source implementation draft; migration 042 and API source are committed on the feature branch only. No persistent database migration or deployment has been executed.

## Founder policy

- A customer is attributable to a store for 30 elapsed days from a server-verified, valid referral.
- An order is eligible only when its server-generated `confirmed_at` timestamp is at or after the referral timestamp and strictly before expiry. Draft creation time does not qualify.
- The exact expiry instant is outside the window.
- A repeat click, visit, cookie refresh, or device change does not extend or restart the window.
- A new, independently verified referral may create a new immutable attribution record. It must not overwrite the prior record or retroactively change orders.
- If an order is confirmed within the window, later fulfillment, payment confirmation, delivery, or settlement after expiry does not remove its attribution.
- Draft orders must not qualify merely because a draft row exists. The confirmation transaction locks the draft, obtains one PostgreSQL timestamp, evaluates the referral window at that instant, and freezes the immutable provenance snapshot.

## Domain primitive delivered

The TypeScript module fixes the window at 30 x 24 hours, validates timestamps, excludes the exact expiry instant, and creates an immutable order provenance snapshot. Unit tests cover the boundaries, a new referral, and invalid inputs.

## Required persistence and API work before activation

1. Add a tenant-scoped, append-only attribution table keyed by attribution ID, with unique referral event identity and verified customer identity.
2. Persist the server timestamp and computed expiry; do not accept either from a client.
3. Add an immutable order attribution snapshot (attribution ID, customer, campaign, referred-at, expiry, and `confirmed_at` qualification timestamp).
4. Implemented in the feature-branch order confirmation path: lock the draft, resolve the latest valid tenant/customer attribution using the PostgreSQL confirmation timestamp, and snapshot attribution atomically. Repeated clicks must not update expiry.
5. Enforce tenant isolation with FORCE RLS and least-privilege grants. Test concurrent referral/order races and idempotent referral replay.
6. Define customer identity resolution. An anonymous cookie alone is insufficient to guarantee continuity across cleared cookies or devices; a verified account or other verified identifier is required.
7. Define the contract and audit evidence that forces stores to report all qualifying sales. Software cannot discover off-platform or concealed sales without seller integration, reporting duties, and audit rights.
8. Commission assessment now requires a non-null immutable attribution ID on a fulfilled order. A campaign ID alone is not proof of a valid 30-day customer attribution.

No existing order, campaign, commission, or settlement record has been backfilled or changed. These source changes remain on an unmerged feature branch; migration 042 has not been run against any persistent database. Secure referral-intake and verified customer-identity binding remain incomplete, so the end-to-end referral-to-commission journey is not yet operational.
