# RINOVYX V1 Integration Staging Record

## Purpose and safety boundary

This branch is an isolated integration-preparation workspace created from
`integration/rinovyx-v1-technical-candidate-20261213` at
`ca7606a86c082763a0b5fae662d2f1354ed53394`.

It does not merge, close, retarget, or rewrite any feature PR. It is not a
release branch. Do not deploy it or apply migrations to a live database.
Feature PRs remain the authoritative sources until their owners approve
integration and the combined candidate passes its own CI and security review.

## Source PR snapshot

| PR | Scope | Head SHA at preparation | Integration note |
|---|---|---|---|
| #233 | Trusted storefront attribution and tenant controls | `07bb1e76d4ef68c037cea16157347be632e5378a` | First backend/migration layer |
| #234 | Seller onboarding and quickstart | `301722ce3d85a7e233e62f1626fc2d3911488b74` | Seller-facing onboarding |
| #235 | Private product image API and UI | `cda9716f731da63b441e022430ec68e3fc84614b` | Depends on private object storage gates |
| #238 | Seller panel, settings and membership authorization | `b0db24d8e4d69d1eee010be0dc34d6893ccd7c7e` | Must follow #233 migration semantics |
| #237 | Marketing agent quality | `0503ebd8762571adf7da630603d6e39a3c238d6d` | Separate workstream; contains merged #239 |

All five PRs were open and draft at the time this record was created. Their
heads are snapshots, not immutable guarantees; refresh each PR head before
any integration operation.

## Recommended integration order

1. #233 — trusted storefront attribution and tenant foundation.
2. #234 — seller onboarding and quickstart.
3. #235 — private product image API and UI, retaining fail-closed storage.
4. #238 — seller panel completion and latest-generation membership guards.
5. #237 — marketing agent quality, independently validated against the
   integrated seller/product contracts.

Do not use a blind merge or squash sequence. Reconcile overlapping files and
migration semantics first, then build a combined candidate and run the complete
test matrix against that exact candidate SHA.

## Known overlaps and reconciliation requirements

- #233 and #238 both change tenant authorization and membership lifecycle
  code. #238 now routes membership lifecycle locking through
  `infinyx_lock_managed_tenant_membership`; migration 094 conditionally revokes
  the obsolete migration-086 lookup when present. Confirm this exact function
  contract against the latest #233 head before combining.
- #234, #235 and #238 all change `public/index.html`. Preserve the onboarding
  and help behavior once, add the private image upload/preview controls once,
  and retain all associated browser tests and accessibility behavior.
- #233, #235 and #238 contribute database migrations. Expected combined
  migration ledger: 90 files, with prefixes 084–094 represented once and the
  existing 090 migration retained. This is a planning expectation to verify
  against the actual merged tree, not a substitute for running
  `npm run db:migrate:check` and the full historical-upgrade tests.
- #237 is a separate marketing-agent line. #239 is already merged into #237;
  do not replay or duplicate its changes.

## Private product image release gates

The image implementation currently checks signatures, dimensions and selected
container structure but does not fully decode and re-encode uploaded content.
It must remain unavailable for broad activation until a trusted decoder /
re-encoder is implemented and malformed, oversized, polyglot and decompression
stress cases are covered.

Provider acceptance is also outstanding: test real private-bucket PUT, HEAD,
GET and DELETE behavior; independently verify anonymous access is denied;
verify metadata and cache policy; and implement durable orphan-object
reconciliation. The operator confirmation flag is not proof of provider
privacy. Never place storage credentials in source control or client code.

## Combined candidate acceptance checklist

- [ ] Refresh source PR heads and re-run their CI status checks.
- [ ] Resolve tenant authorization overlap; verify stale membership generations
      cannot authorize reads, writes or membership management.
- [ ] Resolve the shared seller-panel HTML and browser-test overlap.
- [ ] Verify unique migration prefixes and the expected combined migration
      count of 90.
- [ ] Run clean install, typecheck, build, complete Vitest suite, PostgreSQL/RLS,
      historical migration upgrade, browser E2E, OIDC/BFF and dependency audit.
- [ ] Run security review of object storage, image decoding, tenant isolation,
      CSRF, caching, response headers and orphan cleanup.
- [ ] Verify all results against the exact combined candidate SHA.
- [ ] Obtain explicit approval before merging feature PRs or deploying.

## Current status

Preparation only. No feature PR was merged by this staging record, no live
database was migrated, no provider credentials or bucket settings were changed,
and no release was deployed.
