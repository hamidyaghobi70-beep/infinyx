# INFINYX Document Control and Recovery Policy

**Document ID:** INFINYX-GOV-DOC-001  
**Version:** 1.0.0  
**Status:** Proposed — requires founder approval before becoming mandatory policy  
**Applies to:** Architecture, engineering, security, operations, release, review, and governance documents  
**Canonical registry:** [registry.md](./registry.md)

## 1. Purpose

Prevent loss, ambiguity, silent replacement, and unverifiable recovery of project-critical documents. A document is not considered controlled merely because a copy exists somewhere in chat, a pull request, a local workspace, or an unindexed branch.

## 2. Single source of truth

1. Every controlled document MUST have one stable Document ID and one canonical path recorded in the registry.
2. The registry MUST record title, Document ID, version, status, owner, canonical path, last verified commit SHA, authority level, and any superseded document.
3. Links in PRs, reports, and release checklists MUST point to the canonical path and a commit-pinned URL when used as evidence.
4. Copies are references only. If copies differ, the registry-designated canonical version governs; the discrepancy MUST be recorded and resolved.
5. A document MUST NOT be silently renamed, moved, overwritten, or deleted. Such changes require a history-preserving commit and a registry update in the same PR.
6. No document may be called "official", "approved", "normative", or a specific version unless its authority, approval, and version are evidenced in the repository.

## 3. Document lifecycle

Allowed statuses:
- **DRAFT** — work in progress; not authoritative.
- **PROPOSED** — submitted for review; not implementation or release authority.
- **APPROVED** — approved by the named authority, with approval evidence and date.
- **ACTIVE** — current approved governing version.
- **SUPERSEDED** — retained for history and linked to its successor.
- **WITHDRAWN** — formally withdrawn; reason and approval recorded.
- **MISSING** — required artifact is not present or cannot be verified. This is a blocker, not permission to reconstruct it as if original.

Status changes require a registry update and evidence. A reviewer's comment is not approval unless it is an explicit recorded approval of the exact document version.

## 4. Mandatory document intake

For every new or received critical document:
1. Preserve the original file unchanged.
2. Record the source, sender/issuing authority, received date, original filename, declared version, and any signature/approval evidence.
3. Compute and record a SHA-256 checksum for the preserved original.
4. Add it to the canonical path and registry in a dedicated commit.
5. Verify the committed file by reading it back from GitHub and comparing its checksum.
6. Add a human-readable index entry and link it from the relevant architecture/release documents.

Screenshots, chat excerpts, summaries, and paraphrases MUST NOT replace the original normative source.

## 5. Change control

- All edits to controlled documents MUST use pull requests; no direct edits to the protected default or integration branch.
- PRs MUST identify Document IDs, old/new versions, reason for change, author, reviewer, and whether the change is normative or editorial.
- Normative changes require approval from the document owner and the designated project authority.
- Superseded versions remain available in Git history and are explicitly marked; do not erase or rewrite history.
- Any PR that changes a canonical document MUST update the registry and relevant cross-links in the same PR.

## 6. Backup and recovery

Git history is necessary but is not a complete backup strategy. The project MUST maintain:
1. The canonical Git repository with protected branches and reviewed changes.
2. A periodic, read-only mirror or repository archive in a separately administered location.
3. A release-document bundle containing the registry, all ACTIVE/APPROVED normative documents, checksums, and the exact source commit SHA.
4. A recovery test at least once per release cycle: restore the bundle into a clean location, verify checksums, and confirm every registry path resolves.
5. A named custodian and a recorded date for the last successful backup and restore test.

Do not store credentials, private keys, personal data, or other secrets in document bundles. Backup location and access controls must be recorded without exposing secret values.

## 7. Automated and manual release gates

A release candidate MUST be blocked if:
- a required normative document is MISSING or has an unresolved authority/version conflict;
- any ACTIVE/APPROVED registry entry points to a missing path;
- a recorded checksum does not match the preserved original;
- the release evidence bundle omits a required document or exact source SHA;
- the latest backup/restore evidence is absent or overdue under the project's approved retention schedule.

CI SHOULD validate registry syntax, required metadata, canonical-path existence, commit-pinned links, and checksums for committed originals. Until such a CI validator is implemented and green, the release owner MUST complete and attach a manual verification report. A green build does not by itself prove document authority or completeness.

## 8. Recovery of a missing document

When a required document is missing:
1. Open a tracked issue with Document ID, expected title/version, last known path/SHA, last known custodian, and evidence of prior existence.
2. Search repository history, branches, tags, releases, PRs, issue attachments, approved archives, and authorized external source locations.
3. Preserve every candidate copy; compare content and checksums. Do not overwrite candidates.
4. Ask the original issuing authority/owner to confirm the authoritative version.
5. If the original cannot be recovered, record **MISSING** permanently for that original and create a separately identified replacement proposal. A reconstruction MUST be labeled "RECONSTRUCTED — NOT THE ORIGINAL" and requires explicit approval.
6. Keep the affected release gate open until the project authority explicitly accepts the replacement or waives the requirement in a recorded decision.

## 9. Authority and audit

The founder/project authority retains final approval of policy adoption, normative document status, waivers, and release gates. Repository access does not imply approval authority. Every exception must state its scope, rationale, approver, date, and expiry/review date.

## 10. Initial rollout

This policy is proposed on a dedicated branch and is not yet active. Before adoption, the project authority must:
- approve this policy;
- nominate a document custodian and backup custodian;
- approve the backup destination, retention schedule, and restore-test cadence;
- review and approve the CI registry validator implementation included with this proposed policy.

Until then, this policy is a proposed preventive control and MUST NOT be represented as already enforced.
