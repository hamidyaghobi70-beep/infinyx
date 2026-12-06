# RINOVYX Documentation Hub

This directory is the organized documentation area for RINOVYX.

## Status rules
- `APPROVED`: explicit Founder approval is recorded in the document or authoritative decision record.
- `DRAFT`: incomplete or not approved; not an implementation authority.
- `UNDER_REVIEW`: technical or integrated review is pending.
- `SUPERSEDED`: retained for history and replaced by a later identified version.
- `IMPORTED — STATUS UNVERIFIED`: copied from a verified repository snapshot; import does not imply technical approval or Founder approval.
- `READ-ONLY AUDIT`: records findings from repository evidence; it does not implement remediation.

No document becomes approved merely by being copied here. Preserve source history and version lineage. Do not delete legacy documents.

## Categories
- [00 — Governance](00-governance/README.md)
- [01 — Product](01-product/README.md)
- [02 — Architecture](02-architecture/README.md)
- [03 — Infrastructure](03-infrastructure/README.md)
- [04 — Operations](04-operations/README.md)
- [05 — Finance](05-finance/README.md)
- [06 — Security](06-security/README.md)
- [07 — Testing](07-testing/README.md)
- [08 — Audits](08-audits/README.md)
- [09 — Roadmap](09-roadmap/README.md)
- [99 — Archive](99-archive/README.md)

## Import and registration provenance
The initial set of 20 RINOVYX-named documents was copied without content changes from repository commit `a822257c4fd3bc3f119e199c0e299d393fc8fa1c` (merged PR #155 snapshot). Thirteen additional source/audit/design records were selectively reconciled from identified branches and read-only reviews. Duplicate branch copies were not imported; superseded records are retained in `99-archive/`. See [DOCUMENT-REGISTER.md](DOCUMENT-REGISTER.md) for exact paths, status and source provenance.

## Current baseline

See [RINOVYX-DOCUMENTATION-AND-PROJECT-BASELINE-R0.1.md](08-audits/RINOVYX-DOCUMENTATION-AND-PROJECT-BASELINE-R0.1.md) for the consolidated status, approvals, implementation evidence and open findings as of 2026-12-06.

## Governance boundary
This branch is documentation-only and remains separate from `main`. It does not authorize code changes, PR #143 merge, provisioning, migrations, deployment, release, real customer data, Provider/Agent activation or real financial operations.
