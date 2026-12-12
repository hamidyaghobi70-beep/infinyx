# RINOVYX AI Agent Governance and Usage Ledger Contract

**Status:** implementation contract draft; source primitives are not production authorization and external model use remains disabled.

## Operating model

RINOVYX is designed as an AI-operated commerce platform. The coordinator delegates bounded work to six specialist roles:

- Coordinator: workflow delegation only.
- Marketing: read store/product context, prepare campaign plans and content drafts, read marketing performance.
- Sales: read permitted product/customer/order context and prepare customer-response drafts.
- Support: read permitted customer/order context and prepare support-response drafts.
- Finance: read orders and commission previews, read ledger data, and propose reconciliations.
- Analytics: read permitted store/product/order/marketing/finance data and prepare reports.
- Product: read product data and propose product updates.

The capability catalogue is deny-by-default and immutable at runtime. Application policy does not replace database grants, tenant RLS, or independent platform authorization.

## Non-autonomous actions

No agent may directly:
- send a customer message;
- publish or schedule a campaign;
- buy paid advertising;
- change product prices or commission rates;
- issue refunds or execute payouts;
- finalize a settlement;
- resolve a financial dispute.

A product update proposal requires manager approval. A finance reconciliation proposal requires independent finance approval. The current operation gateway returns an approval-required result and does not execute that operation.

## Cost arithmetic

Provider prices are pinned by provider, model, pricing version, and currency. All amounts are integer currency minor units. Cost is calculated separately for input and output tokens using ceiling rounding; floating-point arithmetic is prohibited. PostgreSQL bigint bounds are checked before persistence.

The reservation amount is calculated from configured maximum input/output token ceilings, not from a guessed average request. The reservation must be recorded atomically before any network dispatch.

## Reservation lifecycle

1. `RESERVED`: idempotent reservation and maximum spend have been persisted.
2. `DISPATCH_AUTHORIZED`: budget check and reservation are committed; dispatch may now be attempted.
3. `DISPATCHED`: the intent to dispatch is durably marked immediately before the network call. This deliberately errs on the side of holding budget if the process crashes before or during the call.
4. `SETTLED`: validated provider usage and pinned pricing have produced the final cost.
5. `RELEASED`: the system has authoritative evidence that no billable request was dispatched, or reconciliation proves no billable usage.
6. `UNKNOWN_OUTCOME`: dispatch may have reached the provider, but the response is ambiguous. The maximum reservation remains held.
7. `RECONCILIATION_REQUIRED`: provider outcome or cost requires authoritative reconciliation. An actual amount above the reservation is retained as evidence and is not silently accepted as settled.

The transition to `DISPATCHED` must be persisted before the network call. A crash or timeout from either `DISPATCH_AUTHORIZED` or `DISPATCHED` is treated as an ambiguous outcome and must retain the reservation for reconciliation. A reservation may be released automatically only while it is still `RESERVED`, before dispatch authorization. Retries after dispatch are prohibited unless provider idempotency is explicitly verified. A billable provider-cost observation can never be reclassified as not billable.

## Durable storage requirements before external AI

The TypeScript state machine is a pure domain contract; it is not durable storage. Before any provider adapter can be enabled, the database implementation must provide:

- atomic reservation and budget enforcement across concurrent application instances;
- idempotency uniqueness scoped to tenant and operation class;
- reservation commit before network dispatch;
- immutable provider/model/pricing version and currency snapshots;
- append-only usage events and compensating corrections;
- durable daily/monthly tenant budgets and a platform kill switch;
- tenant RLS, least-privilege roles, and separately controlled platform pricing administration;
- no prompts, customer message bodies, secrets, raw provider responses, or credentials in usage ledgers;
- tests for concurrent budget boundaries, duplicate requests, crashes at every dispatch boundary, ambiguous outcomes, RLS, authorization, and kill-switch behavior.

## Current implementation boundary

The current marketing planner uses deterministic local rules and produces drafts only. The default model port remains disabled. The capability gateway and reservation state machine do not enable external AI, create a provider connection, spend money, publish content, or change production data.

This document and the associated code are not approval to run database migrations, deploy, activate a provider, or begin the 10-store pilot. Those steps remain separately gated.
