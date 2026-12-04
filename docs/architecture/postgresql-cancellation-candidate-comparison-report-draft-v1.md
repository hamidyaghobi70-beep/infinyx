# PostgreSQL Query Cancellation — Candidate Comparison Report

> **ARCHITECTURE DRAFT — NOT APPROVED**
>
> Evidence-based comparison of isolated CI candidates only. This report does not select a driver, approve production readiness, authorize application dependency changes, production adapter implementation, runtime configuration, merge, release, deployment, publication, tagging, or protected-route activation.

- Document ID: `RPT-PG-CANCEL-CANDIDATES-001`
- Version: 1.0
- Status: `EVIDENCE RECORDED — DECISION PENDING`
- Branch: `implementation/eng-002-audit-identity-capabilities`
- Related documents: `ARC-PG-CANCEL-001`; `TST-PG-CANCEL-STAGE4-001`

## 1. Decision boundary

Two exact package versions were evaluated in isolated temporary CI dependency directories against a disposable PostgreSQL 16 strict-TLS fixture:

- Postgres.js: `postgres@4.2.0`
- PostgreJS: `postgrejs@3.17.1`

Neither package was added to the application's root dependencies. Neither candidate is selected by this report. All results below are limited to the tested versions, Node.js `v22.23.5`, npm `10.9.9`, PostgreSQL `16.16`, and the recorded CI fixture.

## 2. Evidence chain

| Stage | Evidence | Result |
|---|---|---|
| Stage 0 — isolated installation | CI Run #2304; artifact ID `15792885893`; SHA-256 `feb9c895a9aaef684f90f7d82d333d33e3144ed4f1d2148877d31dffd7a4037b` | Both exact versions installed in separate temporary directories with clean `npm ci`; no production dependency change |
| Stage 1 — PostgreSQL 16 strict TLS | CI Run #2310; artifact ID `15793513609`; SHA-256 `71c32387a1d01ffeea8502ba091e7903534edb20a427902ddb01f92ef8f5b2f2` | Trusted CA/DNS SAN and IP SAN accepted; untrusted CA, wrong DNS/IP SAN, and plaintext rejected |
| Stage 2 — live query cancellation | CI Run #2310; artifact ID `15794702609`; SHA-256 `a4e74c4bf142fcf97f71e48ee89d3b5c79e67357154c8e899344dd446a756874` | Both candidates canceled active queries with SQLSTATE `57014`; same-session reuse, concurrent isolation, and explicit transaction rollback checks passed |
| Stage 3 — CancelRequest TLS observation | CI Run #2316; artifact ID `15794188987` | Proxy observed SSLRequest and PostgreSQL TLS-acceptance response `S` on candidate sockets; 12 candidate sockets observed; cancellation completed through hostssl-only endpoint with strict CA verification |
| Stage 4 — race, queue, broken connection | CI Run #2326; artifact ID `15824907172`; SHA-256 `5f003f8c09f40046aff95192b11c0d383d0c3abddd26af6ba5873c353e3fe962` | All Stage 4 cases passed for both candidates; all five required CI jobs succeeded |

Stage 4 workflow: [CI Run #2326](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47303710753)

Exact Stage 4 implementation commit: `b10f71ea58feeb2b10072e6191a55243be4169f6`.

## 3. Comparative results

| Capability / scenario | Postgres.js 4.2.0 | PostgreJS 3.17.1 | Evidence-qualified interpretation |
|---|---|---|---|
| Active query cancellation | PASS | PASS | Original operation settled with PostgreSQL cancellation; SQLSTATE `57014` observed in Stage 2 |
| Strict TLS primary connection | PASS | PASS | Tested against trusted CA and hostname verification |
| CancelRequest TLS prelude | PASS | PASS | SSLRequest observed and server TLS-acceptance response `S` recorded; successful cancellation also completed through hostssl-only endpoint |
| Concurrent cancellation isolation | PASS | PASS | Two sessions tested; cancellation of one did not disrupt the other; both were reusable |
| Transaction cancellation recovery | PASS | PASS | Canceled transaction was explicitly rolled back before reuse |
| Completion/abort race | PASS | PASS | 20 bounded rounds per driver; 6 fulfilled and 14 canceled; health query succeeded after every settlement |
| Queued query abort safety | PASS | PASS, with limitation | Aborted queued SQL did not execute after pool capacity was released |
| Immediate cancellation of pool-acquisition wait | Observed behavior passed test | Not established by documented API | PostgreJS 3.17.1 `Pool.acquire()` does not expose a direct AbortSignal for acquisition-queue cancellation; test promise rejected after capacity was released, and marker confirmed SQL never executed |
| Active backend termination | PASS | PASS | Active operation rejected; subsequent pooled query obtained a healthy session |
| Connection loss during cancellation | PASS | PASS | Original operation rejected; subsequent pooled query used a healthy session |

## 4. Findings and limitations

### 4.1 What the evidence supports

For these exact pinned versions and this CI fixture, both candidates demonstrated:
- active-query cancellation against PostgreSQL 16;
- verified TLS on primary candidate connections;
- TLS negotiation prelude observed on cancellation-triggered sockets, with successful cancellation through a TLS-required endpoint;
- cancellation isolation across concurrent sessions;
- safe observed recovery after transaction cancellation, completion races, backend termination, and connection loss;
- no execution of the aborted queued SQL in the tested pool-saturation scenario.

### 4.2 What the evidence does not establish

The evidence does not establish:
- suitability for the application's production adapter or its complete lifecycle;
- behavior across every supported platform, PostgreSQL version, network topology, proxy, or pool configuration;
- a documented and stable public cancellation contract beyond the exact package versions and APIs exercised;
- immediate interruption of PostgreJS's pool acquisition wait;
- production operational characteristics, performance, memory behavior, or long-duration reliability;
- Resolver timeout enforcement. The approved numeric timeout budget remains unresolved;
- independent audit approval or production readiness.

Stage 3's proxy evidence records PostgreSQL's TLS-acceptance response `S` to SSLRequest; it is not a standalone packet-level proof of every aspect of TLS handshake internals. The successful cancellation over the hostssl-only endpoint with strict CA verification is corroborating evidence.

## 5. Neutral comparison — no driver selected

The test evidence does not justify declaring one candidate the overall winner.

- Postgres.js 4.2.0 passed every exercised scenario, including the queued-abort scenario.
- PostgreJS 3.17.1 passed every exercised safety scenario, but its pool acquisition queue does not expose direct AbortSignal cancellation through the documented API. The tested queued SQL did not execute, but the waiting promise only rejected after pool capacity was released.
- This is a meaningful API/operational distinction. Whether it is disqualifying depends on the application's required cancellation semantics and approved adapter contract; this report does not make that product decision.

## 6. Required decision gates before production work

1. Confirm the required semantics for cancellation while waiting to acquire a pooled connection. If immediate acquisition cancellation is mandatory, document how each candidate meets it through a supported API.
2. Review exact-version public API guarantees, maintenance/support policy, licensing, dependency footprint, and compatibility with the repository's supported Node.js/PostgreSQL matrix.
3. Define adapter lifecycle requirements: ownership of connections, cancellation propagation, settlement before reuse, transaction rollback, pool shutdown, and error classification.
4. Obtain an explicit Founder decision selecting a candidate, if any.
5. Only after selection, prepare a separately scoped production-adapter implementation proposal and tests. Do not infer implementation authorization from this report.
6. Keep the Resolver timeout budget unresolved until an actual latency budget is supplied and approved.
7. Require independent audit of the exact implementation SHA before any protected-route activation; activation remains separately subject to Founder authorization.

## 7. Governance

This report is documentation only. It does not change application source, root dependencies, driver selection, runtime configuration, timeout values, or production behavior. It does not authorize merge, release, deployment, publication, tagging, or activation. PR #17 remains untouched and is not evidence for this candidate comparison.
