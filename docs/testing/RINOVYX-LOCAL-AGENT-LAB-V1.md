# RINOVYX Local Agent Lab (V1)

## Purpose

A repeatable, offline-first test harness for the currently implemented RINOVYX agent foundations. It runs inside the repository's Vitest process and does not start a public server, call a hosted model, contact a queue, or use production tenant data.

## Run

- `npm run test:lab` — run the focused local agent-lab scenarios.
- `npm test` — run the full unit-test suite.
- `npm run typecheck` — run the TypeScript check.

Node.js `>=22.12.0` is required by the repository.

## What it exercises

- Deterministic injected `ModelPort` fakes for the current HANA, HAMID and RINA task scopes. These are test doubles, not claims that three independent production model engines are already wired.
- Tenant + persona task metadata isolation using a temporary SQLite database under the operating-system temp directory.
- The Smart Marketing Agent's draft-only boundary: content preparation and performance reading are allowed; publishing, outbound messaging, pricing changes, refunds, payouts and settlement actions are denied.
- Offline execution with no external model provider.

## Isolation and safety

- Every test database is temporary and removed after each test.
- The lab uses synthetic tenant IDs and synthetic task prompts only.
- It does not import server composition, seller-panel routes, bank adapters, external identity providers or production credentials.
- No network client is configured. The model port is injected by each test.
- The harness never runs migrations against a shared database and never modifies real seller or buyer data.

## Known boundary

This is a test harness, not a fully interactive visual simulator. The current agent module still has no trusted production composition-root wiring, and HANA/HAMID/RINA do not yet each have a separate production model engine. The lab tests the implemented runtime, task namespace and marketing authority boundaries without pretending those future components exist.
