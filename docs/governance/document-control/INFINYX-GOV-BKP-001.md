# INFINYX-GOV-BKP-001 — Independent Backup and Recovery Plan

- **Document ID:** INFINYX-GOV-BKP-001
- **Version:** 1.0.0
- **Status:** PROPOSED — pending founder approval
- **Owner:** Founder-appointed document custodian (not yet appointed)
- **Scope:** Canonical project documents and repository history for INFINYX
- **Related controls:** INFINYX-GOV-DOC-001; INFINYX-GOV-DOC-REG-001

## 1. Purpose

Prevent a single repository, account, branch, or operator error from becoming the only point of failure for critical project documents. This plan defines the minimum design and evidence required before the project may claim that an independent backup and recovery capability is operational.

This is a proposal only. It does not configure a storage provider, create credentials, copy repository data, or prove that any backup or restore has occurred.

## 2. Required backup architecture

The approved implementation must provide all of the following:

1. **Independent failure domain:** at least one backup copy must live outside the GitHub repository and outside the same GitHub account/control plane. A second repository under the same account alone does not satisfy this requirement.
2. **Versioned snapshots:** preserve Git history (preferably a Git bundle) and a separate export of the canonical document registry and all registered canonical documents.
3. **Integrity manifest:** each snapshot must include creation time in UTC, source repository, source commit SHA, registry version, file paths, SHA-256 checksums, and snapshot format/version.
4. **Encryption:** encrypt data in transit and at rest. Encryption keys must be controlled separately from the backup storage account; never commit credentials or keys to the repository.
5. **Immutability and retention:** enable object versioning or write-once retention where supported. Define retention periods and deletion authority before activation.
6. **Access control:** least-privilege service identity, MFA for human administrators, audit logging, and at least two founder-approved recovery custodians.
7. **Failure alerting:** alert a designated maintainer when a scheduled backup fails, is overdue, or fails integrity verification.

## 3. Backup contents and exclusions

### Include

- Git repository history for the approved project branches and tags.
- Canonical document registry and every document marked APPROVED or ACTIVE.
- Required governance, architecture, security, lifecycle, release, and operational records.
- A machine-readable manifest and checksum list.

### Exclude by default

- API tokens, passwords, private keys, signing keys, OAuth refresh tokens, and other secrets.
- Unreviewed local workstations, caches, build outputs, and temporary artifacts.
- Personal data not required for project continuity.

If any secret-bearing material is discovered in a proposed backup set, stop the job and resolve it through the project's secret-handling process; do not copy it into the backup.

## 4. Proposed service objectives

These are proposed targets for founder approval, not current measured capabilities:

- **RPO:** no more than 24 hours of document/repository changes lost.
- **RTO:** restore access to the canonical document set within 4 hours after an authorized recovery decision.
- **Backup frequency:** at least daily, plus a snapshot before and after any approved governance or release-baseline change.
- **Integrity verification:** after every backup and before every restore.

## 5. Restore procedure

1. Obtain explicit authorization from the founder or formally delegated recovery authority.
2. Identify the latest known-good snapshot and verify its manifest and SHA-256 checksums.
3. Restore into an isolated location first; never overwrite the live repository as the first recovery action.
4. Compare the restored Git refs, commit history, registry, and document checksums against the manifest.
5. Reconcile documents with the registry. Preserve missing/uncertain items as MISSING; never infer approval from presence in a backup.
6. Obtain a second-person review of the restored set.
7. Only after review, propose a PR to reinstate approved files. No direct push to main, merge, release, or deployment is implied.
8. Record the incident, snapshot ID, source SHA, verification results, approvers, timestamps, and any data loss.

## 6. Recovery tests and acceptance gates

The capability is **not operational** until all gates below have evidence:

- [ ] Founder approves this plan and appoints a primary custodian and a backup custodian.
- [ ] Founder selects an independent storage provider/account and approves its data location and retention.
- [ ] Least-privilege access and MFA are configured; credentials are stored outside the repository.
- [ ] A real snapshot is created from a named source commit.
- [ ] Manifest and SHA-256 verification pass on the stored copy.
- [ ] A restore is performed into an isolated location from the independent copy.
- [ ] Restored files and Git history are verified against the manifest.
- [ ] A recovery report is committed with evidence links and reviewer identity.
- [ ] A recurring schedule and failure alert are enabled and tested.

Until all gates pass, registry status must remain PROPOSED and project status must say **independent backup not yet operational**.

## 7. Recovery drill cadence

After activation, run a restore drill at least quarterly and after material changes to backup tooling or storage. A successful upload is not a successful recovery test. Record measured RPO/RTO, checksum results, missing files, operator, reviewer, and corrective actions.

## 8. Authority and safety boundaries

- Founder retains final authority to approve provider, data residency, custodians, retention, and activation.
- No credentials, billing, provider account, or external storage may be created or modified without explicit authorization.
- Parvaneh's repository read/write permission does not imply backup-provider or release authority.
- This plan does not authorize changes to `main`, merges, releases, tags, or deployments.
- A backup is evidence of preservation, not evidence that a document is authentic, current, approved, or applicable.

## 9. Current implementation state

As of this proposal:
- No independent backup provider or account has been selected.
- No backup credentials or automated backup job have been configured.
- No independent snapshot or restore drill is claimed.
- The original `INFINYX-SHUTDOWN-TIMEOUT-v6.2` remains MISSING / NOT RECOVERED.

**Current verdict: DESIGN PROPOSED — NOT IMPLEMENTED — NOT RESTORE-VERIFIED.**
