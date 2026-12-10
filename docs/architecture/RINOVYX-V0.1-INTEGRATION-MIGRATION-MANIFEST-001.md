# RINOVYX V0.1 — Integration Migration Manifest
**ID:** RINOVYX-V0.1-INTEGRATION-MANIFEST-001  
**Revision:** R0.1.0  
**Status:** READ-ONLY INTEGRATION MAP — NO MIGRATION EXECUTION OR MERGE APPROVAL  
**Prepared from:** exact Git tree snapshots listed below

## 1. Purpose and safety boundary

This manifest reconciles the migration namespaces and major dependency edges across the product/buyer/media, commission/settlement, and subscription workstreams. It is an integration planning artifact only.

It does not authorize renaming or renumbering migrations, rebasing feature branches, creating or applying database migrations, changing database roles or grants, running backfills, merging PRs, activating workers, connecting payment providers, releasing, or deploying.

## 2. Exact source snapshots

| Workstream | PR / branch | Inspected commit |
|---|---|---|
| Commission, daily settlement and suspension outbox | #177 / `feature/rinovyx-hybrid-revenue-architecture` | `c7f6ab093f926425d10f1df61841e370bb15dc75` |
| Buyer checkout and payment evidence | #174 / `feat/rinovyx-buyer-checkout-payments` | `4b42cd613c59662be856e33e2552d3b369a2d567` |
| Product images and buyer receipt upload | #175 / `feat/rinovyx-product-image-upload` | `5e43574f687e6316b242ee1476aa6a8e8df19432` |
| Subscription billing foundation | #180 / `feature/rinovyx-zarinpal-subscription-verification-adapter` | `f2ba7e3360e1b822ac6e84df674579c3eabe4926` |

These are source snapshots, not a claim that they share a common, merge-ready ancestry. The #174 and #175 branches are diverged; #175 must not be assumed to contain the latest #174 changes merely because it contains similarly named migration files.

## 3. Migration namespace inventory

### 3.1 Commission and settlement chain (#177)

- `030_rinovyx_daily_settlement_ledger.cjs`
- `030_rinovyx_lead_conversion_tracking.cjs`
- `031_rinovyx_settlement_idempotency_guards.cjs`
- `032_rinovyx_commission_disputes.cjs`
- `033_rinovyx_financial_adjustments.cjs`
- `034_rinovyx_store_commission_rate_rules.cjs`
- `035_rinovyx_suspension_cutoff_reference.cjs`
- `036_rinovyx_disputed_statement_amounts.cjs`
- `037_rinovyx_payment_submitter_separation.cjs`
- `038_external_identity_session_revocation_boundary.cjs`
- `039_platform_staff_authorization.cjs`
- `040_security_audit_merchant_suspension_reason.cjs`
- `041_rinovyx_order_payment_receipts.cjs`
- `042_rinovyx_commission_suspension_outbox.cjs`
- `043_rinovyx_commission_suspension_outbox_guards.cjs`
- `044_rinovyx_commission_suspension_outbox_claim_guards.cjs`
- `045_rinovyx_commission_suspension_outbox_lease_tokens.cjs`
- `046_rinovyx_commission_suspension_outbox_claim_recovery.cjs`

The two 030 files share a numeric prefix but have distinct names. The repository pins node-pg-migrate 7.6.1; the existing dependency-map review records that this version sorts equal numeric prefixes by migration name. The lexical order places daily settlement before lead conversion. This is not, by itself, proof of a duplicate migration-name collision or a broken applied database. Preserve both filenames unless a separately reviewed migration-history analysis proves a corrective change is necessary.

### 3.2 Buyer and product chain (#174 / #175)

The #174 snapshot assigns:
- 042: free product capacity
- 043: product taxonomy
- 044: commission policy
- 045: net commission basis
- 046: buyer checkout/payment evidence
- 047: buyer capability

The #175 snapshot contains the product/buyer lineage plus:
- 048: product image records
- 049: buyer receipt upload
- 050: independent finance review

These numeric assignments overlap the #177 commission chain at 042–046. The #175 branch is not a safe substitute for the exact #174 head because its ancestry is diverged. Do not combine by copying filenames or by assuming a fast-forward.

### 3.3 Subscription chain (#180)

The #180 snapshot contains:
- 030: daily settlement ledger
- 030: lead conversion tracking
- 041: order payment receipts
- 042–046: commission suspension outbox chain
- 047: subscription billing foundation

Its 047 conflicts with buyer capability in #174 and with OFG-02 financial snapshot/evidence/provenance migrations in the separate financial workstream. The #180 branch also has divergence from its declared hybrid-revenue base. Do not merge #179 and #180 as independent competing subscription implementations; #180 was previously identified as the broader candidate, but remains blocked by privilege and integration review.

## 4. Dependency graph — semantic edges, not proposed numbering

```text
Tenant / identity / store / product / customer / campaign foundations
                         |
                         v
                 Orders + order items
                         |
          +--------------+------------------+
          |                                 |
          v                                 v
 Commission assessment             Buyer checkout/payment
 + daily settlement                + buyer capability
          |                                 |
          v                                 v
 Disputes / adjustments             Product images / buyer receipt
 / rate rules / finance controls    / independent finance review
          |                                 |
          v                                 v
 Seller full-payment receipt <----- Receipt evidence boundary
          |
          v
 Commission suspension outbox
          |
          v
 Guards -> claim guards -> lease tokens -> expired-lease recovery

 Separate financial domain:
 Subscription catalog -> subscription -> invoice -> payment attempt/event
                       -> independent provider verification -> entitlement

 Separate metering domain (not present as executable migrations in reviewed baseline):
 Customer AI allowance/reservation/settlement
                       != provider usage/cost evidence/reconciliation
```

Important distinction: seller full-payment receipt is not a buyer receipt, and neither is proof of a cleared gateway payment. Customer payable amount and commission-eligible net merchandise amount must remain separate. The existing order schema and commission runtime do not yet provide the complete evidence-backed net-merchandise decomposition required for commission cutover.

## 5. Verified blockers

1. **Numeric migration collisions across workstreams:** #177 owns 042–046 for commission suspension outbox; #174 assigns the same numbers to product/buyer/taxonomy/commission-policy work. #175 adds 048–050, while #177 already owns 048+ only in separate OFG-02 work. #180 uses 047 for subscription billing. A single integration tree cannot contain these competing filenames as-is.
2. **Diverged source ancestry:** #174 and #175 are not a clean parent/child chain. #180 is also diverged from its declared base. A merge order cannot be inferred from PR titles or migration numbers.
3. **Order financial contract:** current order subtotal and total are constrained equal; separate discount, tax, shipping and other charge components are absent from the reviewed order schema. Current commission assessment uses total as its legacy basis. Do not cut over commission calculations until an evidence-backed immutable order snapshot exists.
4. **OFG-02 overlap:** OFG-02 uses 047–049 for order financial snapshots, evidence and consumer provenance. Those prefixes collide with subscription 047 and media/buyer 048–049. Its unknown-value rule remains binding: do not invent missing tax, discount, shipping or other amounts; unknown is not zero.
5. **Media and receipt trust:** the media workstream must not let the ordinary app role attest a clean scan. The current buyer receipt path trusts client-supplied clean metadata in its original form. The separate security branch adds fail-closed role revocations but intentionally leaves upload completion unavailable until an independent verifier exists.
6. **Subscription trust:** the original subscription migration grants the ordinary app role direct writes to payment verification and entitlement-bearing state. The separate subscription security branch revokes those writes and leaves tables read-only until constrained creator/verifier functions and real DB negative tests exist.
7. **Applied history unknown:** repository trees do not prove which migrations any database has applied. No production or private-demo DB was queried for this manifest.

## 6. Safe changes already committed to isolated branches

- `security/rinovyx-media-scan-fail-closed`: fail-closed app-role restrictions for product-image scan transition and buyer receipt clean-recording, with focused security tests. Latest inspected commit: `017c8596286169547396b2e58b8b0def0b90b612`.
- `security/rinovyx-subscription-db-fail-closed`: ordinary app role is read-only on subscription billing tables, with focused privilege test. Latest inspected commit: `ee42fc681c0c809063a11b9387c159322bc38dd0`.
- `fix/rinovyx-migration-check-coverage`: explicit syntax-check command includes both 030 files; a test checks that every migration file in the baseline directory is listed. Latest inspected commit: `c6015c0eac82c536d1110f18939abbc4ecb3e93a`. The check found 44 migration files in that baseline and no omissions after the fix.

These branch commits have not been merged. Their tests have not yet been confirmed by a completed CI run or a disposable PostgreSQL integration run.

## 7. Required next integration sequence

1. Freeze migration filenames and all rebases/renumbering.
2. Select an explicit integration base only after comparing the full trees and ancestry of all candidate branches.
3. Generate a machine-readable manifest containing every migration path, blob hash, source commit, semantic purpose and dependency.
4. Reconcile the buyer/product 042–050 lineage with commission/outbox 042–046 and OFG-02 047–049; reconcile subscription billing only after its security model is independently accepted.
5. Review migration runner ordering and, in a controlled disposable/non-production database, compare the applied migration ledger with the exact pinned runner's order.
6. Validate the order financial snapshot against DEC-OFG-03-01 and the approved order/receipt/commission contracts before changing commission runtime inputs.
7. Build a dedicated integration branch only after the dependency graph and migration ownership are approved.
8. Run full migration-up, migration-down/forward-correction policy checks, role/grant/RLS negative tests, tenant isolation tests, and the full application test suite on the exact integration HEAD in disposable infrastructure.
9. Keep workers, gateway callbacks, billing, commission collection, production DB, private demo DB, merge, release and deployment separately gated.

## 8. Disposition

**INTEGRATION STATUS: BLOCKED — NO MERGE ORDER APPROVED.**

The three isolated security/validation branches and this manifest are preparation work only. No schema has been applied, no migration has been renumbered, no financial/provider operation has been activated, and no PR has been merged.


## 9. CI evidence after isolated-branch validation

The three code-validation branches were added to the repository CI push filters so their commits receive the same GitHub Actions checks rather than relying on an external build status alone.

Latest validation commits:
- Media security branch: `93096469b415785e86cc74ee674d36581ba1c311`
- Subscription privilege branch: `b590508a3cf6200039fb27e39ab09cea73b2b97a`
- Migration-check coverage branch: `aee95b6480b917ad44d0fd591bc2277bc176c47c`

Observed GitHub Actions results at review time:
- All three branches: Ubuntu Node 22 and Node 24 verification jobs passed.
- All three branches: Windows Node 22 and Node 24 verification jobs passed.
- All three branches: PostgreSQL RLS Integration passed.
- All three branches: Dependency Security Audit passed.
- All three branches: Keycloak OIDC and PostgreSQL BFF Interoperability passed.
- macOS Node 22 and Node 24 matrix jobs were still queued at the last status read; therefore the full OS matrix is not yet complete.

External build check:
- The media security branch also reported a separate failed check named `Workers Builds: infinyx`, with a Cloudflare Workers build-details target.
- This is distinct from the GitHub Actions jobs listed above. Its build log was not available through the connected GitHub read interface, and no deployment result was established from that check. Treat the external build failure as unresolved; do not infer that a production deployment occurred or that a Cloudflare project was manually created.

These checks validate the tested branch snapshots only. They do not validate a combined migration chain, production database state, actual file scanning, provider payment verification, or live deployment. Integration remains blocked pending migration reconciliation and review of the external build check.
