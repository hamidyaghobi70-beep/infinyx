# Contributing to INFINYX / RINOVYX

This guide is for engineers working in the single repository `hamidyaghobi70-beep/infinyx`.

## Required entry point

1. Read [the RINOVYX V1 Engineering Handoff](docs/RINOVYX-V1-ENGINEERING-HANDOFF.md).
2. Confirm the active branch and pull request stated there before editing.
3. Read the canonical decision register, founder-approved V1 model, and financial reconciliation contract linked from the handoff.
4. Check the current PR head and workflow results. Never assume a previous run validates a newer commit.

Do not create a second RINOVYX repository, parallel integration branch, or competing integration PR without the project owner's direction.

## Change discipline

- Keep changes narrow and within the approved V1 scope.
- Preserve historical decision records and financial events. Use forward-only database migrations; never rewrite production history.
- Do not silently reinterpret product, financial, fulfilment, privacy, or security decisions. Raise conflicts against the canonical decision register.
- Keep payment, refund, commission, delivery, authorization, tenant isolation, and audit paths deterministic, server-authoritative, idempotent, and fail-closed.
- Never put credentials, private keys, bank secrets, OTPs, identity documents, or production connection strings in source control, logs, tests, or pull-request text.
- Add or update tests for behavior changes, especially authorization, tenant boundaries, concurrency, retries, financial state transitions, and migrations.
- Do not weaken tests or security controls merely to make a workflow pass.

## Local validation

Use the repository's pinned Node version and lockfile:

```sh
nvm use
npm ci
npm run typecheck
npm run build
npm test
npm run test:process
npm run db:migrate:check
```

Run PostgreSQL/RLS and browser E2E checks when their documented disposable test infrastructure is available. Record skipped checks and their reasons; do not describe them as passing.

## Pull requests

Every PR should state:
- the user-visible or technical problem being addressed;
- the scope and files/modules changed;
- migration and compatibility impact, if any;
- tests actually run and exact commit SHA validated;
- checks not run, blocked, or failing;
- remaining risks and follow-up blockers.

Keep PR descriptions and handoff snapshots synchronized with the current head SHA. Distinguish historical evidence from validation of the current commit.

## Explicit approval gates

A green CI run is not authorization. Do not merge, release, deploy, run production migrations, enable public checkout, activate live-money operations, connect a bank/payment provider, or move real funds without the project owner's explicit approval. Do not delete branches or close/archive historical PRs as part of routine cleanup without explicit approval.

## V1 operating constraints

- Persian-only, RTL.
- Rina is the only active V1 assistant.
- Flat 7% commission across the eight approved top-level categories.
- Buyer deposit is 7%, manually reviewed; no PSP, bank API/feed, automated payout, or automated refund transfer in V1.
- Delivery time, method, place and cost are agreed directly by the seller and buyer. RINOVYX imposes no platform deadline, extension process or automatic seller-delay penalty. The two-hour buyer confirmation/objection window begins only after a valid seller delivery notice and is operational only.
- The separate buyer confirmation/objection window is two hours after valid seller delivery notice.
- Read the canonical handoff and decision register before implementing any behavior in these areas.
