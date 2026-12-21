# F-01 Audit Storage — Founder Decision

**Status:** SUPERSEDED — HISTORICAL DECISION; DO NOT USE AS CURRENT STORAGE DIRECTION  
**Decision owner:** Founder  
**Original decision date:** 2026-12-04  
**Applies to:** INFINYX Core Private Alpha remediation

## Original decision (historical)

The original direction was to use the **existing durable Runtime database** for F-01 Audit events, without introducing a new database, storage service, driver, or dependency.

At the time of the original inspection, no durable database adapter was wired into the Runtime composition root. The inspection record remains a historical snapshot of that repository state.

## Supersession

The Founder subsequently selected file-backed SQLite for the Private Alpha F-01 Audit persistence direction and explicitly authorized the independent implementation of:

- a dedicated `AuditPersistencePort`;
- a dedicated SQLite Audit persistence adapter;
- independent persistence, commit-acknowledgment, failure, and recovery tests.

The current implementation direction is recorded in `docs/engineering/f01-sqlite-audit-persistence-contract.md`.

This later decision supersedes the earlier requirement to reuse an existing Runtime database. It does **not** authorize Runtime integration, changes to Core runtime behavior for F-01, new dependencies, merge, release, publication, deployment, or activation.

## Continuing constraints

- Keep Audit records separate from Memory APIs and storage semantics.
- Do not claim durable Audit guarantees beyond the demonstrated local SQLite behavior.
- Do not silently swallow Audit persistence failures.
- Define payload allowlists, operator ownership, permissions, backup/restore, retention, access, and recovery before claiming operational readiness.
- F-01 remains OPEN until its implementation, operational acceptance evidence, exact-head CI, and independent audit are complete.
- PR #17 remains OPEN / DRAFT / HOLD and untouched.

## Historical acceptance evidence

The original acceptance requirements remain useful where applicable: identify the storage boundary, specify schema and transaction semantics, define acknowledgment and uncertain-commit behavior, demonstrate restart/failure behavior, and preserve exact commit/blob/test/independent-review evidence. They are now to be satisfied against the Founder-selected SQLite direction rather than an assumed pre-existing Runtime database.
