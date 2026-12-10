# RINOVYX — DEC-FIN-07 AI Quota Policy Proposal
**ID:** RINOVYX-DEC-FIN-07-AI-QUOTA-001 | **Revision:** R0.1.0
**Status:** FOUNDER APPROVED — POLICY ONLY; NUMERIC LIMITS PENDING
**Scope:** Policy and architecture proposal only.

> This document does not authorize code changes, database migrations, provider connections, paid benchmarks, customer billing, quota enforcement, worker activation, financial activation, publication, merge, release or deployment.

## 1. Decision objective

Define a fair, predictable and enforceable AI usage allowance for each subscription plan without promising unlimited usage or exposing RINOVYX to unbounded provider cost.

## 2. Recommended policy

1. **Included allowance:** Each paid plan receives a monthly included AI credit allowance. The numeric allowance for Basic, Professional, Pro and Business remains deliberately unset until provider/model cost benchmarks and expected usage profiles are available.
2. **No unlimited usage:** Every plan has a finite monthly allowance, per-request maximum, and tenant-level concurrency/reservation ceiling. Business exceptions require a written, versioned commercial agreement.
3. **Credit denomination:** Customer-facing usage is expressed in RINOVYX AI Credits. Credits are an internal service-consumption unit, not cash, stored value, a payment balance or a transferable asset. One credit must have a versioned conversion rule to a normalized internal cost unit. Do not equate one credit to one token across different models.
4. **Model-aware weighting:** Usage cost is calculated from the effective provider/model price schedule and measured dimensions (at minimum input tokens, output tokens and separately billable tool/media operations where applicable). A versioned credit schedule converts that measured usage into credits. The schedule used is snapshotted per request.
5. **Reservation before execution:** Before a billable model call, reserve the maximum authorized credits atomically against the tenant's available allowance. If the reservation cannot be secured, reject or defer the request before provider handoff.
6. **Exactly-once settlement:** After a determinable provider outcome, commit measured usage once and release unused reserved credits. Duplicate callbacks/events must return the prior result and never double-debit.
7. **Ambiguous outcome:** If provider handoff or billable usage is uncertain, mark the request UNKNOWN_OUTCOME, retain the disputed reservation, reconcile against provider evidence and do not automatically retry or charge twice.
8. **Quota exhaustion:** When available credits are insufficient, stop new billable AI work for that tenant. Preserve access to non-AI product features and existing store data. Show usage, reset date and the reason for restriction.
9. **Reset and carryover:** Included credits reset at the start of each subscription billing period. Recommend no carryover in V0.1 to keep liabilities and reconciliation bounded. The reset must not erase historical usage records.
10. **Overage and top-ups:** Disable automatic overage and automatic paid top-ups in V0.1. Any future top-up must require explicit purchase consent, clear price disclosure, immutable purchase record and separate Founder approval.
11. **Trial allowance:** A trial receives a smaller, finite allowance than the corresponding paid plan. Its numeric value remains unapproved pending cost benchmarks. Trial allowance expires with the trial and does not convert to cash or carry forward.
12. **Refund/correction:** Correct usage through linked append-only credit adjustments. Never edit or delete committed usage. A provider-confirmed non-billable failure may release its reservation; a billable failure must be charged according to measured provider usage and disclosed policy.
13. **Plan changes:** A plan upgrade changes the allowance only after explicit confirmation and verified subscription payment. A downgrade changes the allowance at the next billing-period boundary. No retroactive quota recalculation.
14. **Transparency:** The store dashboard should show included credits, consumed credits, reserved/pending credits, remaining credits, reset date and a per-request usage history. Show that model-specific consumption may vary.
15. **Abuse and fairness:** Apply per-tenant concurrency limits, per-request caps, rate limits and anomaly detection. Do not allow one store's unused quota to be consumed by another store.

## 3. Separate financial records

Keep three independent domains:
- **Subscription ledger:** plan invoices, subscription payments, renewals and refunds.
- **AI usage ledger:** reservations, measured usage, credit debits/releases and linked adjustments.
- **AI provider-cost ledger/reconciliation:** provider-reported charges, effective price schedule, currency and variance.

AI Credits are an entitlement/consumption measure, not a substitute for recording actual provider cost. Do not net AI usage against commission or subscription balances.

## 4. Required evidence before numeric quotas

Before assigning numeric credit amounts or enabling paid usage, collect:
- provider/model price schedules and effective dates;
- representative Persian-language workload benchmarks;
- input/output token distributions and tool/media usage;
- actual provider billing records and infrastructure overhead;
- cost per representative task and plan-level usage distributions;
- concurrency, retry, timeout and UNKNOWN_OUTCOME rates;
- margin sensitivity by plan and heavy-user scenarios.

The existing planning targets (AI direct cost at or below 8%, total variable cost at or below 25%, contribution margin at or above 75%) remain targets, not measured results or guarantees.

## 5. V0.1 defaults recommended for Founder approval

- Finite monthly included AI Credits per plan; numeric amounts pending benchmarks.
- Model-aware, versioned credit conversion; not one-credit-per-token.
- Atomic reservation before provider handoff.
- Exactly-once usage settlement and linked corrections.
- UNKNOWN_OUTCOME retains reservation pending reconciliation; no blind retry.
- Hard stop at exhaustion; non-AI features and store data remain available.
- No carryover, no automatic overage and no automatic top-up.
- Trial allowance is finite and lower than paid allowance; numeric amount pending.
- Upgrade allowance after verified payment; downgrade at next period.
- Subscription, AI usage and provider-cost records remain separate.

## 6. Explicitly unresolved

Founder/business decisions still required:
- whether the no-carryover rule is accepted;
- whether manual, user-initiated top-ups should be allowed in V0.1 (automatic top-ups remain off);
- whether Business plan can receive contract-specific credit allowances;
- the numeric credit allowances and per-request/concurrency limits after benchmarking;
- any customer-facing price for additional credits, if ever enabled.

Provider selection, paid benchmarking, numeric quotas and activation each require their own explicit authorization. This proposal alone does not authorize any of them.

## 7. Founder response

**APPROVE:** approve the V0.1 policy defaults in section 5, while leaving numeric quotas and unresolved items in section 6 pending.
**REVISE:** provide replacement policy wording.
**HOLD:** keep DEC-FIN-07 unresolved and block dependent implementation design.

**Decision status: FOUNDER APPROVED (2026-12-10) — POLICY/ARCHITECTURE ONLY.**

## 8. Recorded Founder approval and scope boundary

Founder approved the V0.1 policy defaults in section 5, including finite monthly plan allowances, model-aware versioned conversion, atomic reservation, exactly-once settlement, UNKNOWN_OUTCOME hold/reconciliation, hard stop on new AI work at exhaustion, no carryover, no automatic overage/top-up, and separation of subscription, AI usage and provider-cost records. Numeric plan allowances, per-request/concurrency limits and additional-credit pricing remain unapproved pending cost benchmarks. No provider connection, paid test, code change, migration, quota enforcement/activation, financial activation, publication, merge, release or deployment is authorized.
