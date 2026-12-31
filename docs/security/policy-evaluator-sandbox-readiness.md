# Policy Evaluator Sandbox Readiness

**Status:** design and verification plan; not an implemented OS sandbox  
**Repository baseline:** `main` at `63b89f271712f54850e4ce90882323323b33a92e`  
**Reviewed PR head at document update:** `82571b5f7cdfe64d9a5791a5cdf2d17b441e8b17`  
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

Source review and CI evidence refreshed on 2027-01-01 for PR #422 head `82571b5f7cdfe64d9a5791a5cdf2d17b441e8b17`:

- Pull-request CI run `53039891223`: completed successfully; PostgreSQL RLS integration, historical migration upgrade, Keycloak/BFF interoperability, Ubuntu 22/24, Windows 22/24, macOS 24, and dependency security audit jobs passed.
- Push CI run `53039888173`: completed successfully with the corresponding repository matrix and integration jobs.
- Browser E2E run `53039888129`: completed successfully, including the RINOVYX RTL browser E2E and screenshot artifact steps.
- Core Engine v1 run `53039888219`: completed successfully on Ubuntu, Windows and macOS, including tests and real-process signal integration.

These results establish success only for the checks actually run on this exact head. They do **not** establish descendant-process containment. The reviewed `ProcessIsolatedPolicyEngine` still invokes `child.kill("SIGKILL")` on the direct `ChildProcess`; its `fork()` options do not request a detached process group, and no cgroup-wide or Windows Job Object supervisor is connected to this execution path. The existing timeout/disconnect fixtures keep the evaluator child alive, but do not spawn and verify cleanup of a grandchild. Therefore no child-plus-grandchild cleanup test is claimed.

A safe descendant test must not be added to the current direct-child-only implementation if it can leave an orphan behind. First implement a supervisor with an independently verifiable process-tree cleanup contract on the target platform, then add the test inside a disposable, bounded environment. The current worker remains restricted to trusted evaluator modules; untrusted evaluator execution stays blocked.
