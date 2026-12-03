# RINOVYX Brand Transition & Naming Policy

**Document ID:** RINOVYX-BRAND-TRANSITION-001  
**Version:** 1.0  
**Effective date:** 2026-12-03  
**Status:** FOUNDER APPROVED — DOCUMENTATION TRANSITION AUTHORIZED  
**Repository:** `hamidyaghobi70-beep/infinyx`  
**Implementation scope:** Documentation and naming governance only

## 1. Purpose

This policy establishes RINOVYX as the parent brand for the wider technology and AI ecosystem and defines a controlled transition from the historical INFINYX name in project documentation. The transition must preserve technical correctness, historical traceability, audit evidence, and repository integrity.

The brand tagline selected by the Founder is:

> آینده همین‌جاست.

The descriptive brand line may be written as **RINOVYX — AI & Technology Ecosystem**. This is a positioning statement, not a claim of legal registration or trademark clearance.

## 2. Founder decision and naming hierarchy

1. **RINOVYX** is the parent brand and the primary identity for the overall ecosystem.
2. **INFINYX** remains a legacy project/product identifier wherever it currently names an implemented product, Core Engine, module, repository, package, API, technical namespace, or historical artifact.
3. No product, module, service, repository, package, API, executable, or technical identifier is renamed solely by this policy.
4. A future decision to rename or retire the INFINYX product identity requires a separate explicit Founder decision and a technical impact assessment.

## 3. Documentation migration rules

### 3.1 New documents

New ecosystem-level strategy, governance, business, brand, and cross-product documents must use RINOVYX as the parent-brand name.

Where a document concerns the existing INFINYX product or its implementation, use wording such as **“RINOVYX ecosystem — INFINYX product/Core Engine”** on first reference, then use the technically precise product name throughout.

### 3.2 Existing registered documents

1. Do not overwrite, delete, or silently rename historical approved, registered, audited, or decision-bearing documents.
2. Preserve their original contents, paths, commit history, document IDs, version identifiers, audit findings, approvals, and SHA references.
3. When an existing document needs a brand-level update, publish a new revision or successor document. The new revision must identify the prior document ID/version and explain the naming change.
4. Update only brand-level references that do not alter technical meaning, contractual meaning, security boundaries, approval status, or historical facts.
5. Keep exact legacy names in quoted evidence, test fixtures, commit references, PR titles, audit records, and other immutable historical context.

### 3.3 Required migration metadata

Every revised or successor document must include, where applicable:

- Previous document ID and version.
- Previous path and source commit/blob reference, if known.
- New document ID/version and path.
- A concise change note: “Parent-brand naming aligned from INFINYX to RINOVYX; technical product identifiers remain unchanged.”
- Any unresolved legal, operational, or technical dependency.

## 4. Technical and repository safeguards

This policy does **not** authorize changes to:

- Source code, runtime behavior, tests, configuration, environment-variable names, database schemas, API routes, package names, import paths, or technical namespaces.
- GitHub repository name/slug, branch names, tags, releases, PR history, commit messages, or immutable audit evidence.
- Domains, DNS, certificates, email identities, OAuth/provider registrations, app-store listings, payment-provider accounts, or external integrations.
- Legal entity ownership, trademark filings, domain registrant details, or other legal registrations.

Any such change requires a separate scoped plan, impact analysis, and explicit authorization.

## 5. Brand and legal status

The Founder’s brand selection establishes an internal naming decision only. It does not establish that RINOVYX is legally available, registered as a trademark, owned by a company, or available in every jurisdiction or domain zone.

Before public commercial launch, perform appropriate trademark and domain checks in the relevant jurisdictions and register/secure the required rights in the intended owner’s name. Do not represent a domain search result as proof of trademark availability.

## 6. Migration sequence

1. Record this policy as the controlling naming rule.
2. Inventory existing documents and classify each as:
   - parent-brand / ecosystem-level;
   - INFINYX product or technical documentation;
   - immutable historical, audit, approval, or evidence record.
3. Prepare a migration register mapping each eligible document to its successor revision.
4. Revise eligible parent-brand documents in a separate documentation change set, preserving prior versions and references.
5. Independently verify links, IDs, version history, technical identifiers, and approval labels before any proposed merge.
6. Do not merge, publish a release, or deploy as part of this policy.

## 7. Approval boundaries

The Founder has approved RINOVYX as the parent brand and authorized the controlled documentation transition described here.

This approval does not authorize product/code renaming, repository renaming, external account changes, legal filings, domain purchases, releases, deployments, or merging a pull request. Each remains subject to its own explicit authorization.

## 8. Decision record

**Decision:** Adopt RINOVYX as the parent brand; retain INFINYX as the existing product/technical identifier pending a separate decision.  
**Approved by:** Founder  
**Approval date:** 2026-12-03  
**Transition principle:** Preserve history; revise forward; do not silently rewrite technical identity.
