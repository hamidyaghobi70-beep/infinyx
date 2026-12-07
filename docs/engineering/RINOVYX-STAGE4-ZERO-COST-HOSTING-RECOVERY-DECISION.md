# RINOVYX — Stage 4 Zero-Cost Hosting and Recovery-Control Decision

- **Document ID:** `RINOVYX-DECISION-STAGE4-FREE-HOST-001`
- **Version:** 1.0
- **Date:** 2026-12-07
- **Status:** FOUNDER DELEGATED CANDIDATE SELECTION — CONDITIONAL DESIGN DECISION
- **Related documents:** `RINOVYX-ARCH-STAGE4-001`, `RINOVYX-CONTRACT-STAGE4-HOST-RECOVERY-001`, `RINOVYX-ASSESS-STAGE4-ANTIROLLBACK-FREE-001`, `RINOVYX-DESIGN-STAGE4-SOD-001`
- **Implementation authorization:** NOT GRANTED
- **Provider connection/configuration:** NOT AUTHORIZED

## 1. Decision

Based on the Founder instruction to select the lowest-cost viable candidate, adopt the following as the **preferred zero-cost evaluation topology**, subject to the gates in this document:

1. **Cloudflare Workers Free + SQLite-backed Durable Objects** — candidate control-plane ledger for recovery-generation state and, only if later proven technically adequate, aggregate key-use reservation coordination.
2. **GitHub Free protected branch/ruleset in the existing public repository** — candidate external recovery-generation witness, containing opaque generation commitments and non-sensitive metadata only.
3. **Memory persistence remains a separate local, file-backed SQLite store** on the eventual managed host. Cloudflare Durable Objects are not a drop-in replacement for the existing Node.js `node:sqlite` Memory adapter.
4. **Encryption and index keys remain host-managed secrets**, outside the database, backups, GitHub, and source control. No selected free provider is assumed to provide adequate independent key custody merely because it offers secret storage.

This is a candidate selection for design and feasibility work, not a production-host approval or operational deployment decision. It does not create a Cloudflare project, namespace, GitHub ruleset, account, key, credential, or provider connection.

## 2. Current free-tier evidence

The official Cloudflare documentation currently lists the following relevant Workers Free limits:

- Workers: 100,000 requests per day; 10 ms CPU time per request; 128 MB memory.
- SQLite-backed Durable Objects: 5 GB storage per account; 5 million SQL rows read per day; 100,000 rows written per day; Free supports SQLite-backed Durable Objects.
- Exceeding included limits can cause the affected operations to fail. The application must fail closed and remain LOCKED when a required control-plane operation cannot complete; it must not silently bypass the control plane or switch to local-only accounting.

Official references:
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/durable-objects/platform/limits/
- https://developers.cloudflare.com/workers/platform/pricing/

GitHub documentation states that rulesets and protected branches are available for public repositories on GitHub Free. Repository administrators can create or edit rulesets; bypass permissions can be granted to eligible actors. Therefore, a GitHub witness is not immutable against an authorized administrator or account compromise.

Official references:
- https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets
- https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/creating-rulesets-for-a-repository
- https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches

Limits and pricing must be rechecked before any implementation because provider plans and quotas can change.

## 3. Why this split is selected

- It uses documented free-tier capabilities for a low-volume control-plane feasibility candidate.
- GitHub can provide an externally observable commit history for recovery-generation events, but not a per-write counter or transactional nonce allocator.
- Cloudflare Durable Objects offer SQLite-backed transactional state and can be evaluated for the control ledger, but their own backup/restore and administrative rollback domain must be included in the threat model.
- The existing local Memory SQLite persistence boundary remains independent from the control plane and audit persistence.
- No single component is treated as simultaneously providing durable Memory storage, immutable anti-rollback proof, key custody, and global nonce accounting.

## 4. Required separation of responsibilities

- **Founder/System Owner:** approves policy, appointments, and exceptional recovery.
- **Independent Recovery Custodian (IRC):** a real, separately appointed person who independently validates recovery evidence and co-approves sensitive recovery.
- **Runtime Operator/Service Identity:** operates the service; has no GitHub witness administration/bypass or key-export authority.
- **GitHub Witness Maintainer:** administers witness protections and performs only approved witness updates; must be separate from routine runtime administration.
- **Key Custodian:** controls host-managed key provisioning/recovery/rotation under dual control.
- **Audit Observer:** read-only evidence review.

The IRC is **not appointed** by this decision. No human identity can be selected responsibly without the Founder identifying or confirming that person. The IRC must not be the Runtime Operator. Different usernames do not establish independence when the same person controls the underlying accounts.

At minimum, Founder and IRC must separately approve restore/clone/rollback, generation advance, witness bypass, key rotation/revocation, and re-enabling writes after uncertain recovery state. The executor must not be the sole approver.

## 5. Conditions before the candidate can be considered operationally acceptable

1. A named IRC is appointed and has independent reachability and documented authority.
2. The GitHub witness administration/bypass identity is independent of Cloudflare runtime/deployment administration.
3. The actual Cloudflare API contract is reviewed for transactional generation updates, idempotency, ambiguous outcomes, restore/rollback behavior, and least-privilege service identity.
4. The GitHub witness format, freshness verification, signed/verified commit identity, branch protection, bypass policy, and outage behavior are specified and tested.
5. The control-plane state is demonstrably outside the Memory database backup/clone rollback domain.
6. Aggregate AES-GCM invocation and cumulative-block accounting is proven across all instances; exact lower operational thresholds are independently reviewed.
7. Host-managed encryption and index key custody, recovery, rotation, revocation, and loss behavior are independently established.
8. Free-tier quota exhaustion, account suspension/loss, provider outage, and API ambiguity all produce LOCKED/HOLD without fallback.
9. The eventual managed host supports the local Node.js file-backed SQLite Memory store with persistent storage, exclusive single-writer semantics, protected backup paths, and host-managed secret injection.
10. A real recovery tabletop exercise is completed with the appointed roles and evidence recorded.

If any mandatory separation or rollback-safety guarantee cannot be enforced on the free tier, reject that component as a security control rather than paying for it implicitly or claiming that it is adequate.

## 6. Explicit non-decisions

- This does not select Cloudflare as the final production application host.
- This does not authorize migration of the existing Memory store to Durable Objects.
- This does not establish a KMS or independent key custody solution.
- This does not prove anti-rollback security or global nonce accounting.
- This does not appoint the IRC, GWM, KC, Runtime Operator, or Audit Observer.
- This does not configure GitHub rulesets, branch protections, bypass lists, Cloudflare resources, secrets, or credentials.
- This does not authorize code, tests, migration, provider connection, runtime wiring, merge, release, or deployment.

## 7. Current status

- Preferred free evaluation topology: **SELECTED CONDITIONALLY**.
- Cloudflare Workers Free + SQLite Durable Objects: **CANDIDATE; NOT CONNECTED OR CREATED**.
- GitHub Free public-repository witness: **CANDIDATE; NOT CONFIGURED OR ACTIVE**.
- Local file-backed SQLite Memory store: **RETAINED AS A SEPARATE ARCHITECTURAL LAYER**.
- Independent Recovery Custodian: **PENDING FOUNDER APPOINTMENT**.
- Provider-specific permission and rollback feasibility: **NOT VERIFIED**.
- Key custody and aggregate nonce accounting: **OPEN**.
- WP3 implementation: **NOT AUTHORIZED**.
- Live provider operations, account/resource creation, keys, credentials, migration, runtime wiring, merge, release, and deployment: **NOT AUTHORIZED / HOLD**.

## 8. Next bounded action

Perform a documentation-only provider-contract and permission feasibility review for the selected Cloudflare/GitHub free-tier topology. The review must identify any guarantee that cannot be met without paid services or a separately appointed custodian. Do not connect accounts or configure resources. The Founder must separately appoint the IRC before any real tabletop exercise or operational recovery workflow can be validated.
