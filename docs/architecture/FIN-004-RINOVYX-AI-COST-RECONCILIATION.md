# FIN-004 — AI Cost & Reconciliation
**ID:** RINOVYX-FIN-004 | **Revision:** R0.1.0 | **Status:** DRAFT — DESIGN ONLY — RELEASE HOLD

## Purpose
Specify measurement, normalization, attribution and reconciliation of provider usage/cost against reservations and plan economics.

## Cost dimensions
Capture provider, model/version, operation category, input/output or equivalent billable units, provider request reference, latency, outcome, retry count, currency, price schedule version, FX reference, estimated cost and actual cost. Preserve raw provider units and normalized units.

## Calculation
For token-priced models, calculate input/output rates and billable units, including model-specific cache, reasoning or tool charges. Rates are immutable versioned snapshots. Use exact decimal or integer money arithmetic, never binary floating point. Preserve price and FX timestamps.

## Reconciliation
1. Match provider usage to one internal request/reservation.
2. Verify tenant, model, units, currency and provider reference.
3. Compare estimate with actual cost.
4. Commit actual usage and release unused reservation, or open an exception.
5. If evidence is missing/ambiguous, retain UNKNOWN_OUTCOME.
6. Never overwrite the original estimate or provider observation.

## Economic gates
Design targets: direct AI-provider cost ≤8% of net subscription revenue; total variable service cost ≤25%; contribution margin ≥75% before fixed overhead, taxes, marketing and general operating costs. These are planning targets, not measured results.

Scenarios include low/expected/high usage, discount periods, provider mix, retry/failure rates, infrastructure, storage, messaging, support and payment costs. Final quotas require benchmark evidence.

## Acceptance
Every cost is attributable and reproducible; rate versions are retained; mismatches are visible; aggregation by store/plan/operation/period is possible; no provider charge is assigned to commission or subscription principal.

## Open decisions
Provider, model portfolio, actual pricing, FX source, tax treatment and provider usage exports remain open.

## Non-authorization
No provider account, credential, connection, paid benchmark or financial operation is authorized.

## Repository cost-evidence status (R0.1.1)

The reviewed source tree contains agent/model execution abstractions but no dedicated AI usage ledger, provider-cost repository, usage reconciliation worker or provider billing adapter was identified. No provider/model pricing schedule, measured token-cost sample, or production cost dataset was established by this review. Consequently, the 8% direct AI-cost target, 25% total variable-cost ceiling and 75% contribution-margin target remain unvalidated planning thresholds. The quota budget figures must not be presented as demonstrated unit economics until real provider/model benchmark evidence and infrastructure allocation are collected.

## Deep repository verification — cost attribution (R0.1.2)

No dedicated provider billing adapter, provider usage import, model price schedule registry, AI cost repository, or cost reconciliation worker was identified in the reviewed branch evidence. No measured provider/model usage sample or production cost dataset is available to validate the financial targets in this document.

Therefore:
- The 8% AI cost ceiling, 25% total variable-cost ceiling and 75% contribution-margin target remain planning thresholds only.
- Per-plan quota quantities cannot yet be defended as cost-safe.
- Estimated model cost cannot be represented as actual cost; provider invoice/usage evidence must be independently matched to an internal request and tenant.
- Retries, tool calls, cached/reasoning tokens and provider-specific billable dimensions need immutable price-version treatment.
- Foreign-exchange and canonical currency conversion must be auditable; floating-point arithmetic is not acceptable for money.

Acceptance requires versioned provider/model price snapshots, raw usage evidence, exact monetary arithmetic, tenant/request attribution, variance thresholds and exception workflow, plus benchmark scenarios using actual provider pricing. No provider was selected or connected and no paid benchmark was run.


## AI provider-cost contract reconciliation (R0.2.0)

The detailed target contract is `docs/architecture/RINOVYX-AI-USAGE-COST-CONTRACT-001.md` (R0.1.0). It requires raw provider usage/cost evidence, immutable model-price versions, tenant/request attribution, canonical currency normalization, estimate-vs-actual variance records and evidence-based reconciliation.

No provider/model is selected and no measured cost dataset is established. The 8% direct AI cost, 25% total variable cost and 75% contribution margin remain planning targets, not validated unit economics. Numeric quotas and credit conversion remain blocked on authorized benchmarks.

**Disposition:** DRAFT — DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION. No provider connection, paid benchmark, cost ingestion, code, schema, worker or financial activation is authorized.
