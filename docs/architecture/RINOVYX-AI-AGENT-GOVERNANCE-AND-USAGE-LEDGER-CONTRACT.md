# RINOVYX AI Agent Governance and Usage Ledger Contract

**Status:** implementation contract draft; one bounded marketing agent is the only V1 agent. Source primitives are not production authorization and external model use remains disabled.

## Operating model

RINOVYX operates one centrally managed **Smart Marketing Agent (عامل بازاریابی هوشمند)** for all participating stores. This is one shared agent service, not a collection of seller-owned agents or separate marketing, sales, support, finance, analytics, and product agents.

The agent operates on behalf of RINOVYX and provides marketing work to each seller through the seller's panel. Every request is scoped to the authenticated store/tenant. The agent may read only that store's approved business and product context; tenant RLS and server-side authorization must prevent cross-store access. The seller receives the service, while RINOVYX controls the agent, its operating limits, and its approved capabilities.

V1 scope is deliberately narrow:
- prepare simple product marketing copy, captions, and promotional drafts;
- direct interested buyers to the seller's storefront or product page;
- provide a simple report from recorded marketing activity where reliable data exists;
- use deterministic local rules, reusable templates, and caching first.

The agent does not provide professional graphic design or image editing, complex marketing plans, autonomous sales negotiation, customer support, accounting, product management, or separate specialist-agent workflows. These may be considered as later product capabilities, not as additional V1 agents.

The capability catalogue is deny-by-default and immutable at runtime. Application policy does not replace database grants, tenant RLS, or independent platform authorization.

## Non-autonomous actions

The V1 agent may prepare drafts but may not directly:
- send a customer message or publish/schedule content without verified channel connection and explicit seller authorization;
- buy paid advertising or exceed a seller-approved budget;
- change product prices or stock;
- accept/reject orders, collect payments, issue refunds, or execute payouts;
- change commission rates, finalize settlements, or resolve disputes.

A request outside the marketing role is denied. Approval-gated or consequential actions are not executed by the agent gateway.

## Cost arithmetic

Provider prices are pinned by provider, model, pricing version, and currency. All amounts are integer currency minor units. Cost is calculated separately for input and output tokens using ceiling rounding; floating-point arithmetic is prohibited. PostgreSQL bigint bounds are checked before persistence.

The reservation amount is calculated from configured maximum input/output token ceilings, not from a guessed average request. The reservation must be recorded atomically before any network dispatch.

## Reservation lifecycle

1. `RESERVED`: idempotent reservation and maximum spend have been persisted.
2. `DISPATCH_AUTHORIZED`: budget check and reservation are committed; dispatch may now be attempted.
3. `DISPATCHED`: provider dispatch is confirmed.
4. `SETTLED`: validated provider usage and pinned pricing have produced the final cost.
5. `RELEASED`: the system has authoritative evidence that no billable request was dispatched, or reconciliation proves no billable usage.
6. `UNKNOWN_OUTCOME`: dispatch may have reached the provider, but the response is ambiguous. The maximum reservation remains held.
7. `RECONCILIATION_REQUIRED`: provider outcome or cost requires authoritative reconciliation. An actual amount above the reservation is retained as evidence and is not silently accepted as settled.

Retries after dispatch are prohibited unless provider idempotency is explicitly verified. A process timeout, crash, or lost response after dispatch must not release the reservation.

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
