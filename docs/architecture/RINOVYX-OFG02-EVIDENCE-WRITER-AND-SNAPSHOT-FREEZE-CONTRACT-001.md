# RINOVYX OFG-02 — Evidence Writer and Snapshot Freeze Contract

**Status:** DESIGN CONTRACT ONLY — NOT IMPLEMENTED, NOT APPROVED FOR MERGE  
**Date:** 2026-12-10  
**Applies to:** OFG-01 migrations 047 and OFG-02 migrations 048–049  
**Related review:** `RINOVYX-OFG-01-02-EVIDENCE-INTEGRITY-REVIEW-001.md`

## 1. Objective

Close two confirmed integrity gaps before OFG-02 can authorize order confirmation, receipt matching, or commission assessment:

1. Prevent the ordinary application database role from manufacturing financial evidence that is internally consistent but not independently authenticated.
2. Freeze the exact order-item set as soon as a financial snapshot is accepted, so a draft order cannot be changed while retaining a stale immutable snapshot.

This contract defines required behavior and proof obligations. It does not prescribe an executable migration sequence, modify existing migrations, or authorize database access.

## 2. Evidence writer trust boundary

### 2.1 Principals and responsibilities

| Principal | Allowed responsibility | Must not be able to do |
|---|---|---|
| `infinyx_app` | Read permitted tenant evidence; request a calculation/evidence operation through a narrowly scoped interface | Direct INSERT/UPDATE/DELETE/TRUNCATE on OFG-02 evidence tables; create or approve its own verification attestation |
| Calculation service | Compute deterministic allocations and assemble a candidate evidence package | Assert source facts (discount eligibility, tax, shipping, fees, or a zero amount) without an authenticated source result |
| Independent evidence verifier | Authenticate source records/policies and issue a tenant/order/snapshot-bound attestation | Change order totals, create a receipt, assess commission, or activate payment/subscription state |
| Database-owned evidence writer | Validate verifier attestation and write the complete evidence package plus snapshot header atomically | Accept unsigned, expired, replayed, cross-tenant, cross-order, or mismatched-version evidence |
| Migration/table owner | Own schema and controlled routines | Be used by runtime requests or application connection pools |

The verifier must be a separate trust principal from the ordinary application/calculation service. Merely moving INSERT into a SECURITY DEFINER function is insufficient if the caller can supply arbitrary evidence and invoke that function without independent verification.

### 2.2 Required attestation binding

An accepted attestation must cryptographically and unambiguously bind at least:

- tenant ID and order ID;
- unique snapshot/request ID and one-time nonce;
- canonical digest of the exact order-item set, including item IDs, quantities, unit prices, currency and exponent;
- canonical digest of the complete candidate evidence package and calculated output;
- calculation version, policy versions and allocation algorithm versions;
- explicit source status for each discount/tax/shipping/other component, preserving UNKNOWN as unknown and distinguishing it from verified zero and not-applicable;
- verifier identity/key ID, issue time and expiry;
- intended operation and schema/contract version.

The canonical serialization and digest algorithm must be versioned, deterministic, length/encoding safe, and covered by cross-language test vectors. A digest alone is not proof of truth; it must be authenticated by the independent verifier's signing key or an equivalent non-forgeable service identity.

### 2.3 Database acceptance rules

The database write boundary must:

1. Verify the attestation using a key or verification mechanism unavailable to `infinyx_app` and the calculation service.
2. Confirm tenant, order, nonce, expiry, request ID, item digest, evidence digest, calculation version and policy versions all match the submitted package and current locked order state.
3. Consume the nonce exactly once in the same transaction as evidence and snapshot insertion. A replay or duplicate request must fail closed or return the exact prior idempotent result without creating another snapshot.
4. Insert all five evidence groups and the immutable snapshot header in one transaction, with child rows first and header last, preserving the existing deferred-FK/BEFORE INSERT contract.
5. Set the snapshot completeness state only after every required evidence group has been independently authenticated and reconciled.
6. Reject missing/unknown source facts when the requested operation requires them. Never coerce UNKNOWN to zero.
7. Keep receipt and commission routines separate from the evidence writer; a valid evidence attestation alone must not record payment or calculate/settle commission.

### 2.4 Privileges

Required end state, to be proven from PostgreSQL catalogs after migration:

- `infinyx_app`: SELECT only as policy permits; no direct DML, TRUNCATE, REFERENCES, TRIGGER, ownership, role membership, or ability to SET ROLE into writer/verifier/owner principals on any OFG-02 evidence table.
- Writer/verifier principals: NOLOGIN, NOBYPASSRLS, non-owner roles with only the minimum grants needed by fixed, audited routines.
- Runtime may invoke only a narrow routine with a fixed `search_path`, strict argument validation, tenant-context enforcement, and explicit ownership by a non-login role.
- No runtime role may change function definitions, disable triggers/constraints, set replication role, bypass RLS, or obtain membership in owner/writer roles.
- Any SECURITY DEFINER routine must have a fixed safe `search_path`, reviewed owner, revoked PUBLIC execute, explicit EXECUTE grants, and negative privilege tests.

A signed attestation must not be replaced by a caller-provided boolean such as `verified=true`, an arbitrary non-empty `evidence_ref`, a caller-supplied key ID without signature verification, or an untrusted database session variable.

## 3. Snapshot creation freezes order items

### 3.1 Required invariant

For an order, once a financial snapshot header exists, its order-item set and all financially relevant item fields are immutable. This applies even while the order status remains `draft`.

### 3.2 Locking and guard behavior

The order-item mutation guard and snapshot writer must serialize through the same parent `orders` row lock:

1. Every order-item INSERT, UPDATE, or DELETE locks the parent order row with `FOR UPDATE`.
2. After acquiring that lock, the item guard checks whether a financial snapshot already exists for the same tenant/order.
3. If a snapshot exists, reject the mutation regardless of draft/confirmed status.
4. Snapshot creation locks the same parent order row before calculating or accepting the canonical item-set digest and before inserting evidence/header.
5. Because both paths use the same lock, a concurrent item mutation either completes before snapshot validation (and is included in the accepted digest) or waits and is rejected after snapshot creation. No mutation may slip between accepted snapshot evidence and the immutable header.
6. Confirmation locks the order row and requires exactly one valid snapshot. It must verify the snapshot is bound to the frozen order-item set and that its currency, exponent and subtotal remain consistent.

The exact trigger ordering, FK behavior and transaction isolation assumptions must be validated against the repository's pinned PostgreSQL version. The lock protocol must be used by every item mutation path, including bulk operations and administrative routines.

### 3.3 Confirmation and lifecycle

- Snapshot creation does not itself confirm the order.
- A snapshot is immutable and unique per tenant/order under the current contract.
- Once a snapshot exists, item changes are rejected. If a buyer or seller needs to change an order, the system must use a separately designed cancellation/replacement-order flow; it must not mutate the financial evidence in place.
- A confirmation failure must roll back the status transition and preserve the order/snapshot state.
- Do not permit a second snapshot to silently replace the first one.

## 4. Required PostgreSQL negative and concurrency tests

Tests must execute against a disposable PostgreSQL database assembled from the selected canonical migration lineage, with the actual runtime role and production-equivalent role grants. Unit tests or mocked repositories are insufficient.

### 4.1 Evidence authenticity and privileges

- Ordinary `infinyx_app` direct INSERT into each of the five evidence tables is denied.
- Ordinary app cannot UPDATE, DELETE, TRUNCATE, ALTER, disable triggers, SET ROLE, or call verifier-only routines.
- Arbitrary `evidence_ref`, `KNOWN_ZERO`, `NOT_APPLICABLE`, discount policy/version, or caller-supplied `verified` flag without a valid signature is rejected.
- Valid signature with altered tenant/order/request ID/item digest/evidence digest/calculation version/policy version is rejected.
- Expired, unknown-key, malformed, wrong-purpose, revoked-key and invalid-signature attestations are rejected.
- A valid attestation succeeds once; duplicate nonce/replay cannot create a second snapshot or evidence set.
- Cross-tenant and cross-order replay attempts fail even when UUIDs are known.
- Key rotation accepts the explicitly supported overlap window and rejects retired keys after the defined cutoff.
- App cannot read signing material or verification secrets from SQL, settings, logs, error messages or routine metadata.

### 4.2 Snapshot freeze

- After snapshot header exists, item INSERT, UPDATE and DELETE fail while order remains draft.
- The same operations fail after confirmation.
- Item mutation that obtains the parent lock first completes before snapshot acceptance and its exact resulting item set is what the verifier attests.
- Snapshot creation that obtains the parent lock first completes; waiting item mutation then fails after seeing the snapshot.
- Concurrent confirmation cannot proceed on a partial evidence package.
- A failed evidence insert rolls back all evidence rows, nonce consumption and snapshot header.
- A failed confirmation leaves the order draft and does not weaken snapshot/item immutability.
- Bulk item mutation and all administrative mutation paths obey the same lock/freeze invariant.

### 4.3 Consumer integrity

- Receipt insert requires a snapshot belonging to the same tenant/order and exact payable/currency/version match.
- OFG-02 commission assessment requires COMPLETE snapshot, matching receipt for the same snapshot, and exact item-level net-merchandise reconciliation.
- Legacy subtotal-only behavior remains limited to its existing meaning; it does not acquire invented tax/discount/shipping semantics.
- Historical receipt/assessment rows retain documented compatibility without allowing new records to bypass current evidence rules.

## 5. Operational and audit requirements

- Signing keys are held outside the application database and outside ordinary app configuration/logging; rotation, revocation and incident response are documented.
- Every attestation and evidence write has a correlation ID and immutable audit record without exposing secrets or unnecessary personal data.
- Monitoring detects repeated invalid signatures, nonce replays, cross-tenant attempts and privilege-denied DML.
- Failure is closed: unavailable verifier, missing evidence, uncertain source, invalid signature, stale digest or unavailable key means no COMPLETE snapshot and no downstream receipt/commission eligibility.
- No live payment, tax, shipping, discount, receipt or commission action is part of this contract.

## 6. Implementation sequencing after approval

1. Finalize canonical payload format and verifier key lifecycle.
2. Implement a disposable-database proof of the role model and attestation validation; do not alter current migration numbering.
3. Implement and test the shared parent-order lock plus snapshot-existence guard.
4. Add transaction/race and role-negative integration tests.
5. Reconcile the changed receipt/commission triggers with the selected hybrid settlement lineage.
6. Only after the full migration lineage is canonical, prepare a separate implementation PR and request review. No merge or database execution is implied by this document.

## 7. Explicit non-authorization

This contract does not authorize:
- editing or executing migrations 047–049;
- applying any migration to a connected database;
- enabling receipts, commission assessment, checkout, payment, subscription or settlement;
- provisioning keys, external verifier infrastructure, paid services or provider accounts;
- merging PRs, deploying services, or changing production/demo configuration.

**Decision gate:** financial integration remains blocked until the trust boundary, snapshot freeze, transaction atomicity, consumer-trigger reconciliation and all required PostgreSQL tests are demonstrated on the exact selected lineage.
