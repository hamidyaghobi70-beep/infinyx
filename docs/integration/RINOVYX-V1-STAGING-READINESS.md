# RINOVYX V1 Integration Staging Record

## Purpose and safety boundary

This is an isolated integration candidate for RINOVYX V1. Its target is
`integration/rinovyx-v1-staging-20261213`, originally prepared from
`integration/rinovyx-v1-technical-candidate-20261213` at
`ca7606a86c082763a0b5fae662d2f1354ed53394`.

The combined candidate is not a release branch. It has not been merged into
the technical-candidate base, deployed, or applied to a live database. No
storage-provider credentials or bucket settings have been changed.

## Source PR snapshot

| PR | Scope | Latest source head | State |
|---|---|---|---|
| #233 | Trusted storefront attribution and tenant controls | `4b058994081bce5776215a0d9f312ca619ca9644` | Open draft |
| #234 | Seller onboarding and quickstart/help | `301722ce3d85a7e233e62f1626fc2d3911488b74` | Open draft |
| #235 | Private product image API and UI | `cda9716f731da63b441e022430ec68e3fc84614b` | Open draft |
| #237 | Marketing agent quality (includes #239) | `0503ebd8762571adf7da630603d6e39a3c238d6d` | Open draft |
| #238 | Seller panel, settings and membership authorization | `c1505614786525f28f118929606780d6a51671d3` | Open draft |

## Isolated staging history

| PR | Purpose | Result |
|---|---|---|
| #241 | Stage marketing-agent quality (#237) | Merged into isolated staging; merge commit `ccb04c98f71aad1d11fb9f7008389865b45fa903` |
| #242 | Stage trusted storefront attribution (#233) | Merged into isolated staging; merge commit `3037f81a92e15d2f6a3b35416315fdc8ac738cf4` |
| #240 | Initial staging-readiness preparation | Closed as superseded; staging branch retained, not merged into technical candidate |
| #243 | Initial private-image staging attempt | Closed as superseded by #246; source branch retained |
| #244 | Intermediate private-image candidate | Closed as superseded by #246; branch retained |
| #245 | Intermediate onboarding candidate | Closed as superseded by #246; branch retained |
| #246 | Combined V1 staging candidate | Open draft, mergeable, all checks green on tested head |

Combined candidate branch:
`integration/rinovyx-v1-staging-complete-20261214`

Tested head:
`f14c616dfc9be220333750fdbc6a60b7c99302c8`

PR:
https://github.com/hamidyaghobi70-beep/infinyx/pull/246

## Exact-head verification

All checks below completed successfully on the tested head
`f14c616dfc9be220333750fdbc6a60b7c99302c8`:

| Workflow | Run | Result |
|---|---:|---|
| CI — push | 49162744877 | Success |
| CI — pull request | 49162748369 | Success |
| Browser E2E — push | 49162744916 | Success |
| Browser E2E — pull request | 49162748371 | Success |

The CI matrix included Node 22 and 24 on Ubuntu, macOS and Windows,
PostgreSQL RLS integration, historical migration upgrade, Keycloak OIDC /
PostgreSQL BFF interoperability, and dependency security audit.

The migration ledger contains 90 current migration files. The historical
36-migration baseline upgraded to 90, and the forward-upgrade/idempotency
check passed. The PostgreSQL RLS suite and browser E2E suite passed.

## Reconciled engineering and security details

- Trusted attribution proofs remain separate from analytics consent. Seller-entered
  CRM source codes can associate a lead with a campaign for internal organization,
  but cannot elevate acquisition provenance or unlock storefront buyer contact.
- Seller-entered CRM contacts remain visible in the seller's own workspace.
  Storefront-collected buyer contact fields remain redacted unless trusted
  seller-owned acquisition provenance is verified.
- Campaign draft text accepts normalized line breaks while rejecting unsafe
  control characters; this allows the marketing agent's multi-line copy without
  weakening validation.
- Membership management requires the acting owner/admin to hold the latest
  active membership generation. A direct application-role regression test
  covers stale owner generations.
- The seller-panel integration retains the approved purple/cyan visual direction,
  seller navigation, quickstart/help, and the private product image preview flow.

## Private product image release gates

The current image implementation validates signatures, dimensions and selected
container structure but does not fully decode and re-encode uploaded content.
It must remain unavailable for broad activation until a trusted decoder /
re-encoder is implemented and malformed, oversized, polyglot and decompression
stress cases are covered.

Provider acceptance remains outstanding: verify real private-bucket PUT, HEAD,
GET and DELETE behavior; independently verify anonymous access is denied;
verify metadata and cache policy; and implement durable orphan-object
reconciliation. An operator confirmation flag is not proof of provider privacy.

## Remaining acceptance boundary

- [x] Reconcile the shared workflow, seller HTML, browser test, API test and RLS files.
- [x] Verify the 90-migration ledger and historical upgrade.
- [x] Run full CI, PostgreSQL RLS, OIDC/BFF, dependency audit and browser E2E on
      the exact combined candidate head.
- [ ] Founder review and explicit approval to merge #246 into the isolated
      staging branch.
- [ ] Separate explicit approval before merging into the technical candidate,
      running any live migration, configuring production storage, or deploying.

No feature PR has been merged into the technical-candidate base. No live
database migration, production storage configuration, or release deployment
has occurred.
