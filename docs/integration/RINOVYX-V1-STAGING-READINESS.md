# RINOVYX V1 Integration Staging Record

## Purpose and safety boundary

This branch is an isolated integration-preparation workspace created from
`integration/rinovyx-v1-technical-candidate-20261213` at
`ca7606a86c082763a0b5fae662d2f1354ed53394`.

It is not a release branch. Do not deploy it or apply migrations to a live
database. Feature PRs remain open as authoritative sources; only their changes
have been merged into this isolated staging branch through dedicated staging
PRs. No feature PR has been merged into the technical candidate base.

## Source PR snapshot

| PR | Scope | Head SHA at preparation | Integration note |
|---|---|---|---|
| #233 | Trusted storefront attribution and tenant controls | `07bb1e76d4ef68c037cea16157347be632e5378a` | Staged in #242 |
| #234 | Seller onboarding and quickstart | `301722ce3d85a7e233e62f1626fc2d3911488b74` | Not yet staged |
| #235 | Private product image API and UI | `cda9716f731da63b441e022430ec68e3fc84614b` | Staging PR #243 blocked by merge conflict |
| #238 | Seller panel, settings and membership authorization | `b0db24d8e4d69d1eee010be0dc34d6893ccd7c7e` | Must follow #233 migration semantics |
| #237 | Marketing agent quality | `0503ebd8762571adf7da630603d6e39a3c238d6d` | Staged in #241; contains merged #239 |

## Staging branch integration ledger

| Staging PR | Source | Result |
|---|---|---|
| #241 | #237 marketing agent quality | Merged into staging; merge commit `ccb04c98f71aad1d11fb9f7008389865b45fa903` |
| #242 | #233 trusted storefront attribution | Merged into staging; merge commit `3037f81a92e15d2f6a3b35416315fdc8ac738cf4` |
| #243 | #235 private product images | Open draft; GitHub reports merge conflict; not merged |

Source-head validation observed:
- #233: CI and Browser E2E succeeded on source head `07bb1e76d4ef68c037cea16157347be632e5378a`.
- #237: Marketing Agent Quality succeeded on source head `0503ebd8762571adf7da630603d6e39a3c238d6d`.
- #234, #235 and #238 had previously recorded green checks at their listed source heads; refresh before further integration.
- The staging merge commits did not report new push-triggered workflow runs through the connector. Do not describe the combined staging branch as fully CI-verified until its full test matrix runs on its exact current SHA.

## Recommended remaining integration order

1. #235 — resolve shared CI/browser workflow and PostgreSQL RLS test conflicts against staged #233, then validate the exact merged tree.
2. #234 — reconcile seller onboarding with the eventual single seller-panel HTML.
3. #238 — integrate latest-generation membership authorization after confirming its migration 094 behavior against staged #233.
4. Re-run the full acceptance matrix against the final combined staging SHA.

Do not use a blind merge or squash sequence. Reconcile overlapping files and
migration semantics first.

## Known overlaps and reconciliation requirements

- #233 and #238 both change tenant authorization and membership lifecycle
  code. #238 now routes membership lifecycle locking through
  `infinyx_lock_managed_tenant_membership`; migration 094 conditionally revokes
  the obsolete migration-086 lookup when present. Confirm this exact function
  contract against the latest #233 head before combining.
- #234, #235 and #238 all change `public/index.html`. Preserve the onboarding
  and help behavior once, add the private image upload/preview controls once,
  and retain all associated browser tests and accessibility behavior.
- #233 and #235 both change `.github/workflows/ci.yml`,
  `.github/workflows/rinovyx-browser-e2e.yml`, and
  `test/security/postgres-rls.integration.test.ts`. Staging PR #243 is
  currently reported non-mergeable. Reconcile the branch filters and migration
  ledger expectations in the workflow files, and preserve both sets of RLS
  assertions; do not choose one branch's whole file and silently drop the
  other's tests.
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
- [ ] Resolve CI/browser workflow and PostgreSQL RLS overlaps from #233/#235.
- [ ] Resolve the shared seller-panel HTML and browser-test overlap.
- [ ] Verify unique migration prefixes and the expected combined migration
      count of 90.
- [ ] Run clean install, typecheck, build, complete Vitest suite, PostgreSQL/RLS,
      historical migration upgrade, browser E2E, OIDC/BFF and dependency audit.
- [ ] Run security review of object storage, image decoding, tenant isolation,
      CSRF, caching, response headers and orphan cleanup.
- [ ] Verify all results against the exact combined candidate SHA.
- [ ] Obtain explicit approval before merging feature PRs into the technical
      candidate or deploying.

## Current status

Two independent feature workstreams (#237 and #233) are present in the isolated
staging branch. Private product images (#235) are not yet integrated because
GitHub reports file conflicts that require deliberate reconciliation. Seller
onboarding (#234) and completed seller panel (#238) are also not yet integrated.
No feature PR has been merged into the technical candidate base, no live
database was migrated, no provider credentials or bucket settings were changed,
and no release was deployed.
