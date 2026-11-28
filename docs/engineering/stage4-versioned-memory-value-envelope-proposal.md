# Stage 4 Versioned Memory Value Envelope — Design Proposal

**Status:** Proposed; not approved for implementation  
**Scope:** Design-only documentation for the approved local, synthetic-test-data direction in Stage 4.  
**Runtime impact:** None. No runtime code, migration, dependency, credential, key, storage behavior, or public contract is changed by this proposal.

## 1. Purpose and boundary

Define a versioned container for values that may eventually be persisted by a memory adapter. The envelope must make the value's interpretation explicit and provide a controlled path for reading older versions and migrating them.

This proposal is not an approval to connect PostgreSQL to MemoryPort or GuardedMemoryPort. It does not change PR #84, its adapter, or its current limitations. It does not authorize production use or real user data.

## 2. Conceptual envelope

A future envelope may contain the following logical fields:

| Field | Purpose | Constraints |
|---|---|---|
| `envelopeVersion` | Version of the outer envelope contract | Required; distinct from payload schema version |
| `valueType` | Stable logical type identifier | Required; bounded allowlisted identifier |
| `payloadVersion` | Version of the value's type-specific schema | Required |
| `encoding` | Declares how payload bytes are represented | Required; explicit and allowlisted |
| `payload` | Encoded value content | Required; bounded and validated |
| `metadata` | Minimal non-sensitive descriptive metadata | Optional; strict allowlist and size limit |
| `integrity` | Optional integrity metadata/checksum | Algorithm and coverage must be versioned |
| `migration` | Optional migration provenance | No secrets or unrestricted source payloads |

The outer envelope version and payload version solve different problems and must not be conflated. A future format could represent these fields as JSON or another encoding; the actual wire/storage representation remains undecided.

Illustrative shape only (not a finalized schema or accepted runtime contract):

```json
{
  "envelopeVersion": 1,
  "valueType": "example.record",
  "payloadVersion": 1,
  "encoding": "json",
  "payload": {
    "example": "synthetic-test-value"
  },
  "metadata": {},
  "integrity": null,
  "migration": null
}
```

## 3. Versioning rules to decide

The implementation design must define:

- whether envelope versions change only for container-level incompatibilities;
- whether each value type owns an independent payload-version sequence;
- whether versions are integers, named identifiers, or another stable form;
- whether optional fields and unknown fields are preserved, ignored, or rejected;
- how canonical serialization is defined if integrity checks are used;
- how a type identifier is registered and prevented from being ambiguously reused.

A version number must never be silently reinterpreted to mean a different schema.

## 4. Read compatibility and unknown versions

Proposed safety behavior:

1. Validate the envelope before decoding the payload.
2. Dispatch decoding by the exact supported envelope and payload versions.
3. Read older versions only through an explicitly supported decoder or migration path.
4. Never guess a decoder from payload shape.
5. If a future or unsupported version is encountered, fail closed for mutation: do not overwrite, coerce, or migrate it automatically.
6. Return a bounded, non-sensitive compatibility diagnostic to the caller.
7. Preserve the original bytes/value for an authorized recovery or later compatible reader, subject to the eventual retention policy.

Whether unsupported versions may be exposed through a read-only opaque representation is an owner decision. No write-back of an unknown version is permitted by this proposal.

## 5. Migration contract

A migration from payload version N to N+1 should be specified as a deterministic transformation with:

- explicit source and target versions;
- a validated input contract and validated output contract;
- a documented transformation identifier;
- idempotent behavior or an equivalent durable exactly-once/atomicity guarantee;
- bounded resource use;
- no network access or external side effects;
- no logging of raw payloads or sensitive values.

The migration process must not mutate the stored value in place before the new representation is fully validated. The storage layer's atomic replacement/transaction strategy, crash behavior, and rollback semantics must be designed before implementation.

Migration chains should be explicit. If only N→N+1 exists, the system must not assume it can migrate N→N+2 without applying and validating each supported step. Whether direct multi-version migrations are allowed remains open.

## 6. Write policy and rollback

The write policy must define whether new writes always use the newest approved version, and how mixed-version records are handled during a staged upgrade.

Rollback must not make newly written values unreadable. Before an upgrade is allowed, the supported rollback reader range and backup/restore compatibility must be documented. If rollback cannot safely read a newly written version, writes using that version must remain gated until the rollback strategy is approved.

No automatic downgrade is proposed. A downgrade can lose information and requires an explicit, separately tested transformation.

## 7. Validation, limits, and data handling

Before decoding or migration, validate:

- envelope structure and required fields;
- exact supported version identifiers;
- value type and encoding allowlists;
- payload and metadata size limits;
- nesting/depth and collection limits, if applicable;
- string and binary validity;
- integrity metadata format and coverage, when present.

Reject malformed, oversized, ambiguous, or unsupported input without partial writes. Concrete limits are intentionally not selected here and must align with the separately owned quota/deadline decisions (D7).

Use synthetic, non-sensitive test fixtures only. Do not place credentials, encryption keys, personal data, financial data, wallet data, or unrestricted raw user content in payloads or metadata. Encryption is a separate storage/security layer; an envelope must not be treated as encryption.

## 8. Integrity and provenance

A checksum can detect accidental corruption only within its defined threat model; it does not prove who authored a value or prevent an actor with write access from replacing both content and checksum.

If integrity metadata is adopted, specify the algorithm identifier, canonical byte representation, covered fields, and version transition rules. Keyed authentication, key custody, and trusted provenance are separate decisions and must not be improvised inside this format.

Migration provenance may record a migration identifier, source version, target version, and completion time. It must not contain secrets or raw payload copies.

## 9. Required tests before implementation

Use synthetic fixtures to verify:

- deterministic encode/decode for equivalent supported values;
- compatibility fixtures for every supported envelope and payload version;
- exact dispatch by version, with no shape-based guessing;
- rejection of malformed, truncated, oversized, and unsupported encodings;
- safe behavior for unknown future versions, including no mutation;
- preservation or rejection of unknown fields according to the approved policy;
- migration determinism and idempotence;
- validation of migration output before storage replacement;
- interruption/failure behavior at each migration boundary;
- atomicity and rollback behavior after simulated process restart;
- old-reader/new-writer compatibility and the reverse compatibility window;
- integrity verification and tampering detection, if integrity is adopted;
- diagnostics that do not disclose payload contents or secrets.

A test passing against an in-memory fake alone is not evidence of durable database migration or process-restart recovery.

## 10. Decisions still required

The owner must decide or explicitly delegate each item before implementation:

1. envelope representation: JSON, binary, or another format;
2. exact envelope and payload versioning semantics;
3. canonicalization rules and unknown-field policy;
4. supported value-type registry and ownership;
5. backward-read compatibility window and deprecation policy;
6. newest-version write policy and mixed-version behavior;
7. migration orchestration, atomicity, and recovery behavior;
8. rollback guarantees and supported reader range;
9. integrity algorithm, coverage, and provenance requirements;
10. payload, metadata, nesting, and collection limits, coordinated with D7;
11. interaction with encryption, key custody, backups, and restore;
12. retention/deletion behavior and audit evidence for migration events.

No concrete version range, algorithm, encoding, size limit, retention period, or production policy is implied by this proposal.

## 11. Explicit non-goals and approval gates

This proposal does not:

- implement an envelope codec, registry, migration runner, or storage adapter;
- modify PostgreSQL migrations, PR #84, MemoryPort, or GuardedMemoryPort;
- authorize persistence of real user or sensitive data;
- decide D3 retention/deletion, D4 durable audit implementation, or D7 quotas;
- establish production readiness or Stage 4 completion.

Implementation requires a separate, narrowly scoped owner approval after the relevant decisions are recorded. The current PR #84 remains Draft and unmerged. No merge, release, or deployment is authorized by this document.
