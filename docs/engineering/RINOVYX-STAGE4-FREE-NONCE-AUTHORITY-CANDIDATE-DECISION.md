# RINOVYX Stage 4 — Free Nonce Authority Candidate Decision

**ID:** RINOVYX-DECISION-STAGE4-NONCE-FREE-001  
**Status:** CONDITIONAL NO-GO — NO FREE CANDIDATE APPROVED  
**Date:** 2026-12-07  
**Scope:** Selection of a durable, rollback-resistant authority for aggregate AES-GCM nonce and block-budget reservations.

## 1. Decision

Do not deploy or bind a free-tier provider as the production nonce-budget authority at this time.

Cloudflare SQLite-backed Durable Objects is a credible transactional counter service, but its documented point-in-time recovery can restore its SQLite state to a prior point within the last 30 days. It therefore cannot, by itself, prove monotonicity against administrative restore or rollback.

GitHub Free public-repository rulesets can protect branches against ordinary contributors, but repository administrators can edit, disable, or delete rulesets. GitHub's Git reference API supports fast-forward-only updates and conflicts, which is useful for append-only progression under normal operation, but it does not make the repository immutable against its administrators. GitHub API rate limits and secondary content-generation limits also make it unsuitable as a per-encryption synchronous counter.

A Cloudflare + GitHub hybrid remains an experimental design candidate only. No evidence currently proves a safe protocol that handles Durable Object restore, runtime restart, concurrent writers, lost GitHub responses, independent administrative control, and nonce-range reuse. Do not treat periodic asynchronous checkpoints as sufficient: a restored counter or cursor can reuse values allocated within an already-witnessed range unless the range-consumption protocol is independently proven.

## 2. Evidence-based assessment

### Cloudflare Durable Objects — SQLite backend

Strengths:
- Strongly consistent, transactional storage.
- SQLite transactions can atomically update invocation and block counters.
- Available on Workers Free with documented quotas.

Blocking limitations:
- SQLite-backed Durable Objects support PITR to a point within the previous 30 days.
- Workers Free has finite daily request, SQL read/write and storage quotas; exceeding a limit causes operations to fail.
- PITR and account-level administrative authority mean the DO database cannot serve as its own independent anti-rollback witness.

Result: acceptable as a transactional primary counter candidate, not acceptable as the sole anti-rollback authority.

### GitHub Free public repository witness

Strengths:
- Rulesets are available for public repositories on GitHub Free.
- Git reference updates can be configured as fast-forward-only; conflicting updates return a conflict rather than overwriting work.

Blocking limitations:
- Repository administrators can edit or remove rulesets.
- A witness controlled by the same administrator as the runtime or primary counter does not provide administrative independence.
- GitHub documents primary and secondary API limits, including limits on content-generating requests.
- It is not a low-latency transactional service for every encryption attempt.

Result: possible evidence/checkpoint channel under separate ownership, not a standalone online nonce allocator.

### Hybrid

A two-system design may be researched further, but must demonstrate a formally safe reservation protocol. Any range-allocation approach must prove that a crash, restore, clone, restart, concurrent writer, or ambiguous network response cannot cause reuse of any IV or accounting allocation. Unused ranges may be burned; they must never be recycled.

Result: not approved for implementation or activation until a complete protocol and provider-specific tests exist.

## 3. Mandatory selection requirements

Any future candidate must provide:
1. Linearizable/serializable atomic reservation of invocation and conservative GCM block budgets.
2. Monotonic state that cannot be silently rolled back by an administrator of the primary provider.
3. Independent witness ownership and recovery channel.
4. Safe behavior after restore, clone, failover, restart, and ambiguous write outcomes.
5. Concurrency and lost-response tests against real provider semantics.
6. Fail-closed behavior on outage, quota exhaustion, rate limiting, stale witness, and integrity uncertainty.
7. No local counter fallback and no reset of an existing key's budget.
8. A cost model that explicitly identifies any limits, billing triggers, and operational risk.

## 4. Operational consequence

Until a candidate passes:
- `MemoryNonceBudgetPort` remains an interface without a concrete provider implementation.
- Encrypted Memory writes remain disabled.
- No Cloudflare project, Worker, Durable Object namespace, GitHub witness repository, secret, token, or provider permission is created.
- No runtime wiring, migration, merge, release, or deployment is authorized by this decision.

The implementation authorization for Stage 4 code does not override these provider, account, infrastructure, or activation gates.

## 5. Next work

Continue with a provider-neutral conformance harness and threat model for rollback-safe range allocation. Reopen provider selection only when the protocol can be tested against real transactional and recovery semantics, or when an independently administered monotonic service is available within the approved cost constraint.

## 6. Sources

- Cloudflare Durable Objects SQLite storage API: https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/
- Cloudflare Durable Objects limits: https://developers.cloudflare.com/durable-objects/platform/limits/
- Cloudflare Durable Objects pricing: https://developers.cloudflare.com/durable-objects/platform/pricing/
- GitHub rulesets: https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/managing-rulesets-for-a-repository
- GitHub Git references API: https://docs.github.com/en/rest/git/refs
- GitHub REST API rate limits: https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
