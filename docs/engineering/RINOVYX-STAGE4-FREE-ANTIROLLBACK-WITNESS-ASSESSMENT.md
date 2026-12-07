# RINOVYX — Free Anti-Rollback Witness Feasibility

- **Document ID:** `RINOVYX-ASSESS-STAGE4-ANTIROLLBACK-FREE-001`
- **Version:** 1.0
- **Status:** CONDITIONAL DESIGN OPTION — NOT CONFIGURED
- **Date:** 2026-12-07
- **Implementation authorization:** NOT GRANTED

## 1. Objective

Determine whether a zero-cost independent witness can detect rollback of the Cloudflare Durable Objects control ledger. This witness is not the Memory database, not the encryption-key store, and not the high-frequency nonce ledger.

## 2. Candidate: protected GitHub append-only generation witness

The existing repository `hamidyaghobi70-beep/infinyx` was inspected through the connected GitHub account and is currently public. GitHub documents that branch protection and rulesets are available for public repositories on GitHub Free. Relevant rules include blocking force pushes and restricting branch deletion/updates.

A dedicated witness branch could hold only minimal non-secret generation commitments, for example:
- protocol and witness format version;
- opaque database identity;
- monotonically increasing recovery generation;
- key ID identifier (never key material);
- Cloudflare control-ledger identity;
- recovery event identifier;
- timestamp and operator authorization reference;
- hash of the previous witness record.

The branch should be append-only in normal operation: block force pushes and deletion; restrict updates to a narrowly scoped writer; require reviewed pull requests where compatible with the runtime recovery workflow; retain signed commit provenance. No credentials, customer records, encryption keys, payloads, or sensitive operational details may be committed.

Official GitHub documentation:
- Rulesets on GitHub Free are available for public repositories: https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets
- Protected branches on GitHub Free are available for public repositories: https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches
- Rules can block force pushes and control branch deletion/updates: https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets

## 3. How it would detect Cloudflare rollback

The GitHub witness is updated only when a controlled recovery-generation event occurs, not for every encryption or nonce reservation.

At startup:
1. Runtime reads the latest externally protected witness generation.
2. Runtime reads the Cloudflare Durable Object generation and its database/key identity binding.
3. Exact identity and generation must match.
4. A Cloudflare state older than the witness is stale and remains LOCKED.
5. A Cloudflare state newer than the witness is also rejected until a documented recovery authorization is completed.
6. Only a matching state can proceed to key-use budget and integrity checks.

During recovery, a new generation must be committed to the protected witness under the approved recovery procedure before the Cloudflare control ledger is allowed to authorize writes. Ordering and crash/ambiguous-response handling must be specified and tested before implementation.

This design is a rollback detector, not a cryptographic proof that GitHub itself cannot be altered.

## 4. Critical limitations

- Repository administrators can change repository protections. If the same principal controls the Cloudflare account, GitHub repository, branch rules, and all recovery credentials, the witness is not an independent trust boundary.
- A separate named custodian or separate administrative principal must control witness protection/bypass permissions. This is currently unresolved.
- The repository is public. Witness records must contain only opaque identifiers and non-sensitive hashes; metadata leakage must be reviewed.
- GitHub is not a low-latency transactional counter. It must not be used for each nonce reservation or per-write accounting.
- GitHub API availability/rate limits and commit latency make it unsuitable as the primary runtime ledger.
- Branch protection/rulesets do not by themselves guarantee immutability against an authorized administrator or account compromise.
- The design must define how a runtime obtains a trustworthy latest witness (authenticated API/TLS, pinned repository/branch identity, commit verification, freshness checks, and outage fail-closed behavior).
- If the witness cannot be made administratively independent, this candidate must be rejected as a security control rather than treated as sufficient.

## 5. Other free database candidates

### Upstash Redis Free

Official pricing currently lists one free database, 250 MB, 500,000 commands/month, and 10 GB monthly bandwidth. Persistence is documented, but Upstash also supports restoring backups; therefore persistence is not an anti-rollback guarantee. It may be a low-volume transactional/atomic-counter candidate only after validating exact transaction semantics, global atomicity, restore permissions, and ambiguity handling.

Sources:
- https://upstash.com/pricing/redis
- https://upstash.com/docs/redis/features/durability
- https://upstash.com/docs/redis/features/backup

### Neon Free

Official Neon documentation lists a six-hour history window on Free (subject to the documented cap), with instant restore/time-travel features. That makes it useful for development/recovery, but it does not independently prevent a privileged rollback of its own state.

Sources:
- https://neon.com/docs/introduction/plans
- https://neon.com/docs/postgres/backup-restore/history-window

### Supabase Free

Supabase Free includes a hosted Postgres database but does not include automatic backups or PITR; free projects may be paused after inactivity. This is less suitable as a critical always-on recovery authority without manual operational controls.

Sources:
- https://supabase.com/pricing
- https://supabase.com/docs/guides/platform/backups

## 6. Preliminary architecture

Potential zero-cost split for a limited non-production feasibility study:
- Cloudflare SQLite-backed Durable Object: primary low-volume transactional control ledger and aggregate per-key usage reservations.
- GitHub protected append-only branch: generation witness updated only during authorized recovery events.
- Separate host-managed key custody: still unresolved; neither service is assumed to be a KMS substitute.
- Dedicated human recovery custodian: required to provide administrative separation; not yet named.

This is not yet a production-safe design. It remains conditional on proving administrative separation, witness freshness/verification, recovery ordering, and failure behavior.

## 7. Required decisions and gates

1. Name an independent recovery custodian or explicitly reject the GitHub witness approach.
2. Decide whether the witness can be held in a separate public repository/account without exposing sensitive metadata.
3. Define exact branch/ruleset controls and bypass policy.
4. Define the signed witness record and verification procedure.
5. Define startup freshness and outage behavior.
6. Test Cloudflare rollback, stale witness, newer witness, concurrent recovery, lost API response, and account-access loss.
7. Independently review whether the combined design satisfies the threat model.

## 8. Current status

Cloudflare Workers Free + SQLite Durable Objects: conditional candidate only.
GitHub protected branch witness: conditional candidate only.
Upstash Redis Free: secondary candidate only; not anti-rollback proof.
Neon/Supabase Free: not selected.
Recovery custodian: PENDING.
Witness ruleset: NOT CONFIGURED.
Cloudflare project/namespace: NOT CREATED.
Provider connection: NOT AUTHORIZED.
WP3 implementation: NOT AUTHORIZED.

This document is documentation and feasibility analysis only. No GitHub ruleset/branch protection, Cloudflare project, namespace, Upstash/Neon/Supabase resource, key, code, tests, migration, or runtime configuration was created or changed.


## 9. Founder decision — independent recovery custody

**Founder decision (2026-12-07): APPROVED IN PRINCIPLE.** An independent recovery custodian is required for the proposed GitHub generation witness and must be administratively separate from routine Cloudflare runtime/deployment access.

This approval establishes the governance requirement only. It does not name or appoint a person. The custodian's identity, GitHub account, access scope, recovery procedure, and backup/delegation arrangement remain **PENDING**. Until those details are explicitly confirmed and the protections are independently verified, the GitHub witness remains a conditional design candidate and must not be relied on as an active anti-rollback control.

No repository ruleset, branch protection, account, cloud resource, credential, or provider connection was configured by this decision. WP3 remains NOT AUTHORIZED.
