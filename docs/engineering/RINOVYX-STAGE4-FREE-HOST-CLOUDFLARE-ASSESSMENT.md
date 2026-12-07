# RINOVYX — Free Host Candidate: Cloudflare Durable Objects

- **Document ID:** `RINOVYX-ASSESS-STAGE4-FREE-HOST-001`
- **Version:** 1.0
- **Status:** CONDITIONAL CANDIDATE — NOT APPROVED / NOT CONNECTED
- **Date:** 2026-12-07
- **Scope:** External transactional recovery-generation and aggregate key-use control plane
- **Implementation authorization:** NOT GRANTED

## 1. Finding

Cloudflare Workers Free with SQLite-backed Durable Objects is the strongest free candidate identified in this review for a small transactional control-plane proof of concept.

It is not yet a complete approved solution. In particular, its documented point-in-time recovery capability creates an administrative rollback consideration: the design still needs an independent way to detect or prevent rollback of the control-plane authority itself. No such anti-rollback guarantee is established by this assessment.

## 2. Published free allowance

Cloudflare's official Durable Objects pricing documentation lists the following Workers Free allowances:
- 100,000 Durable Object requests per day;
- 13,000 GB-seconds of compute duration per day;
- 5 million SQL rows read per day;
- 100,000 SQL rows written per day;
- 5 GB total SQLite-backed Durable Object storage.

The Workers Free plan also has a 100,000 requests/day account limit and 10 ms CPU time per HTTP request. When a free Durable Objects limit is exceeded, further operations of that type fail; daily quotas reset at 00:00 UTC. These limits are sufficient to investigate a small, low-volume control ledger, but not a promise of production availability or unlimited growth.

Official sources:
- https://developers.cloudflare.com/durable-objects/platform/pricing/
- https://developers.cloudflare.com/workers/platform/limits/

## 3. Relevant technical fit

Cloudflare documents SQLite-backed Durable Objects as having private, strongly consistent, transactional storage. SQL transactions are available through `ctx.storage.transactionSync()` or `ctx.storage.transaction()`; a synchronous transaction rolls back if its callback throws. The runtime also uses input/output gates to prevent storage race conditions and to avoid exposing unconfirmed writes.

Potential control-plane design:
- one authoritative Durable Object identity for the RINOVYX Memory control ledger, or a carefully partitioned design only if global per-key accounting remains atomic;
- a transactional SQL ledger for database identity, recovery generation, key ID, invocation reservations, cumulative-block reservations, idempotency IDs, and operator audit events;
- conditional generation advancement and atomic budget reservation;
- no encryption until the reservation has been durably confirmed;
- ambiguous request outcomes reconciled using the same stable reservation ID;
- fail closed on quota exhaustion, unavailable object, timeout, or any uncertain result.

Official technical sources:
- https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/
- https://developers.cloudflare.com/durable-objects/best-practices/access-durable-objects-storage/
- https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/

## 4. Critical gaps

### 4.1 Control-plane rollback

SQLite-backed Durable Objects support point-in-time recovery of their embedded database to a point within the past 30 days. This is useful for data recovery, but it means the design cannot assume that the control ledger is intrinsically immune to administrative rollback.

Before use, the design must specify:
- which identities may invoke restore/PITR or delete/recreate the namespace;
- whether those permissions can be separated from routine deployment and runtime identities;
- how a restore, clone, namespace recreation, or administrative rollback is detected before any encryption is permitted;
- what independent, non-rollbackable recovery-generation witness authorizes the new state.

If this cannot be proven, Cloudflare Durable Objects alone do not satisfy the external monotonic recovery-generation requirement.

### 4.2 Key custody is separate

Durable Objects storage is not itself a key-management service. Encryption and HMAC keys must remain in a separately evaluated host-managed secret facility. No claim is made here that Cloudflare Workers secrets provide rollback-safe generation state or global nonce accounting.

### 4.3 Single-authority throughput and failure

A single Durable Object is inherently single-threaded. This can simplify a low-volume global ledger, but it also creates a serialized authority and a failure/availability dependency. Partitioning must not split one key's aggregate budget across independent authorities.

### 4.4 Free-tier constraints

The free quota is a hard ceiling, not a billing grace period. Exceeding it causes operations to fail. The runtime must treat such failures as LOCKED/HOLD and must never bypass the ledger. Free-tier limits and product terms can change and must be rechecked before deployment.

## 5. Decision matrix

| Requirement | Cloudflare Workers Free + SQLite DO |
|---|---|
| No monthly base charge for listed free quotas | Documented |
| Transactional storage | Documented |
| Strong consistency/private object storage | Documented |
| Conditional generation and atomic usage ledger | Implementable in principle; not yet tested |
| Ambiguous-outcome idempotency | Must be designed and tested |
| External to local Memory SQLite rollback domain | Yes, as a separate hosted service |
| Immune to its own administrative PITR/rollback | Not established |
| Separate KMS/secret custody | Not established by this service |
| Global aggregate key-use accounting | Possible with one authority; not yet implemented/tested |
| Production SLA / assured availability on free plan | Not established |

## 6. Recommendation

Retain Cloudflare Workers Free + SQLite-backed Durable Objects as the first free candidate for a documentation-led, non-production feasibility evaluation. Do not select it as the final production control plane until the control-plane rollback gap, key custody, account/role separation, data location, availability, and failure-injection criteria are resolved.

The previous Founder clarification that no RINOVYX project currently exists in Cloudflare remains respected: this review has not created or assumed an existing Cloudflare project.

## 7. Current authorization boundary

Provider status: **CONDITIONAL CANDIDATE ONLY**.
Provider selection: **NOT APPROVED**.
Account/project/namespace creation: **NOT AUTHORIZED**.
Provider connection: **NOT AUTHORIZED**.
Keys/secrets: **NOT CREATED OR CONFIGURED**.
Code, tests, runtime wiring, merge, release, and deployment: **NOT AUTHORIZED**.
WP3 remains **NOT AUTHORIZED**.

This document is a research assessment only. It does not create resources, connect accounts, change repository runtime code, or authorize production use.
