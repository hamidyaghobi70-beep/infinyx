# RINOVYX Database Rollback and Recovery Policy

- Status: operational safety policy for the private MVP
- Scope: RINOVYX tenant, customer, lead, order, campaign, commission, settlement, dispute and financial data

## Policy

1. Destructive `down` migrations that drop business or financial tables, columns, idempotency keys, attribution references, disputes, commission-rate history or settlement records MUST NOT run against an environment containing data that must be retained.
2. CI rollback experiments MUST use a disposable database populated only with synthetic fixtures. The report must list affected tables/columns and confirm that the database is discarded afterward.
3. Persistent private staging is forward-migration-only. Reverse a migration with a separately reviewed forward corrective migration, not by running `down`.
4. Recovery from a failed migration or corrupted persistent environment uses a verified backup/restore procedure. Before persistent staging, restore a backup into a separate disposable database and reconcile migration version plus critical row counts.
5. Every migration affecting orders, campaign attribution, commission, statements, payments, disputes, adjustments or ledger data must document its forward recovery path and tested backup/restore point.
6. The append-only financial ledger remains immutable. No rollback or repair procedure may silently delete or rewrite posted financial history.

## Current implementation boundary

Several existing migration `down` functions are destructive. Financial migrations 030–037 are explicitly forward-only: their rollback functions refuse execution rather than removing settlement records, payment idempotency, disputes, adjustment history, commission-rate history, suspension cutoff references, disputed amounts, or payment submitter evidence. Corrective changes must use a separately reviewed forward migration. This policy does not claim unrelated legacy migrations are data-preserving.

## Required evidence before private staging

- Disposable PostgreSQL migration-up and rollback rehearsal with synthetic data.
- Inventory of rows/columns affected by each rollback.
- Backup and restore rehearsal for the intended persistent staging database.
- Runtime database role verified as non-owner, non-superuser and `NOBYPASSRLS`, with only required grants.
- Written approval for staging data-retention and recovery policy.

## Non-authorization

This document does not authorize live migration, persistent database provisioning, production use, customer-data onboarding, payment processing, provider activation, deployment or release.
