# Policy Evaluator Sandbox Readiness

**Status:** design and verification plan; not an implemented OS sandbox  
**Repository baseline:** `main` at `63b89f271712f54850e4ce90882323323b33a92e`  
**Reviewed PR head at document update:** `1ae2c040f39ecda4fd5a67efea35f0d5e5787286`  
**Last source review:** 2027-01-01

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
| Unknown/malformed IPC envelope is ignored before a legitimate evaluator result | `test/core/process-isolated-policy-engine.test.ts` |
| Competing terminal result messages cannot replace the first frozen candidate; resolution still waits for child close | Same test file |
| Hanging evaluator after IPC disconnect is timed out, force-terminated, and removed from active executions | Same test file |
| Late caller cancellation after a terminal candidate is frozen cannot replace that candidate | Same test file |

### Additional tests to design and implement

1. **Child crash at lifecycle boundaries:** add controlled fixtures for a crash before evaluation starts, after the `started` notification, and immediately after a candidate result is sent. Assert the documented close/result contract and fail-closed behavior for every boundary.
2. **Descendant process test (Linux):** have a fixture create a harmless long-lived descendant, cancel the evaluator, and assert the entire sandbox cgroup becomes empty before cleanup is reported complete. The current portable worker only signals the direct child; this acceptance test requires an actual process-tree containment supervisor and must not be marked passed until one exists.
3. **Resource enforcement tests (Linux):** exceed a deliberately small memory limit and CPU quota in a disposable sandbox; assert the OS-level limit is observable and the supervisor records a bounded failure. Do not run resource-exhaustion probes on shared or production infrastructure.
4. **Filesystem/network denial tests (Linux):** attempt access to a path and network destination outside an explicit allowlist; assert denial from the OS boundary, not merely from application-level checks.

The malformed/competing-result/disconnect cases are robustness and defense-in-depth tests. Their fixtures execute as trusted evaluator code and deliberately use the child process/IPC surface; they do not establish an isolation boundary or prove resistance to malicious tenant code.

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

## 7. Managed microVM candidate: Render Sandboxes

Current official Render documentation and product material identifies **Render Sandboxes** as a separate public-beta product for untrusted code. Render states that each sandbox runs in its own Firecracker microVM. This is materially different from the existing `pserv` Node service in `render.yaml`, and from placing another ordinary Docker service beside the application.

Source references (reviewed 2026-12-31):

- Render Sandboxes introduction: `https://render.com/docs/sandboxes` — managed ephemeral environments, public beta, and a documented current limitation that sandboxes cannot privately network to other Render services/datastores.
- Sandbox configuration: `https://render.com/docs/sandboxes-creating` — configurable compute, runtime/idle timeouts, outbound network policy, custom image, file transfer and lifecycle.
- Sandbox limits/pricing: `https://render.com/docs/sandboxes-limits` — available regions, compute plans, memory and CPU billing, concurrency and storage limits.
- Render launch announcement: `https://render.com/blog/introducing-render-sandboxes` — each sandbox runs in its own Firecracker microVM; current region is Oregon.
- Render safe-code guide: `https://render.com/articles/run-ai-code-safely` — a verified reference implementation describes one microVM per request, empty guest environment, deny-all egress, hard command timeout, cleanup in `finally`, output caps, and reports 22/22 E2E checks for its own example deployment (not for RINOVYX).
- Render safe-code guide: `https://render.com/articles/run-ai-generated-code-safely` — per-run disposable microVM, no secrets in guest, deny-all or allow-listed egress, hard command timeout and termination on all paths.
- Render credential brokering: `https://render.com/docs/sandboxes-brokered-credentials` — credentials can be held outside the sandbox and injected only for matching HTTPS host/method/path requests; feature availability is early access and must be confirmed before relying on it.

### Fit for RINOVYX

| Requirement | Render Sandboxes evidence | RINOVYX decision |
|---|---|---|
| Stronger isolation than a child process/container | Firecracker microVM per sandbox | Strong candidate for untrusted code |
| Per-run resource ceiling | Selectable CPU/RAM compute plan | Set smallest suitable plan and test observed limits |
| Network denial | `deny-all` policy is supported | Mandatory default; do not inherit allow-all |
| Egress allowlist | HTTPS hostname allowlist supported | Enable only for a documented task need |
| No guest secrets | Architecture supports keeping control credentials in trusted host | Pass an empty/minimal env; never inject app, DB, OIDC or Render control-plane secrets |
| Cleanup | Explicit termination; local filesystem is permanently deleted | Terminate in `finally` on success, error, timeout and cancellation |
| Region | Documentation currently lists Oregon only | Latency, data residency and legal review required |
| Private access to existing Render services | Not currently supported in the Sandboxes beta | Do not give the sandbox direct private access to RINOVYX BFF/Postgres |
| Public ports | Exposed URLs are unauthenticated | Do not expose ports for the first RINOVYX integration |
| Guest user | Commands start as root inside the guest microVM; the documented isolation boundary is the Firecracker VM, not a restricted guest UID | Treat guest root as expected guest-level privilege; optionally drop privileges as defense in depth, but never mistake UID changes for the VM boundary |
| Cost | Paid CPU and provisioned-memory usage | No sandbox creation or integration deploy without explicit cost approval |

### Proposed integration shape

1. **Trusted RINOVYX host:** authenticates the caller, validates tenant and operation scope, applies policy, creates a job ID and records an audit event. It alone holds the Render API key and application secrets.
2. **Sandbox adapter:** a narrow Core Engine port with create/execute/upload/download/terminate operations. It accepts only validated, bounded job input and cannot expose general Render account management to RINA or evaluator code.
3. **One disposable microVM per untrusted job:** create with the smallest suitable plan, short explicit runtime timeout, `networkPolicy: deny-all`, no exposed ports, and an empty environment unless a reviewed, non-secret value is essential.
4. **Guest privilege model:** Render documents that commands start as root inside the guest and that the isolation boundary is the Firecracker microVM, not a locked-down guest user. Do not treat guest root as host root or rely on a UID change as the sandbox boundary. A privilege-dropping wrapper may be added as defense in depth, but must be tested and must not replace the microVM boundary.
5. **Bounded data exchange:** upload only the minimum input, enforce input/output byte and file-count limits, cap stdout/stderr, validate output as untrusted data, and do not mount or copy host paths.
6. **Trusted-side audit and cleanup:** retain job metadata, policy decision, sandbox ID, timestamps, resource plan, exit status and cleanup result in the trusted host's audit path. Always terminate the sandbox in a `finally` path; reconcile orphaned sandboxes after host crashes.
7. **No direct database path:** because private networking is not available to Sandboxes in the current beta, the guest must not connect directly to PostgreSQL or the private BFF. If a task truly requires a service, expose a narrow authenticated broker API through an approved route or wait for private networking; never expose broad database credentials.

### Product constraints and cost gate

Render Sandboxes is documented as public beta; APIs, defaults, limits and pricing can change. The currently documented region is Oregon. The default `1c-2g` plan provides 1 CPU and 2 GB RAM and is priced at $0.12 per CPU-hour plus $0.038 per hour for provisioned memory (equivalent to $0.019 per GB-hour). Actual CPU billing is based on CPU used; memory billing is based on provisioned memory. Suspended sandboxes are not billed for CPU or memory. These are published prices, not an estimate of RINOVYX monthly cost.

A sandbox can default to allowing all outbound traffic, so every RINOVYX create request must explicitly set `deny-all` unless a reviewed allowlist is required. Sandbox exposed-port URLs are unauthenticated; no exposed port is needed for the initial job-runner design. Render's docs also state that sandbox commands start as root even if the imported image contains a Docker `USER` instruction. The integration must drop privileges before running user-controlled code and verify the result.

### Additional acceptance tests for this candidate

- Create a disposable test sandbox with explicit `deny-all`; prove DNS/HTTPS and non-HTTPS egress are blocked from inside it.
- Verify no environment variables or mounted files contain RINOVYX application, database, OIDC or Render API credentials.
- Verify that guest-level root access remains confined to the microVM and cannot access host or other-sandbox resources. If an optional privilege-dropping wrapper is used, separately test its effective UID/GID and capabilities.
- Run bounded CPU/memory stress probes only in the disposable sandbox; verify the selected compute plan and timeout terminate the task without affecting the trusted host.
- Test timeout, caller cancellation, host crash/orphan reconciliation, malformed output, oversized output and failed file transfer.
- Verify termination removes the sandbox and its local filesystem; ensure no snapshots are captured for user data unless separately approved.
- Confirm the sandbox has no exposed ports and cannot reach private RINOVYX services.
- Measure cold-start, execution latency and end-to-end cost with an explicitly approved small test budget before considering pilot use.

This product is a candidate, not yet selected or integrated. Do not create sandbox groups, import images, create credentials, create sandboxes, or trigger a paid run without explicit user approval.

## 8. Current decision

**No RINOVYX sandbox integration is implemented or claimed by this document.** The current process-isolated evaluator remains suitable only for trusted evaluator modules under the documented host trust model. Untrusted evaluator/plugin execution is blocked until a deployment-specific OS sandbox is implemented and verified.

No runtime source, deployment configuration, secrets, database, or external service is changed by this readiness plan.


## 9. Exact-head verification and descendant-process finding

Source review and CI evidence refreshed on 2027-01-01 for PR #422 head `1ae2c040f39ecda4fd5a67efea35f0d5e5787286`:

- Push CI run `53040184389`: completed successfully, 9/9 jobs.
- Core Engine v1 run `53040184367`: completed successfully, 3/3 jobs across Ubuntu, Windows and macOS.
- Browser E2E run `53040184321`: completed successfully.
- Pull-request CI run `53040188245`: still queued at the time of this review. Eight jobs had completed successfully; `verify (macos-latest, 24)` remained queued. No full PR-CI success is claimed for this head.

These results establish success only for the checks actually completed on this exact head. They do **not** establish descendant-process containment. The reviewed `ProcessIsolatedPolicyEngine` still invokes `child.kill("SIGKILL")` on the direct `ChildProcess`; its `fork()` options do not request a detached process group, and no cgroup-wide or Windows Job Object supervisor is connected to this execution path. The existing timeout/disconnect fixtures keep the evaluator child alive, but do not spawn and verify cleanup of a grandchild. Therefore no child-plus-grandchild cleanup test is claimed.

The Windows native-launcher design in `docs/engineering/ISSUE-29-WINDOWS-NAMED-PIPE-TRANSPORT-DESIGN.md` remains explicitly a proposal. It records that inherited Node IPC failed with `EPIPE` in the proof of concept and proposes a separate named-pipe relay, peer-PID checks, Job Object ownership, and a bounded protocol. It is not implemented, approved, security-reviewed, or integrated with the policy engine.

A safe descendant test must not be added to the current direct-child-only implementation if it can leave an orphan behind. First implement a supervisor with an independently verifiable process-tree cleanup contract on the target platform, then add the test inside a disposable, bounded environment. The current worker remains restricted to trusted evaluator modules; untrusted evaluator execution stays blocked.

## 10. Cross-platform supervisor contract — design gate

This section defines the contract a future supervisor must satisfy. It does not claim that any platform adapter exists today.

### 10.1 Common lifecycle and capacity semantics

The trusted host must own a supervisor control plane that is outside the evaluator's process and security domain. The evaluator must not receive the supervisor's privileged control handle, credentials, or authority to forge lifecycle messages.

The platform adapter must expose equivalent observable outcomes:

- `CREATED`: a unique execution identity and bounded resource plan have been allocated.
- `STARTING`: the OS containment boundary is established before evaluator-controlled code can execute.
- `READY`: the supervisor has verified the workload identity and control channel.
- `RUNNING`: bounded input has been admitted and execution began.
- `STOPPING`: timeout, cancellation, parent shutdown, policy veto, or transport failure has initiated termination.
- `CLEANED`: the operating system has authoritatively confirmed that the entire workload boundary is empty and all supervisor-owned handles/resources are closed.
- `UNRESOLVED`: cleanup cannot be authoritatively confirmed. The execution remains counted against capacity; no replacement workload may reuse its slot.
- `FAILED`: startup or protocol failed before work was admitted. Any partially created containment boundary must still be terminated and verified empty before capacity is released.

A process exit event, closed IPC channel, elapsed timeout, successful signal delivery, or disappearance of the direct child is not by itself proof of `CLEANED`. A positive OS-level empty-workload observation is required. Cleanup failure is always deny/fail-closed.

### 10.2 Linux adapter acceptance contract

The Linux adapter must run only on a verified cgroup v2 host and create a dedicated per-execution cgroup before launching evaluator-controlled code. The launch mechanism must ensure the evaluator cannot fork before it is placed inside the intended cgroup; a racy post-start write to `cgroup.procs` is not an acceptable containment proof.

At minimum, the adapter must:

- apply and read back `memory.max`, `memory.swap.max` where supported, `cpu.max`, and `pids.max` before admitting work;
- use a dedicated low-privilege identity and a minimal read-only filesystem view with bounded writable scratch space;
- apply `no_new_privs`, a reviewed seccomp profile, and only the capabilities required by the launcher;
- use PID, mount, IPC and network namespace isolation appropriate to the deployment threat model;
- default to no network egress and no application/database/host-secret mounts;
- terminate the complete workload using the cgroup-wide kill mechanism supported by the selected kernel, then wait until `cgroup.events` reports `populated 0`;
- remove the cgroup only after it is empty and record observed resource/termination outcomes.

If the hosting provider does not expose delegated cgroup v2 controls and the required namespace/security features, this adapter is unavailable on that provider. Do not silently downgrade to direct-child signalling or process groups.

### 10.3 Windows adapter acceptance contract

The Windows adapter must create a Job Object with kill-on-close semantics and assign the evaluator at process creation, before evaluator-controlled code resumes. The design must not enable breakaway behavior. It must apply and verify the required process, memory and CPU limits supported by the selected Windows version and service account.

The proposed `PROC_THREAD_ATTRIBUTE_JOB_LIST` creation-time assignment is supported on Windows 10 and newer and Windows Server 2016 and newer. The adapter must declare and preflight its minimum OS baseline; unsupported systems must report the capability unavailable rather than silently falling back. Create the primary thread suspended, establish and verify Job membership (including `IsProcessInJob` where applicable), and resume only after the containment check succeeds. The interrupted-`CreateProcessW`/launcher-crash window remains an explicit unresolved design risk until fault-injection evidence and authoritative platform behavior establish cleanup guarantees.

The adapter must:

- keep Job Object ownership in the trusted native supervisor;
- ensure the evaluator and all descendants remain in the Job;
- use a separately specified and bounded control transport; the current proposal is two local named-pipe endpoints with ACLs, peer PID verification, nonce-bound handshake, bounded framing and backpressure;
- choose one reviewed I/O model for the relay and define handle ownership and crash behavior;
- terminate the Job on timeout, cancellation, parent loss, protocol error or cleanup failure;
- report `CLEANED` only after the Job's active-process count reaches zero and all handles are closed.

The native launcher and named-pipe proposal must pass its full ACL, identity, protocol, lifecycle, backpressure, crash-window and descendant tests plus independent security review before engine integration.

### 10.4 macOS adapter acceptance contract

A POSIX process group is not an equivalent security boundary to Linux cgroups or Windows Job Objects and must not be represented as one. Unless a deployment-specific mechanism can prove process-tree termination, resource enforcement, filesystem isolation and network policy, macOS must use a separate VM or managed sandbox boundary for untrusted workloads. Otherwise the capability remains unavailable and execution must fail closed.

### 10.5 Host integration and admission rules

The existing `ProcessIsolatedPolicyEngine` must remain a trusted-module runner. A future untrusted-code adapter must be a separate port with a supervisor-owned control channel and bounded data transfer. It must not import tenant code into the process that owns privileged control IPC.

Before an execution is admitted, the host must verify platform capability, configured resource limits, identity separation, filesystem/network policy and supervisor health. If any prerequisite is absent or cannot be read back, reject before evaluator code starts. Keep capacity occupied through `UNRESOLVED`; never turn a timeout into a cleanup success by assumption.

### 10.6 Required cross-platform proof

For each supported OS/runtime combination, the acceptance suite must demonstrate: evaluator plus grandchild creation; cancellation and timeout; parent/supervisor crash; descendant termination; authoritative empty-boundary observation; no capacity release before cleanup; CPU/memory/process-count limits; filesystem and network denial; malformed/oversized protocol frames; bounded backpressure; and no authorization after any supervisor, transport or cleanup failure. Tests must run in disposable isolated infrastructure and leave no orphaned process, cgroup, Job Object, VM or billable resource.

No adapter, sandbox, credential, deployment, or paid test is authorized by this design section.

### 10.8 Current staging-host compatibility evidence

The checked-in `render.yaml` describes the current private staging service as a Render `pserv` with Node runtime, Frankfurt region, Starter plan, and a standard `npm ci && npm run build` / `npm start` lifecycle. It does not declare a custom OCI image, a privileged supervisor, cgroup delegation, namespace configuration, seccomp profile, Job Object equivalent, or worker-side filesystem/network policy.

This establishes only what the repository's deployment manifest configures; it does not prove which undocumented or provider-managed isolation features Render may expose to this service. The current manifest is therefore insufficient evidence to implement or claim a cgroup-based Linux adapter in the existing staging service.

The separately documented Render Sandboxes candidate is not a drop-in replacement for this Frankfurt private Node service: the reviewed product documentation records a distinct managed sandbox product, a currently documented Oregon region, paid CPU/provisioned-memory usage, and no private networking from the sandbox to existing Render services in the beta. Do not route sandbox code directly to the private BFF/PostgreSQL, change regions, create a sandbox, or incur usage without an explicit deployment and cost decision. Until provider capability and integration topology are confirmed, keep the untrusted-code capability unavailable.


### 10.7 Repository implementation and CI readiness audit

A recursive Git tree inspection of PR head `d519f2e47583c49d05410101a2383762b5d9ad44` found no native C/C++ source files, headers, Visual Studio project/solution files, CMake project, or other native build manifest. The repository's current CI workflows (`.github/workflows/ci.yml` and `.github/workflows/core-engine-v1.yml`) build and test the Node.js/TypeScript application; neither defines an MSVC/native launcher build or native Job Object test suite.

Accordingly, the native-launcher proof-of-concept statement in `docs/engineering/ISSUE-29-WINDOWS-NAMED-PIPE-TRANSPORT-DESIGN.md` is not reproducible from the checked-in source tree or current CI. Treat it as a design-document-reported external experiment, not as a repository-verified implementation. Before Windows adapter work can be reviewed, the native source, reproducible build instructions, dependency/toolchain pinning, and Windows CI compile/integration tests must be added to the branch. This is a verified repository gap, not a claim that the external experiment did not occur.



## 11. Platform reference documentation

The platform contract above is based on the following primary documentation, which must be rechecked against the exact kernel and Windows versions selected for deployment:

- Linux kernel, Control Group v2: `https://docs.kernel.org/admin-guide/cgroup-v2.html` — documents `cgroup.kill` (kills the cgroup and descendant cgroups, handling concurrent forks), `cgroup.events` and its `populated` state, and the cgroup v2 resource controllers. Runtime feature detection and read-back are still required; a provider's advertised Linux runtime alone is not evidence that the service has delegated access to these controls.
- Microsoft Learn, Job Objects: `https://learn.microsoft.com/en-us/windows/desktop/ProcThread/job-objects` — documents process-tree membership, child-process inheritance, job termination, accounting, and kill-on-last-handle-close semantics.
- Microsoft Learn, UpdateProcThreadAttribute: `https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-updateprocthreadattribute` — documents `PROC_THREAD_ATTRIBUTE_JOB_LIST` and its Windows 10 / Windows Server 2016 minimum support.
- Microsoft Learn, AssignProcessToJobObject: `https://learn.microsoft.com/en-us/windows/win32/api/jobapi2/nf-jobapi2-assignprocesstojobobject` — documents assignment behavior and suspended-process considerations.

These references establish API behavior, not RINOVYX implementation readiness. The adapter still requires source review, exact-platform CI, fault-injection, integration evidence, and independent security review.
