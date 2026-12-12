# RINOVYX V1.0 — Pilot Product Entitlement Implementation

Status: implemented on an isolated development branch; not merged, deployed, or activated.

## Policy

- The first 10 stores explicitly admitted to the V1.0 pilot may have at most 20 active products each.
- Every store not explicitly included in the pilot allowlist retains the ordinary Free limit of 3 active products.
- Archiving frees an active slot. Restoring an archived product consumes a slot and is rejected when the store is already at its limit.
- Product edits do not consume another slot.
- The allowlist is server-side configuration only; request bodies, query parameters, browser state, and store-editable profile fields cannot grant pilot capacity.
- The allowlist parser fails closed: malformed, duplicate, empty, or more-than-10 entries grant no pilot entitlements.

## Runtime configuration

The application reads `RINOVYX_PILOT_STORE_IDS` as a comma-separated list of up to 10 exact tenant IDs. The variable is intentionally not set by this change. Until an authorized operator supplies the accepted pilot tenant IDs in the service's trusted environment, all stores remain on the 3-product default.

Do not populate this variable from browser input or seller-controlled data. Add a store only after it has been formally accepted into the pilot and its tenant ID has been verified. A change to this service configuration and any deployment remain separately approval-gated.

## Enforcement

The authenticated store API enforces the entitlement in the database transaction:
1. Lock the tenant row before counting or changing active products.
2. Count only rows with `archived_at IS NULL`.
3. Reject product creation at the configured limit.
4. Apply the same limit to restoration of archived products.
5. Record a security audit event for capacity-denied attempts.

The tenant-row lock serializes product creation and restoration for one tenant, preventing concurrent requests from racing past the cap. The existing tenant authorization and RLS boundary remains in force.

## Verification required

- Unit tests cover the allowlist parser, the exact ten-store ceiling, default capacity, malformed configuration and non-matching IDs.
- Exact-head CI must pass, including TypeScript build and API tests.
- Add or retain PostgreSQL integration coverage for concurrent create/restore requests before pilot activation.
- Confirm the configured IDs correspond to the first ten accepted pilot stores.
- No migration is introduced by this change. Persistent cohort enrollment and immutable admin audit history remain a later hardening requirement if pilot membership must be changed dynamically through the product UI.

## Not authorized by this implementation

This change does not set the Render environment variable, deploy, merge, alter a production database, enable payment or activate the pilot.
