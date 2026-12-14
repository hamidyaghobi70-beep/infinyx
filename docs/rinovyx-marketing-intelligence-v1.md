# RINOVYX Marketing Intelligence — V1 Upgrade

## Scope and implementation status

This increment adds deterministic, testable intelligence primitives without expanding V1 into automatic publishing, messaging, paid acquisition, customer profiling, referral payouts, or causal attribution.

### Integrated in this increment

- Evidence-led strategy selection by seller-provided category, channel, and declared seller goal.
- Category-specific product evidence checklist; missing facts are surfaced instead of invented.
- Explicit draft-only creative recommendations and low-confidence hypotheses.
- Funnel aggregation for five explicitly recorded events: storefront visit, product view, purchase inquiry, completed order, and refund.
- Event deduplication by event ID, campaign isolation, invalid timestamp rejection, source-label counts, and null-safe conversion rates.
- Experiment decision support with minimum sample size and relative-uplift gates. A winner is only a candidate and always requires owner review.
- Provider spend-admission primitive with explicit monthly budget, estimated per-call cost, and daily call cap.
- Strategy object is returned by the local marketing orchestrator for both local fallback and LLM-generated copy.

### Important limitations

- Funnel aggregation is a pure calculation over events supplied by a caller. It does not create database tables, collect events, or imply that the current product UI emits these events.
- Event source labels are descriptive metadata, not proof of marketing causality.
- The experiment helper uses a conservative minimum sample and uplift threshold, not a statistical significance test. It must not autonomously replace a live campaign.
- The provider admission helper is available and tested, but the current language-model adapter is not yet wired to a persistent wallet ledger or provider-reported usage reconciliation. Do not treat an estimated request cost as actual spend.
- Strategy evidence checks are deterministic string checks over supplied facts; they do not prove the seller's claims are true.
- No customer PII is needed for these functions. Persist only pseudonymous campaign/variant/event IDs and aggregate counters, with a retention policy, if/when an event pipeline is implemented.

## Acceptance and rollout

1. Unit tests cover category evidence gaps, channel/goal strategy, event deduplication and invalid timestamps, minimum experiment sample, candidate winner gating, and spend admission failure modes.
2. Run focused Vitest, typecheck, and full CI on the feature PR.
3. Before production event collection, add schema migrations and authenticated server-side event ingestion with tenant isolation, event idempotency, rate limits, retention, and auditability.
4. Before enabling model calls in production, wire admission to a durable budget ledger and reconcile provider usage/cost after each request. Missing or stale budget state must fail closed.
5. Before calling a variant a winner, use a predeclared experiment window, consistent eligible-visit denominator, minimum sample, statistical uncertainty interval, and owner review.
6. Do not merge or deploy this increment without normal PR review and explicit release authorization.

## Explicit non-goals

No automatic social publishing, promotional messaging, ad spend, customer identity graph, view-to-sale causal claims, referral payout automation, or automatic campaign optimization is introduced by this work.
