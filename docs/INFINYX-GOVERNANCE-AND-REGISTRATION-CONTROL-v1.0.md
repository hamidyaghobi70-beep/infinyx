# INFINYX-GOVERNANCE-AND-REGISTRATION-CONTROL-v1.0

**Status:** Project working-governance rule  
**Applies to:** INFINYX repository documentation, source changes, reviews, and operational actions  
**Official documentation branch:** `docs/infinyx-documentation-baseline`

## 1. Purpose

This document consolidates the project rules established for branch management, document registration, technical approval, and operational authorization. It is a governance and reporting rule. Recording this document does not itself constitute technical approval or permission to execute any operation.

## 2. Branch management standard

| Branch | Responsibility |
| --- | --- |
| `main` | Stable code and accepted releases |
| `docs/infinyx-documentation-baseline` | All official project documentation |
| `feature/*` | Development of new capabilities |
| `fix/*` | Bug fixes and corrective changes |
| `integration/*` | Integration and compatibility review |

Rules:
- New and updated official project documents must be registered only on `docs/infinyx-documentation-baseline`.
- Code development must take place on appropriate working branches, such as `feature/*` or `fix/*`, and proceed through a Pull Request.
- Source changes must not be made directly on `main`.
- Code changes require the applicable technical review and approvals before merge.
- The `main` branch remains the reference for stable code and accepted releases.

## 3. Three independent control statuses

Every document and action must be reported using all three fields:

- `REGISTRATION STATUS`
- `TECHNICAL APPROVAL STATUS`
- `OPERATIONAL AUTHORIZATION STATUS`

These statuses are independent. None implies, substitutes for, or automatically upgrades another. Silence, lack of objection, or approval of a different subject must never be interpreted as authorization.

### 3.1 Registration status

A document may be reported as registered only when both conditions are satisfied:

1. A valid Git commit SHA for the document change is available.
2. The committed file is successfully fetched/read back from the official branch, `docs/infinyx-documentation-baseline`.

Until both conditions are met, the exact status is:

`NOT VERIFIED AS REGISTERED`

A claimed action, local draft, tool invocation, or commit response without successful read-back is insufficient. Registration confirms repository presence only; it does not certify correctness, security, acceptance, or readiness.

### 3.2 Technical approval status

Technical approval is separate from registration and may be reported only after substantive review of the document or change and its relevant technical evidence. A document being committed, present on GitHub, or described as complete does not constitute technical approval.

If review or evidence is incomplete, report the status as pending, not approved, or otherwise accurately unresolved. Do not infer approval.

### 3.3 Operational authorization status

Operational authorization requires explicit, independent authorization from the Founder for the relevant operation. It cannot be inferred from document registration, technical approval, silence, prior permission for another task, or a general project statement.

## 4. Restricted operations

The following actions require their own applicable authorization and must not be performed merely because a document or rule has been recorded:

- Merge
- Release
- Deploy
- Agent activation

No source-code change, commit, push, merge, release, deploy, or Agent activation is authorized by a documentation-only instruction unless that specific action is independently and explicitly authorized.

## 5. Documentation-only scope

A request to register or record governance rules authorizes only the explicitly requested documentation operation. It does not authorize application-source changes, modifications to pull requests, merges, releases, deployments, or runtime/Agent changes.

The registration of a document must never be represented as technical acceptance or operational permission.

## 6. Required reporting format

For each document or action, report:

- **REGISTRATION STATUS:** `REGISTERED` only with a valid commit SHA and successful GitHub read-back from the official documentation branch; otherwise `NOT VERIFIED AS REGISTERED`.
- **TECHNICAL APPROVAL STATUS:** `APPROVED` only after substantive review and supporting technical evidence; otherwise report the actual pending/not-approved state.
- **OPERATIONAL AUTHORIZATION STATUS:** `AUTHORIZED` only when explicit independent Founder authorization for that operation exists; otherwise `NOT AUTHORIZED` or `PENDING`, as applicable.

When registration is verified, include the commit SHA, exact branch, file path, and read-back confirmation. Never report an unverified state as verified.

## 7. Precedence and interpretation

This policy consolidates the project instructions stated for INFINYX branch management and document/action controls. Where a specific operation has stricter security requirements or requires a separate approval, those requirements remain in force. This document does not override security gates, technical acceptance criteria, or separately required Founder authorization.

---

**Registration note:** This file records project governance rules only. Its presence in the repository does not imply technical approval or operational authorization.
