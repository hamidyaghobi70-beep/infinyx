# RINOVYX Marketing Intelligence — V1 Upgrade

## Scope and implementation status

This increment adds deterministic, testable intelligence primitives without expanding V1 into automatic publishing, messaging, paid acquisition, customer profiling, referral payouts, or causal attribution.

### Integrated in this increment

- Evidence-led strategy selection by seller-provided category, channel, and declared seller goal.
- Category-specific product evidence checklist, including child products; missing facts are surfaced instead of invented.
- Explicit draft-only creative recommendations and low-confidence hypotheses.
- Funnel aggregation for five explicitly supplied event types: storefront visit, product view, purchase inquiry, completed order, and refund; with per-variant breakdowns, bounded identifiers, duplicate suppression, and prototype-safe maps.
- Experiment comparison is deliberately restricted to exactly two predeclared variants; multi-arm comparisons are rejected rather than applying an uncorrected multiple-comparison test.
- The repository already has a separate, tenant-isolated growth-attribution subsystem (migrations 058/059) and campaign-to-lead/order attribution (migration 029 plus existing APIs). The existing read-only `/marketing/agent/performance` endpoint already reports tenant-scoped campaign, lead, customer, and order data. Those records are not yet a one-to-one source for this helper's per-variant five-event schema.
- Event deduplication by event ID, campaign isolation, invalid timestamp rejection, source-label counts, and null-safe conversion rates.
- Experiment decision support with minimum sample size and relative-uplift gates. A winner is only a candidate and always requires owner review.
- Strategy object is returned by the local marketing orchestrator for both local fallback and LLM-generated copy.

### Important limitations

- Funnel aggregation in this module is a pure calculation over events supplied by a caller. It does not directly query the existing growth-attribution tables or the marketing campaign/lead/order tables. Existing growth ingestion records landing/signup/order events and campaign performance records leads/orders, but they do not yet provide this helper's complete per-variant product-view/inquiry/refund event stream.
- Event source labels are descriptive metadata, not proof of marketing causality.
- The experiment helper uses a minimum sample, practical-uplift threshold, and an approximate two-proportion z-test. It is not a full sequential-testing or multiple-comparison framework. Exactly two predeclared variants are supported; it must not autonomously replace a live campaign.
- The repository already contains exact BigInt AI cost arithmetic and a pure reservation lifecycle (`src/agent/ai-usage-cost.ts`, `src/agent/ai-usage-reservation.ts`). These are domain primitives, not durable storage. This increment deliberately does not add a competing marketing-only budget counter. The language-model adapter is not yet wired to a transactionally persisted reservation ledger or provider-reported usage reconciliation; production model calls must remain disabled until those controls are implemented.
- Strategy evidence checks are deterministic string checks over supplied facts; they do not prove the seller's claims are true.
- No customer PII is needed for these functions. Persist only pseudonymous campaign/variant/event IDs and aggregate counters, with a retention policy, if/when an event pipeline is implemented.

## Acceptance and rollout

1. Unit tests cover category evidence gaps, channel/goal strategy, event deduplication and invalid timestamps, per-variant aggregation, hostile identifier safety, exactly-two-arm experiment enforcement, minimum sample, and candidate-winner gating.
2. Run focused Vitest, typecheck, and full CI on the feature PR.
3. Reuse the existing tenant-isolated growth-attribution and campaign records where their semantics match. Before adding any new production event types, define the source-of-truth mapping and add authenticated server-side event ingestion only for genuine gaps, with tenant isolation, event idempotency, rate limits, retention, and auditability.
4. Before enabling model calls in production, wire admission to a durable budget ledger and reconcile provider usage/cost after each request. Missing or stale budget state must fail closed.
5. Before calling a variant a winner, use a predeclared experiment window, consistent eligible-visit denominator, minimum sample, statistical uncertainty interval, and owner review.
6. Do not merge or deploy this increment without normal PR review and explicit release authorization.

## Explicit non-goals

No automatic social publishing, promotional messaging, ad spend, customer identity graph, view-to-sale causal claims, referral payout automation, or automatic campaign optimization is introduced by this work.
