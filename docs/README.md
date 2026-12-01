# INFINYX Documentation Index

- Repository: `hamidyaghobi70-beep/infinyx`
- Documentation bundle source branch: `docs/founder-architecture-documentation-bundle-r0.1.0`
- Current documentation review branch: `docs/core-integration-map-r0.1.0`
- Scope: documentation organization only
- Status: curated documentation bundle; founder and independent reviews remain pending where marked below
- Last organized: 2026-12-01

## 1. How to use this documentation set

1. Start here, then read the architecture documents relevant to the domain.
2. Use governance documents for authority, decisions, review status, and controls.
3. Treat versioned source documents as historical baselines unless a reviewed successor explicitly supersedes them.
4. Do not treat a draft, reconstructed document, passing CI result, or documentation commit as implementation or operational authorization.
5. The four reconstructed documents listed below are not verbatim source recoveries and require source verification and Founder review.

## 2. Architecture

| Document | Purpose | Status / handling |
|---|---|---|
| `INFINYX-AM-BI-ARCH-001-R0.1.0.md` | AM / business intelligence architecture | Source-preserved reference |
| `INFINYX-AN-AI-PLATFORM-ARCH-001-R0.1.0.md` | AN / AI platform architecture | Source-preserved reference |
| `INFINYX-AUTO-ARCH-001-R0.1.0.md` | Automation architecture | Source-preserved reference |
| `INFINYX-WFINT-ARCH-001-R0.1.0.md` | AP / workflow intelligence architecture | Source-preserved reference |
| `INFINYX-COMMISSION-ARCH-003-R0.5.md` | Commission architecture and commercial baseline | Historical R0.5 baseline; preserve unchanged pending reviewed successor |
| `INFINYX-AM-AN-DEPENDENCY-REQUIREMENTS-001-R0.1.0.md` | AM/AN dependency requirements | Source-preserved supporting document |
| `INFINYX-AM-AN-SOURCE-TRACE-001-R0.1.0.md` | AM/AN source traceability | Source-preserved supporting document |
| `INFINYX-AM-AN-ARCHITECTURE-DECISION-BRIEF-001-R0.1.0.md` | AM/AN architecture decision brief | Source-preserved supporting document |
| `INFINYX-INTEGRATED-ARCHITECTURE-REFERENCE-001-R0.1.0.md` | Cross-domain integrated architecture | **RECONSTRUCTED DRAFT**; source verification and Founder review required |

## 3. Governance

| Document | Purpose | Status / handling |
|---|---|---|
| `INFINYX-AM-AN-AP-CONSISTENCY-REVIEW-001-R0.1.0.md` | AM/AN/AP consistency review | Source-preserved review record |
| `INFINYX-AUDIT-GOVERNANCE-001.md` | Audit governance policy | Proposed; Founder approval status must be checked before treating as policy |
| `INFINYX-FOUNDER-DECISION-REGISTER-001-R0.1.0.md` | Consolidated Founder decisions | **RECONSTRUCTED DRAFT**; verify against original decision sources |
| `INFINYX-ARCH-CONSISTENCY-REVIEW-001-R0.1.0.md` | Cross-document architecture consistency | **RECONSTRUCTED DRAFT**; independent review and Founder acceptance pending |
| `INFINYX-FOUNDER-ARCH-GOVERNANCE-001-R0.1.0.md` | Founder architecture and control governance | **RECONSTRUCTED DRAFT**; source verification and Founder review required |

## 4. Open PR reconciliation

See [INFINYX Open PR Reconciliation R0.1.0](governance/INFINYX-OPEN-PR-RECONCILIATION-001-R0.1.0.md) for the evidence-based comparison of PRs #119–#122, including duplicate detection, cross-document conflicts, SHA inventory, and remaining actions. The report is documentation-only; all four PRs remain Draft pending Founder disposition.

## 5. Core integration and baseline audit

See [INFINYX Core Integration Map and Baseline Audit R0.1.0](engineering/INFINYX-CORE-INTEGRATION-MAP-001-R0.1.0.md) for the read-only comparison of Core Runtime, PR #78, and PR #70; the trusted-principal, PostgreSQL/RLS, durable idempotency, audit/outbox and UNKNOWN_OUTCOME gaps; and the proposed implementation gates. It is a Draft technical assessment, not implementation authorization or proof of production readiness.

## 6. Other documentation already present on this branch

- `engineering/ISSUE-29-WINDOWS-NAMED-PIPE-TRANSPORT-DESIGN.md`: engineering design note.
- `strategy/INFINYX-MASTER-STRATEGY-V3.md`: strategy reference.

These are retained in their existing categories and are not counted among the 14-document architecture/governance bundle.

## 7. Provenance classification

### Source-preserved (10)
The AM, AN, AO, AP, Commission R0.5, AM/AN dependency, AM/AN source trace, AM/AN decision brief, AM/AN/AP consistency review, and Audit Governance documents were transferred from existing repository source files/branches.

### Reconstructed drafts (4)
The following files were reconstructed from recorded decisions and summaries because their exact original file versions were not located as standalone source files during the recovery pass:

- `architecture/INFINYX-INTEGRATED-ARCHITECTURE-REFERENCE-001-R0.1.0.md`
- `governance/INFINYX-FOUNDER-DECISION-REGISTER-001-R0.1.0.md`
- `governance/INFINYX-ARCH-CONSISTENCY-REVIEW-001-R0.1.0.md`
- `governance/INFINYX-FOUNDER-ARCH-GOVERNANCE-001-R0.1.0.md`

Do not relabel these as original, source-verified, approved, or final without evidence and review.

## 8. Required follow-up before treating the set as finalized

1. Verify reconstructed drafts against the founder's notebook/source copies and record source evidence.
2. Obtain explicit Founder review/acceptance for reconstructed drafts.
3. Conduct independent architecture and governance review; record reviewer, exact branch/head SHA, scope, findings, and disposition.
4. Reconcile Commission R0.5's historical five-unsettled-item wording with later Founder decisions in a separately versioned successor. Do not silently rewrite R0.5.
5. Resolve open commission and settlement details, including global counter decrement events, customer-cycle interaction, returns, UTC clock rules, progressive commission semantics, approved-sale evidence, and SLA exceptions.
6. Re-check the index and file inventory after any future additions or moves.

## 9. Governance boundary

This index and the documentation bundle do not authorize source-code, database, schema, runtime, configuration, agent, provider, or production financial changes. They do not authorize merge, release, or deployment. `main` remains the protected baseline and must not be changed without explicit Founder authorization.
