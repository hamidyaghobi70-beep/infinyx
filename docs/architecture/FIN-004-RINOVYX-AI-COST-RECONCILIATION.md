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