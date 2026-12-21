# RINOVYX V1 — Data Retention, Privacy and Deletion Policy
**Revision:** 0.1.0  
**Status:** PROPOSED PRODUCT CONTROL — LEGAL/SECURITY APPROVAL REQUIRED  
**Date:** 2026-12-13  
**Applies to:** RINOVYX platform data and seller-directed storefront order intents

## 1. Purpose and hard rules

This policy sets a data-minimization baseline for V1. It does not claim that the proposed time windows are statutory periods. Iranian counsel and the responsible tax/accounting adviser must approve the final schedule before public launch.

1. Collect only data required for the stated service purpose. Name and one contact method are sufficient for a storefront order intent; email and phone are alternatives where operationally possible.
2. Contact details are shared with the named store only after the buyer's separate, affirmative contact-sharing consent. That consent is versioned and timestamped.
3. RINOVYX is not the seller of the goods. The seller receives only the details necessary to respond to the request, fulfil its sale and handle its legal duties.
4. Do not collect national ID, bank-card data, bank credentials, sensitive personal data, or payment credentials for a buyer-to-seller direct purchase.
5. Personal identity/contact data must be encrypted at rest and in transit. V1 buyer name, email, phone and notes are now encrypted at the application boundary using AES-256-GCM before database persistence; plaintext customer fields remain redaction placeholders. A consent-gated seller API decrypts only after tenant authorization. The encryption key is a server-only environment secret and is not committed to Git. Production key provisioning, offline recovery, rotation support and independent security validation remain release gates.
6. Deletion from live systems and preservation of legally required evidence are separate actions. A legal hold must be explicit, scoped, access-restricted and time-bounded.
7. Financial and consent evidence must not be falsified or silently rewritten. Where contact data can be removed without destroying legally required evidence, remove it and preserve a minimal pseudonymous audit record.

## 2. Proposed operational retention schedule

These are conservative V1 product defaults, not a legal opinion. They must be confirmed against the seller's and platform's actual statutory recordkeeping duties before activation.

| Data class | Proposed live-system window | End-of-window action |
|---|---:|---|
| Unconfirmed/abandoned public order intent and buyer contact | 30 days after creation | Delete or irreversibly anonymize buyer name, email, phone and free-text notes; retain only non-identifying operational counters and minimal idempotency/consent audit data where justified |
| Cancelled/rejected order contact details | 90 days after closure, or later closure of an active complaint/dispute | Scrub contact details and notes unless a documented legal hold applies |
| Fulfilled order contact details | 180 days after fulfilment and closure of active support/complaint cases, whichever is later | Scrub contact details from RINOVYX; seller remains responsible for its own legally required customer records |
| Order, commission, subscription, invoice, tax and ledger evidence | Preserve for the applicable statutory period; provisional engineering baseline is 10 years after the end of the relevant financial year where the record qualifies as a commercial book/record | Keep only necessary financial, contract, tax and audit fields; encrypt, restrict access and apply legal holds |
| Contract versions and seller acceptance evidence | Same applicable contract/tax limitation and dispute period; provisional baseline 10 years where tied to financial books | Retain version, digest, actor, tenant, timestamp and evidence of acceptance; avoid retaining unnecessary buyer contact |
| Security and access logs | 12 months as a proposed operational baseline | Purge or aggregate after expiry; extend only for a documented incident, investigation or legal hold |
| Encrypted backups | Rolling 30-day operational backup window, subject to approved recovery objectives | Deleted online data must not be restored into active use; any legally required archive is segregated, offline/disconnected and destroyed when its lawful retention period ends |

**Important:** The ten-year baseline is derived from Commercial Code Article 13 for commercial books; it is not a blanket rule that all customer personal data must be retained for ten years. Counsel must determine which RINOVYX and seller records qualify and whether other tax, consumer, limitation, litigation or regulatory periods override it.

## 3. Deletion and legal-hold workflow

- Accept a deletion/correction request through a documented privacy channel and verify the request proportionately.
- Immediately remove or restrict the requested personal data in the online service where no lawful retention exception applies.
- If a statutory or judicial obligation requires preservation, move the minimum required evidence to encrypted, access-restricted, offline/disconnected archival storage. Record the legal basis, scope, owner and expiry/review date.
- Keep an online tombstone containing only a random record reference, deletion time, policy version and non-reversible audit evidence; do not keep a plain-text copy of deleted contact details in logs.
- At expiry of the statutory/judicial hold, securely erase the archive and its encryption keys according to the approved destruction procedure.
- A deletion request must not delete or rewrite immutable financial ledger entries; instead remove or pseudonymize unnecessary personal identifiers while preserving the minimum lawful financial record.
- Restore procedures must reapply deletion/tombstone records so a backup restore does not resurrect deleted personal data.

## 4. Required technical controls before launch

- Provision RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY as a server-only secret; verify offline recovery and ensure key loss cannot occur independently of database backup.
- Keep contact fields out of application logs, analytics events, exception messages, URLs and support diagnostics.
- Enforce tenant-scoped access and seller-only disclosure after explicit consent.
- Record consent purpose, exact terms version, timestamp, tenant/store, and contact-sharing scope.
- Provide data access, correction and deletion request handling.
- Implement scheduled retention processing only after legal approval, with dry-run reports, per-record reason codes, idempotency, immutable audit events and a no-delete legal-hold check.
- Ensure encrypted backups are access-restricted and deletion tombstones are replayed on restore.
- Test that a seller cannot access another seller's customer data and that revoked access cannot retrieve historical contact data.

## 5. Legal basis reviewed

The Iranian Electronic Commerce Law Article 59 requires clear purposes, proportional collection, accuracy, access/correction and a route to request deletion of personal data. The 1402/10/11 privacy directive, as amended 1402/12/21, requires a transparent privacy policy, explicit consent, purpose limitation, prompt online deletion subject to legal duties, offline/disconnected preservation only where legally required, eventual destruction after the legal period, and encryption of identity data. These requirements must be confirmed against the authoritative current text by Iranian counsel.

## 6. Release gate

**NO-GO** until:
- counsel approves the schedule and role allocation between RINOVYX and each seller;
- encryption-at-rest and key management are implemented and independently tested;
- access/correction/deletion and legal-hold workflows are implemented;
- backup restore cannot resurrect deleted personal data;
- privacy notice and explicit consent copy match the actual data flow.

No production data purge, retention worker, archival migration or key rotation is authorized by this document.
