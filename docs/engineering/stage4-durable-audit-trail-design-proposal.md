# Stage 4 Durable Audit Trail — Design Proposal

**Status:** Proposed; not approved for implementation  
**Scope:** Design-only documentation for the local, non-sensitive test-data direction recorded for Stage 4.  
**Runtime impact:** None. This document does not add code, migrations, dependencies, credentials, keys, or active storage behavior.

## 1. Purpose

Define a durable audit record that can help detect accidental corruption, missing records, and unauthorized modification of an audit history. The proposal is separate from the PostgreSQL operation/event tables and does not replace their transaction guarantees.

A hash chain can make changes detectable when a trusted earlier checkpoint is available. By itself, it cannot prove that the latest records were not deleted, nor can it stop an actor who can rewrite the entire file and every locally stored checkpoint.

## 2. Proposed record model

Each audit record should have a versioned, canonical representation containing at least:

- schema version;
- monotonically increasing sequence within one log segment;
- event identifier;
- event type;
- operation identifier, where applicable;
- event creation time in a documented UTC representation;
- actor/source reference, clearly marked as trusted or caller-supplied;
- references to the relevant PostgreSQL operation/event identifiers;
- previous-record hash;
- current-record hash.

Do not copy secrets, credentials, personal data, raw memory values, or unrestricted request payloads into the audit trail. Prefer stable identifiers and bounded metadata. The exact allowlist of fields must be approved before implementation.

## 3. Canonicalization and hash relationship

Before hashing, serialize the approved record fields deterministically:

1. use a fixed schema version and field order;
2. define UTF-8 encoding and one documented timestamp format;
3. define how absent, null, and optional fields are represented;
4. reject unsupported values rather than silently coercing them;
5. compute the record hash over the canonical record content plus the previous-record hash.

The first record in a segment must refer to an explicitly defined segment anchor. The hash algorithm and canonicalization rules must be versioned; changing either requires a compatibility plan.

A hash chain detects edits within a checked chain. It does not independently establish who created a record or prevent full-file replacement.

## 4. Append and durability model

The initial proposal is a single-writer append model for a local test environment:

- serialize concurrent append requests through one writer;
- validate the new record and its predecessor before append;
- append one complete encoded record;
- use the platform's documented durability operation before acknowledging success;
- do not report success if the durable-write step fails;
- treat a partial final record after a crash as an incomplete tail, not as a valid event;
- never silently discard or rewrite a damaged middle section.

The exact file format, locking mechanism, filesystem assumptions, and durability primitive are implementation decisions and must be validated on the supported local operating system before code is written.

## 5. Startup verification and recovery

On opening a log:

1. verify the segment header and schema version;
2. read records in sequence order;
3. validate required fields, sequence continuity, previous-hash linkage, and each record hash;
4. identify a partial trailing record separately from corruption in the middle;
5. stop normal appends if verification finds an unexplained gap, invalid link, or middle-of-file corruption;
6. expose a bounded, non-sensitive diagnostic and require an explicit recovery procedure.

Recovery must preserve the original evidence. It must not automatically truncate, regenerate, or overwrite records to make verification pass.

## 6. Rotation and checkpoints

Rotation is necessary for bounded local storage, but its policy is not yet decided.

A future segment should include:
- a new segment identifier;
- the prior segment's final sequence and hash;
- the schema and hash-algorithm versions;
- a creation timestamp.

A checkpoint stored only beside the log is not independent evidence: an actor able to rewrite both may replace both. Stronger tamper evidence would require a separately protected checkpoint or an independently controlled destination. That is deliberately outside the current local-only approval.

Do not choose rotation size, retention duration, backup destination, or checkpoint custody in implementation until the owner approves them.

## 7. Access and data handling

- Keep the log local to the approved test environment.
- Restrict read/write access to the intended application identity and owner.
- Do not put encryption keys or secrets in the repository, CI, log, or adjacent configuration.
- Encryption at rest, key custody, rotation, and recovery remain separate owner decisions.
- Do not use real user, personal, financial, wallet, credential, or other sensitive data.
- Do not expose the log through a network listener or public/LAN endpoint.

## 8. Required tests before implementation can be considered

Design-level acceptance criteria:

- deterministic canonical serialization for equivalent records;
- rejection of malformed, oversized, or unsupported fields;
- valid multi-record chain verification;
- detection of a modified record and a broken previous-hash link;
- detection of sequence gaps and reordered records;
- distinction between an incomplete final append and corruption in the middle;
- concurrent append serialization with no duplicate sequence assignment;
- failure behavior when durable append reports an error;
- restart verification using a newly created reader/writer instance;
- segment-boundary verification and checkpoint mismatch detection;
- proof that diagnostics do not disclose sensitive payloads.

Tests must use synthetic, non-sensitive fixtures only.

## 9. Decisions still required

The following are intentionally unresolved:

1. approved event-field allowlist and whether actor identity is trusted;
2. hash algorithm and canonical serialization specification;
3. file format and supported operating systems/filesystems;
4. single-writer ownership and cross-process coordination requirements;
5. durability guarantees and acceptable write latency;
6. rotation threshold and retention period;
7. checkpoint location and independent custody;
8. encryption-at-rest design, key recovery, and rotation;
9. backup destination, cadence, retention, and restore-test criteria;
10. handling and authorization of recovery after detected corruption.

No default values for these policies are implied by this proposal.

## 10. Explicit non-goals and gates

This proposal does not:
- implement a durable audit writer or reader;
- change PostgreSQL migrations, adapter behavior, or public contracts;
- connect the adapter to GuardedMemoryPort or MemoryPort;
- authorize production data, hosted infrastructure, or network exposure;
- resolve the known cursor snapshot-consistency limitation;
- prove process-restart recovery for the PostgreSQL adapter;
- declare Stage 4 complete or production-ready.

Implementation requires a separate scoped approval after the open decisions are resolved. The existing PR #84 remains Draft and unmerged; no release or deployment is authorized by this document.
