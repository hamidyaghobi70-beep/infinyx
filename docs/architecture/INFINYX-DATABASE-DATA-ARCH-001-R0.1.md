# INFINYX — Database & Data Architecture R0.1

- Document ID: INFINYX-DATABASE-ARCH-001
- Version: R0.1
- Date: 2026-12-01
- Status: DRAFT — CONCEPTUAL ARCHITECTURE
- Provenance: Consolidated from recorded Founder decisions and prior design summaries; not represented as verbatim recovered source.
- Implementation status: Not asserted. No implementation or test execution is evidenced by this document.

## Strategy
PostgreSQL is the proposed primary relational store. Redis is optional for cache/transient use only. Prisma is a candidate ORM, not a final selection. These choices require implementation review.

## Module ownership
Identity, Access Control, Stores, Products, Sales, Commission, Ledger, Settlement, Risk, Audit, Integration, and Reporting have logical data ownership. A shared database does not erase module ownership boundaries.

## Financial data
Ledger is immutable double-entry; use integer minor units, currency integrity, linked reversals/adjustments, and rebuildable balances. Financial Unit of Work atomically persists business state, Ledger, Audit, and Outbox.

## Tenant isolation
Single-Tenant v1 with Multi-Tenant readiness. Server-side context, tenant-aware constraints, and RLS defense in depth. RLS is not a substitute for application authorization; DB owner/session context must be designed to avoid bypass.

## Constraints and indexes
Unique constraints for financial IDs and idempotency keys. Indexes should follow measured query patterns and explain plans, not speculation.

## Backup and migration
RPO ≤5m and RTO ≤1h remain targets, not proven capabilities. Independent encrypted backups, restore tests, integrity validation, versioned migrations, staging verification, and explicit Founder approval for production migrations.

## Open decisions
ORM vs SQL, partitioning, retention/archive, detailed financial schema, backup geography, RLS roles/context, and PII deletion versus financial/audit retention.

## Governance boundary
This document is documentation-only. It does not authorize code, schema, database, runtime, provider, Agent, production financial changes, merge, release, or deployment. Founder approval and independent review remain required.
