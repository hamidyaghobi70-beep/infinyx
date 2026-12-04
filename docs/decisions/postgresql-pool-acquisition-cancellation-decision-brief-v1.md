# Decision Brief — Cancellation While Waiting for a Pool Connection

> **FOUNDER-APPROVED POLICY — IMPLEMENTATION NOT AUTHORIZED**
>
> The Founder selected Option A on 2026-12-04. Approval is limited to pool-acquisition cancellation semantics; it does not select a driver or authorize production implementation.

- Document ID: `DEC-PG-POOL-ABORT-001`
- Version: 1.3
- Status: `FOUNDER-APPROVED POLICY — IMPLEMENTATION NOT AUTHORIZED`
- Related: `ARC-ACCESS-001`; `ARC-PG-CANCEL-001`; `RPT-PG-CANCEL-CANDIDATES-001`

## 1. Why this decision is separate

The current access contract requires caller cancellation to propagate through the Resolver and host-directory adapter. It also says work should stop where possible, and a late mapping must not be used after cancellation. It does not currently specify whether a request waiting in a database Pool's acquisition queue must be rejected immediately when its AbortSignal fires.

The Stage 4 evidence distinguishes two properties:

1. **Safety invariant:** after cancellation, queued SQL must never execute.
2. **Responsiveness/resource invariant:** the waiting acquisition operation itself should settle promptly and release its queue slot/resources.

Both candidates passed the tested safety invariant. For PostgreJS 3.17.1, the queued operation rejected only after pool capacity was released; its documented `Pool.acquire()` API does not expose a direct AbortSignal for acquisition-queue cancellation. Therefore the test does not prove prompt removal of the waiter.

## 2. Decision options

### Option A — Immediate acquisition cancellation is mandatory

Policy:
- An AbortSignal must promptly remove/reject a request waiting for a Pool connection.
- The queued SQL must never execute after cancellation.
- No undocumented driver internals or unsafe queue manipulation may be used to simulate this behavior.
- A candidate without a supported, verified way to cancel acquisition is ineligible unless a separately reviewed adapter-level queue mechanism is designed and tested.

Effect on current evidence:
- Postgres.js 4.2.0: tested queue-abort behavior passed; exact prompt-settlement semantics should still be confirmed explicitly before claiming full compliance.
- PostgreJS 3.17.1: does not currently demonstrate this requirement through its documented acquisition API; treat as not meeting the gate pending a supported solution.

### Option B — No-execution safety is mandatory; prompt waiter settlement is desirable

Policy:
- Once cancellation is observed, queued SQL must never be submitted to PostgreSQL.
- The acquisition/query promise must eventually reject or settle without executing stale work when capacity becomes available.
- Prompt removal of the waiter is a preferred operational property, but not a hard selection gate for the initial adapter contract.
- Any potentially long-lived waiter must be bounded by a separately approved service/request lifecycle policy; no numeric timeout may be invented here.

Effect on current evidence:
- Both candidates passed the tested no-execution safety condition.
- PostgreJS's delayed rejection is recorded as an operational limitation and must be considered in load/resource review.
- Neither candidate receives production approval from this option alone.

## 3. Recommendation for consideration

Prefer **Option A** if the service requires prompt resource reclamation on client disconnect or expects high pool contention. A disconnected request should not leave an unneeded acquisition waiter occupying queue capacity for an unbounded interval.

Choose **Option B** only if the service explicitly accepts delayed waiter settlement and a separate, approved bound exists for how long acquisition may remain pending. The Resolver's numeric timeout budget is currently TBD, so Option B must not be interpreted as permission for unbounded waiting in production.

The existing architecture does not yet contain a numeric pool-acquisition deadline or an explicit immediate-queue-cancellation requirement. This brief intentionally does not infer either one.

## 4. Founder decision record

<badge>OPTION A — APPROVED</badge>

- Decision: `OPTION A — IMMEDIATE ACQUISITION CANCELLATION REQUIRED`
- Decision date: 2026-12-04
- Approval evidence: explicit Founder response `A` in the project conversation.
- Required policy: an AbortSignal must promptly remove or reject a request waiting for a Pool connection; queued SQL must never execute after cancellation.
- Disallowed shortcut: undocumented driver internals or unsafe queue manipulation may not be used to simulate cancellation.
- Eligibility gate: a candidate must demonstrate prompt acquisition-wait cancellation through a supported, verified API or a separately reviewed and tested adapter-level queue mechanism.

This approval is limited to the pool-acquisition cancellation policy. It does not select a driver, approve implementation, set a timeout, approve production readiness, or authorize merge, release, deployment, or activation.

## 5. Initial candidate-gate assessment

The existing Stage 4 CI test already provides a first, version-specific check against the newly approved Option A policy:

- **Postgres.js 4.2.0 — PASS on the tested queue case:** the test holds a reserved Pool connection, queues a signal-bearing query, aborts it, and awaits its rejection with SQLSTATE `57014` *before releasing the reserved connection*. This demonstrates prompt removal/rejection of that queued query in the tested configuration. It is a candidate-gate pass for this case only, not a driver selection.
- **PostgreJS 3.17.1 — FAIL on the tested queue case:** while a connection is held, the aborted query remains pending during the bounded pre-release observation; it rejects only after the held connection is closed/released. Its documented acquisition API does not expose a direct AbortSignal for that wait. It does not meet Option A on the tested API path.

This assessment is limited to the exact versions and CI fixture. A separate supported adapter-level acquisition queue could be evaluated only under a separately scoped test/design authorization. Do not use undocumented internals or unsafe queue manipulation. No candidate is selected by this assessment.



### 5.1 Stage 6 distinction — query isolation is not acquisition-wait cancellation

Stage 6 tested PostgreJS 3.17.1 through its documented `Pool.query()` API. It passed result-before-abort (8/8 in P1 and P4) and completion-boundary isolation (18/18 in P1 and P4). In P4, a signal-bearing Pool query was observed on a different backend PID from the ordinary pipelined query; in P1, the second query waited until the first settled.

This does not change the Option A assessment. Stage 6 did not demonstrate that a signal can promptly withdraw/reject a request waiting in the Pool acquisition queue. The Stage 4 acquisition-wait test remains the applicable evidence: PostgreJS's queued operation rejected only after Pool capacity was released. PostgreJS therefore remains **FAIL** for Option A unless a supported, separately reviewed mechanism demonstrates prompt waiter cancellation without undocumented internals or unsafe queue manipulation.

## 6. Evidence references

- Candidate comparison report: `docs/architecture/postgresql-cancellation-candidate-comparison-report-draft-v1.md`
- Stage 4 test matrix and evidence: `docs/architecture/postgresql-query-cancellation-stage4-test-matrix-draft-v1.md`
- Stage 4 CI Run #2326: https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47303710753
- Stage 6 PostgreJS Pool query boundary matrix: `docs/architecture/postgrejs-pool-query-cancellation-boundary-test-matrix-draft-v1.md`
- Stage 6 CI Run #2399: https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47318702158
- Stage 6 evidence artifact ID: `15832592395`
- Exact tested candidates: `postgres@4.2.0`, `postgrejs@3.17.1`
