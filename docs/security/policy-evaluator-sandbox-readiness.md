# Policy Evaluator Sandbox Readiness

**Status:** design and verification plan; not an implemented OS sandbox  
**Repository baseline:** `main` at `63b89f271712f54850e4ce90882323323b33a92e`  
**Reviewed PR head at document update:** `5ac03664fe11f13c301d5c30bbfd623ffae179d2`  
**Last source review:** 2026-12-31

## 1. Purpose and security boundary

The current `ProcessIsolatedPolicyEngine` provides a separate Node.js child process for policy evaluation. This is useful process isolation, but it is **not** an operating-system sandbox and must not be described as safe for tenant-supplied or otherwise untrusted evaluator code.

The configured evaluator module is imported inside the child process that owns the Node IPC channel. Evaluator modules and their dependency graph are therefore trusted code. A malicious evaluator can access capabilities available to that child, including the process IPC API. This is a trust-boundary limitation, not a newly demonstrated privilege-escalation bug in the current trusted-module design.

Relevant source evidence:

- `src/core/process-isolated-policy-engine.ts`: `fork()` is configured with the host working directory, a reduced `NODE_ENV` environment, V8 `--max-old-space-size`, advanced serialization and piped stdio. The implementation sends cancellation over the child IPC channel and signals the direct child.
- `src/core/policy-evaluator-child.ts`: the evaluator module is dynamically imported in the child; inbound parent messages are currently narrowed to a record and cast to `ParentMessage`, rather than fully runtime-validated.
- `test/core/process-isolated-policy-engine.test.ts`: existing tests cover invalid requests, evaluator errors, abnormal exit, timeout, cooperative cancellation, SIGTERM-resistant child termination, concurrency limits, and the V8 old-space option.
- `render.yaml`: the repository describes a Render private Node service. It does not declare an operator-controlled OCI sandbox, cgroup policy, seccomp profile, filesystem sandbox, or descendant-process containment. This source-level absence does not prove that Render provides no platform-level isolation; provider guarantees require separate authoritative evidence and deployment tests.

## 2. Current implementation versus required containment

| Control | Current source evidence | Readiness |
|---|---|---|
| Separate Node child process | `fork()` in `process-isolated-policy-engine.ts` | Implemented |
| Bounded evaluator duration | timeout, cancellation and termination grace | Implemented; keep regression tests |
| V8 old-space ceiling | `--max-old-space-size` | Implemented; not a hard total-RSS limit |
| Total memory/RSS ceiling | No source-configured hard OS limit found | Open |
| CPU quota | No source-configured hard OS quota found | Open |
| OS identity separation | Child inherits host process identity | Open |
| Filesystem restriction | No worker-specific mount/read-only/allowlist policy found | Open |
| Network restriction | No worker-specific network policy found | Open |
| Syscall restriction | No worker-specific seccomp policy found | Open |
| Descendant process containment | Direct child is signalled; no explicit process-group/job-object or cgroup-wide kill found | Open |
| IPC schema validation | Parent validates result decisions; child casts inbound record to a message union | Defense-in-depth gap |
| Trusted evaluator boundary | Evaluator module runs in IPC-owning child | Must remain explicit |

## 3. Reproducible verification matrix

Each test must state its preconditions, exact trigger, expected observable result, cleanup assertion and platform. A test that merely times out without proving cleanup is not sufficient.

### Existing regression coverage

| Scenario | Existing evidence |
|---|---|
| Invalid request rejected before worker start | `test/core/process-isolated-policy-engine.test.ts` |
| Evaluator crash/error fails closed | Same test file |
| Non-cooperative evaluator times out and child stops | Same test file |
| Evaluator ignores SIGTERM and is force-killed | Same test file |
| V8 old-space option is passed to child | Same test file |
| Parent/caller cancellation | Same test file |
| Detached child activity remains tracked and is drained | `test/core/fail-closed-policy-engine.test.ts` and `test/core/protected-operation-executor.test.ts` |

### Additional tests to design and implement

1. **Unexpected or malformed IPC message:** send an unknown message shape from a dedicated test evaluator fixture; assert it cannot produce an allow decision, cannot bypass timeout, and the execution reaches a bounded terminal state.
2. **Duplicate result:** send two result messages; assert only the first valid terminal candidate can be considered and the final result is still gated on child close.
3. **Result after cancellation/finalization:** race a late result against cancellation; assert no late allow is accepted.
4. **IPC disconnect during evaluation:** disconnect the channel while work is pending; assert fail-closed outcome, bounded child termination and zero active executions after confirmed close.
5. **Child crash at lifecycle boundaries:** crash before evaluation, after started, and after sending a candidate result; assert no allow unless the required lifecycle/close conditions are met.
6. **Descendant process test (Linux):** have a fixture create a harmless long-lived descendant, cancel the evaluator, and assert the entire sandbox cgroup becomes empty before cleanup is reported complete.
7. **Resource enforcement tests (Linux):** exceed a deliberately small memory limit and CPU quota in a disposable sandbox; assert the OS-level limit is observable and the supervisor records a bounded failure. Do not run resource-exhaustion probes on shared or production infrastructure.
8. **Filesystem/network denial tests (Linux):** attempt access to a path and network destination outside an explicit allowlist; assert denial from the OS boundary, not merely from application-level checks.

The malformed/duplicate IPC cases are robustness and defense-in-depth tests. The evaluator module is trusted in the current design, so these cases must not be mislabeled as proof of a malicious-tenant exploit.

## 4. Linux sandbox architecture candidate

Do not add Linux-only flags to the portable Node worker and call that a sandbox. Use a separately managed supervisor boundary, selected and tested against the actual deployment target.

A Linux candidate should combine:

- **Dedicated low-privilege UID/GID:** no shared application secrets or privileged host identity.
- **cgroups v2:** explicit `memory.max`, `memory.swap.max` policy where supported, `cpu.max`, and `pids.max`; record observed values and OOM/termination events.
- **Namespaces:** PID, mount, IPC, and network namespaces as appropriate; user namespace only where supported and correctly configured.
- **Filesystem:** read-only base filesystem, minimal allowlisted mounts, isolated writable temporary storage with size/inode limits, and no host socket or secret mounts.
- **Syscalls/capabilities:** drop unnecessary Linux capabilities, set no-new-privileges, and apply a tested seccomp profile.
- **Network:** no network by default; explicit egress allowlist only when a reviewed use case requires it.
- **Process-tree cleanup:** place the entire workload in one cgroup and terminate the cgroup as a unit; do not rely only on killing the direct Node child or a process group.
- **Control-plane separation:** keep the supervisor and its control channel outside the evaluator's security domain. Never pass host secrets or privileged control descriptors into untrusted evaluator code.

Possible implementation mechanisms include a rootless OCI runtime or a dedicated systemd-managed transient unit/scope with cgroup v2 controls. The correct choice depends on privileges and features actually exposed by the deployment provider. These are candidate mechanisms, not a claim that the current Render service can configure them.

## 5. Deployment decision gate

The repository currently contains a Render private Node service definition, but no evidence in the repository establishes that this service permits custom cgroups, namespaces, seccomp, mount policy, or cgroup-wide process cleanup.

Before implementing a production Linux sandbox, obtain and verify:

1. The exact hosting product, service type, runtime/container model and available privileges.
2. Whether a custom OCI image or sidecar/supervisor is supported.
3. Whether cgroups v2 limits can be configured and observed from the workload boundary.
4. Whether namespace, seccomp, read-only mount and network controls are configurable.
5. Whether the provider guarantees descendant-process termination on service restart/stop.
6. Whether those guarantees can be exercised in a disposable non-production deployment.

If the current provider does not expose the required controls, choose a compatible dedicated worker host/runtime for untrusted execution. Do not weaken the security requirements merely to fit the existing Node service.

## 6. Acceptance criteria

A sandbox is not ready for production until all of the following are evidenced:

- Threat model distinguishes trusted first-party policy modules from untrusted tenant/plugin code.
- The evaluator cannot access application secrets, host filesystem paths, privileged sockets or unrestricted network.
- CPU, memory, process-count and writable-storage limits are enforced by the OS/runtime and verified by integration tests.
- Cancellation and shutdown terminate the complete workload, including descendants.
- IPC messages are schema-validated and terminal-state races are covered.
- Failure to establish or verify containment fails closed before untrusted code is admitted.
- Linux integration tests run in a disposable environment matching the production runtime.
- Operational logs/metrics expose sandbox creation, limit violations, termination and cleanup outcomes without leaking secrets.
- An independent security review and deployment-specific evidence are recorded.

## 7. Current decision

**No sandbox implementation is claimed by this document.** The current process-isolated evaluator remains suitable only for trusted evaluator modules under the documented host trust model. Untrusted evaluator/plugin execution is blocked until a deployment-specific OS sandbox is implemented and verified.

No runtime source, deployment configuration, secrets, database, or external service is changed by this readiness plan.
