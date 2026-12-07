# RINOVYX Stage 4 — Provider Contract and Permission Feasibility Review

- Document ID: `RINOVYX-REVIEW-STAGE4-PROVIDER-FEASIBILITY-001`
- Date: 2026-12-07
- Status: DOCUMENTATION-ONLY / CONDITIONAL / NOT AN OPERATIONAL APPROVAL
- Scope: Cloudflare Workers Free + SQLite-backed Durable Objects; GitHub Free public-repository rulesets/protected branches; separation-of-duties implications.
- Explicit exclusions: no account inspection beyond previously established repository metadata; no provider connection, project/namespace creation, ruleset change, credential/key operation, code, test, migration, runtime wiring, restore, merge, release, or deployment.

## 1. Executive conclusion

The proposed zero-cost topology remains a conditional candidate, not an approved production control plane.

1. Cloudflare Workers Free and SQLite-backed Durable Objects provide a plausible low-cost transactional recovery-control service within published quotas.
2. Durable Objects point-in-time recovery can restore embedded SQLite state to a point in the previous 30 days. Therefore, a Durable Object ledger alone cannot prove that its own generation history has not been rolled back. It must not be described as an independent anti-rollback witness.
3. GitHub Free supports rulesets and protected branches for public repositories. However, repository administrators can manage rulesets and eligible roles may have bypass permissions. A GitHub witness is only independent if its repository ownership, administrator/bypass authority, and recovery custodian are outside the runtime operator's control.
4. The existing RINOVYX repository was previously verified public and administrable by the connected owner account. It is not, on current evidence, an independent witness domain.
5. The local file-backed SQLite Memory store remains separate from the remote recovery-control ledger and GitHub witness. Cloudflare Durable Objects are not a replacement for Node.js `node:sqlite` or the local MemoryPort adapter.
6. No provider topology can be declared operationally feasible until an independent custodian, separate administrative ownership, key custody, and exact recovery contracts are defined.

## 2. Cloudflare contract and limits

Official documentation reviewed:
- Workers limits: https://developers.cloudflare.com/workers/platform/limits/
- Durable Objects limits: https://developers.cloudflare.com/durable-objects/platform/limits/
- SQLite-backed Durable Object storage and PITR: https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/
- Workers pricing: https://developers.cloudflare.com/workers/platform/pricing/

Published Workers Free limits include 100,000 requests/day, 10 ms CPU time for ordinary Worker invocations, 128 MB memory, 50 subrequests per request, and 100 Workers per account. Durable Objects have their own documented limits; the SQLite-backed DO limits include 5 GB storage per Free account, 5 million SQL rows read/day, and 100,000 rows written/day. The DO limits page documents a 30-second default CPU limit per DO request, subject to the applicable platform rules. These limits must not be collapsed into one generic CPU figure; the exact deployed call path must be measured and checked against both applicable limit sets before implementation.

SQLite-backed Durable Objects provide transactional/strongly consistent storage and PITR for embedded SQLite state to any point in the past 30 days. This is a recovery feature, not an anti-rollback guarantee. A restored ledger can be older than a previously observed generation. If a Durable Object is used for the recovery-control ledger, an independent monotonic witness must detect stale restoration before writes are re-enabled.

Free quota exhaustion and service unavailability must fail closed: do not skip witness checks, fall back to a local counter, reset nonce accounting, or continue writes on stale state. Enter LOCKED/HOLD until independent state and key/nonce budgets are reconciled.

No RINOVYX Cloudflare project, Worker, Durable Object class, namespace, secret, or resource exists on the evidence currently available. The user's statement that no RINOVYX project exists remains authoritative. This review does not create one.

## 3. GitHub Free contract and limits

Official documentation reviewed:
- Ruleset availability and controls: https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets
- Creating rulesets and bypass permissions: https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/creating-rulesets-for-a-repository
- Branch protection: https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/managing-a-branch-protection-rule

GitHub Free supports repository rulesets and protected branches on public repositories. Rulesets can restrict creation, updates, and deletion, and can define bypass actors. Repository administrators (and other eligible privileged roles) can administer rulesets; therefore, these controls are not immutable against an administrator or account compromise.

The existing repository is public and the connected owner account has administrative/push authority according to the previously recorded repository metadata. This repository cannot be treated as an independent witness against actions by that same owner account. A separate repository alone is insufficient if the same person/account retains administrative and bypass control.

A viable future GitHub witness requires:
- a separately owned public repository or organization controlled by the appointed independent custodian;
- runtime operator and deployment identities have no admin, maintain, ruleset-edit, delete, or bypass authority there;
- narrowly scoped write capability for the witness publisher, without authority to weaken protection;
- protected default witness branch/tag with deletion and force-update restrictions where supported;
- two-person approval for exceptional bypass/recovery;
- externally retained evidence of ruleset state, administrators, bypass actors, and witness freshness;
- explicit treatment of GitHub outage, delayed publication, ambiguous write outcome, account recovery, and repository transfer as LOCKED conditions.

These are design requirements only. No repository, organization, ruleset, collaborator, token, or permission has been created or changed.

## 4. Required trust-domain separation

The proposed topology has three distinct data/control layers:

| Layer | Intended role | Must not control |
|---|---|---|
| Local SQLite Memory store | Encrypted operational memory behind MemoryPort | Audit database, remote witness, key custody |
| Cloudflare recovery-control service | Transactional recovery ledger and service-side coordination | Independent witness administration, encryption/index keys |
| GitHub witness domain | Independently administered recovery-generation commitments | Runtime deployment, Memory database, key material |

The Independent Recovery Custodian must control or co-control the witness domain independently of the routine Runtime Operator. The Key Custodian must remain separate from runtime database access. The same human must not hold all runtime, witness, and key privileges. Two-person approvals remain required for restore/clone/rollback, witness bypass, key rotation/revocation, and re-enabling writes after uncertain recovery state.

A distinct username, API token, or repository is not sufficient proof of independence if one person controls all underlying accounts or recovery channels.

## 5. Atomic nonce accounting and anti-rollback requirements

Cloudflare transactional storage may implement a centralized reservation/ledger operation, but the following properties remain mandatory:
- reserve the nonce/key usage budget before encryption;
- a failed or ambiguous downstream write still consumes the reservation;
- reservations are globally serialized across all writers and instances;
- no local fallback or reset after timeout, quota exhaustion, restore, clone, or uncertain response;
- compare the recovery-control generation against an independently administered witness before accepting writes;
- if the witness is unavailable, stale, ahead, or ambiguous, lock writes;
- after uncertain rollback or lost monotonic state, rotate to a fresh key under approved recovery procedure before writes resume;
- numeric per-key invocation and aggregate block ceilings remain subject to independent cryptographic review.

A GitHub commit is an asynchronous, low-frequency commitment channel, not a transactional per-encryption nonce allocator. It must not be placed in the synchronous hot path for every Memory write. The precise witness cadence and maximum un-witnessed exposure require a separately approved threat model and design.

## 6. Feasibility matrix

| Requirement | Cloudflare Free | GitHub Free witness | Current outcome |
|---|---|---|---|
| Zero subscription cost at stated quotas | Yes, subject to published free limits | Yes for public-repository rulesets | Conditional |
| Transactional storage | Yes, SQLite-backed DO | Not a transactional database | Split responsibility |
| Independent anti-rollback | No, PITR can restore prior state | Conditional on independent ownership and protected administration | Not established |
| Admin separation from runtime | Not established; account/role topology pending | Not established; custodian and separate ownership pending | BLOCKED |
| External key custody | Not established by this review | Not a key-management service | BLOCKED |
| Global atomic nonce reservations | Technically plausible in a single DO ledger; exact implementation and limits unverified | Not suitable for hot-path reservations | NOT VALIDATED |
| Outage/quota fail-closed behavior | Must be implemented and tested | Must be specified and tested | NOT VALIDATED |
| Restore/recovery drill | Not executed | Not executed | NOT VALIDATED |

## 7. Decisions and open gates

Confirmed for documentation:
- Keep Cloudflare Workers Free + SQLite-backed Durable Objects as a conditional recovery-control candidate only.
- Keep GitHub Free as a conditional witness candidate only, not as an active anti-rollback control.
- Preserve the local SQLite Memory store as a separate layer.
- Any provider outage, quota exhaustion, PITR/restore uncertainty, stale or unavailable witness, or ambiguous control-plane response must lock writes.
- Do not use the existing owner-administered RINOVYX repository as an independent witness against that same owner.

Still pending:
1. Founder appointment/confirmation of a named Independent Recovery Custodian.
2. Identification of a separate GitHub owner/organization and administrative recovery channel controlled independently by that custodian.
3. Host topology and host-managed key custody/recovery contract.
4. Concrete service identity, filesystem path, and deployment ownership for the local Memory store.
5. Numeric nonce invocation/block budgets and independent cryptographic review.
6. A threat-model decision for witness publication cadence and maximum un-witnessed generation exposure.
7. Provider-specific restore, account recovery, quota exhaustion, and outage runbooks.
8. Execution of the role-based tabletop and technical recovery drills after prerequisites are met.

## 8. Authorization boundary

This document is a provider-contract feasibility review only. It does not approve provider selection for production, appoint a custodian, create or connect accounts, configure rulesets, create cloud resources, provision secrets/keys, execute recovery, or authorize implementation.

WP3 implementation remains NOT AUTHORIZED. Code, tests, migration, runtime wiring, provider connection/configuration, restore, merge, release, and deployment remain HOLD pending explicit Founder authorization and closure of the listed gates.

## 9. Official source notes

The published limits and capabilities above were checked against Cloudflare and GitHub documentation on 2026-12-07. Re-check the live provider contract, pricing, quota behavior, and plan eligibility immediately before any implementation decision because free-tier terms can change.
