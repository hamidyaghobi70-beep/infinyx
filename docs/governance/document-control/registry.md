# INFINYX Controlled Document Registry

**Registry ID:** INFINYX-GOV-DOC-REG-001  
**Version:** 1.0.0  
**Status:** Proposed; governed by [INFINYX-GOV-DOC-001](./INFINYX-GOV-DOC-001.md)  
**Last reviewed against repository:** 2026-12-02  
**Registry rule:** If a required document is absent, mark it MISSING. Never infer that a related draft is the original.

## 1. Critical document register

| Document ID | Canonical title / expected artifact | Version | Status | Canonical path / evidence | Authority and notes |
|---|---|---:|---|---|---|
| INFINYX-SHUTDOWN-TIMEOUT-v6.2 | Shutdown Timeout Contract | 6.2 | **MISSING** | No verified canonical file found in the repository review on 2026-12-02 | Required release evidence. Original issuer/owner and approval evidence not established. Do not substitute ENG-002. |
| INFINYX-ENG-002 | Protected Operation Shutdown and Correlation Contract | Unstated | PROPOSED | [protected-operation-shutdown-contract.md](https://github.com/hamidyaghobi70-beep/infinyx/blob/e5f76c4656ecd46b572ba9b6770e9e2012fd1038/docs/engineering/protected-operation-shutdown-contract.md) | Proposed design contract, not implementation authorization. Contains 57 proposed acceptance criteria; these are not proof that all tests exist or ran. |
| INFINYX-LIFECYCLE-MATRIX | Lifecycle Shutdown Test Matrix | Unstated | PROPOSED / VERIFY | [lifecycle-shutdown-test-matrix.md](https://github.com/hamidyaghobi70-beep/infinyx/blob/99df2574cd37eb630903aaca0242931ad0397be4/docs/engineering/lifecycle-shutdown-test-matrix.md) | Test-planning evidence; verify current content, owner, and approval before treating as normative. |
| INFINYX-OPEN-HOLD-REGISTER-001 | Open Hold Register | 001 | ACTIVE / VERIFY | [INFINYX-OPEN-HOLD-REGISTER-001.md](https://github.com/hamidyaghobi70-beep/infinyx/blob/ab829b9765d8eafe57eb6e5d3f004127ef4988eb/docs/governance/INFINYX-OPEN-HOLD-REGISTER-001.md) | Governance register; verify latest version and approving authority before release use. |
| INFINYX-CORE-ENGINE-V1-RC-READINESS | Core Engine v1 RC Readiness | Unstated | PROPOSED | [core-engine-v1-rc-readiness.md](https://github.com/hamidyaghobi70-beep/infinyx/blob/99df2574cd37eb630903aaca0242931ad0397be4/docs/releases/core-engine-v1-rc-readiness.md) | Release readiness evidence; does not itself authorize merge, release, or deployment. |
| INFINYX-GOV-BKP-001 | Independent Backup and Recovery Plan | 1.0.0 | PROPOSED | [INFINYX-GOV-BKP-001.md](./INFINYX-GOV-BKP-001.md) | Design only. No provider, external copy, automation, or restore drill is configured or claimed. |

## 2. Known missing artifact incident

### INFINYX-SHUTDOWN-TIMEOUT-v6.2

- **First confirmed missing during this review:** 2026-12-02.
- **Expected purpose:** Normative shutdown timeout behavior and acceptance contract required by the Core Engine v1 RC review.
- **Search performed:** Current PR #128 evidence, repository tree at the reviewed PR head, available branches and tags, related PRs/issues, engineering and governance docs, and public GitHub search surfaces available to the reviewer.
- **Related candidate:** INFINYX-ENG-002. It is explicitly marked "Proposed design contract — not implementation authorization", has no v6.2 version declaration, and therefore is not the missing original.
- **Recovery state:** NOT RECOVERED.
- **Required next evidence:** Original file or authoritative source URL, issuing authority, version identifier, approval/signature evidence, and SHA-256 checksum.
- **Release effect:** OPEN BLOCKER. No claim of v6.2 conformance may be made until the original is recovered or a formally approved replacement/waiver is recorded.

## 3. Evidence and provenance requirements

For each document promoted to APPROVED or ACTIVE, append:
- exact Document ID, title, version, status, owner and approver;
- canonical repository path and commit-pinned URL;
- source/issuer and received date;
- original SHA-256 checksum and repository blob/commit SHA;
- supersedes/superseded-by relation, if any;
- review evidence and approval date.

No field may be guessed. Use **UNKNOWN** or **MISSING** where evidence is unavailable.

## 4. Current operational limitations

This registry and its associated controls remain proposed and are not yet merged or adopted. An initial automated registry validator and pull-request workflow are included in this proposed branch; they validate registry metadata, duplicate IDs, status values, the required missing-artifact state, and canonical path references. They do not verify external backup integrity or restore capability.

The independent backup and recovery design is documented in INFINYX-GOV-BKP-001, but remains PROPOSED. No independent storage provider/account, external snapshot, backup credentials, automated backup schedule, named document custodian, checksum verification of an external copy, or successful restore test is claimed. These are rollout gates, not completed controls.
