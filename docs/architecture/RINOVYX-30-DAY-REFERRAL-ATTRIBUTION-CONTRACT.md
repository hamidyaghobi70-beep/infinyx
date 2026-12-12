# RINOVYX 30-Day Referral Attribution Contract

**Status:** domain implementation draft; no database migration or runtime enforcement has been activated.

## Founder policy

- A customer is attributable to a store for 30 elapsed days from a server-verified, valid referral.
- An order is eligible only when its authoritative server creation timestamp is at or after the referral timestamp and strictly before expiry.
- The exact expiry instant is outside the window.
- A repeat click, visit, cookie refresh, or device change does not extend or restart the window.
- A new, independently verified referral may create a new immutable attribution record. It must not overwrite the prior record or retroactively change orders.
- If an eligible order is created within the window, later fulfillment, payment confirmation, delivery, or settlement after expiry does not remove its attribution.
- Draft orders must not qualify merely because a draft row exists. The eventual integration must select and freeze the authoritative valid-order timestamp under an explicit lifecycle rule.

## Domain primitive delivered

The TypeScript module fixes the window at 30 x 24 hours, validates timestamps, excludes the exact expiry instant, and creates an immutable order provenance snapshot. Unit tests cover the boundaries, a new referral, and invalid inputs.

## Required persistence and API work before activation

1. Add a tenant-scoped, append-only attribution table keyed by attribution ID, with unique referral event identity and verified customer identity.
2. Persist the server timestamp and computed expiry; do not accept either from a client.
3. Add an immutable order attribution snapshot (attribution ID, customer, referral, referred-at, expiry, and qualifying order timestamp).
4. In one transaction, lock/resolve the customer’s applicable active attribution, validate the order timestamp, and snapshot attribution. Repeated clicks must not update expiry.
5. Enforce tenant isolation with FORCE RLS and least-privilege grants. Test concurrent referral/order races and idempotent referral replay.
6. Define customer identity resolution. An anonymous cookie alone is insufficient to guarantee continuity across cleared cookies or devices; a verified account or other verified identifier is required.
7. Define the contract and audit evidence that forces stores to report all qualifying sales. Software cannot discover off-platform or concealed sales without seller integration, reporting duties, and audit rights.
8. Connect commission assessment to the immutable order snapshot. A campaign ID alone is not proof of a valid 30-day customer attribution.

No existing order, campaign, commission, or settlement record is backfilled or changed by this draft. The module does not itself create database records or make a sale commission-eligible.
