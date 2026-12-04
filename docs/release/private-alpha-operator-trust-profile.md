# INFINYX Core — Private Alpha Operator Trust Profile

**Status: OPERATOR PROFILE DRAFT — NOT APPROVED**  
**Decision owner:** Founder  
**Scope:** Private Alpha only; trusted, reviewed in-process application code  
**Related decision:** `docs/decisions/private-alpha-trust-boundary-founder-decision.md`

## 1. Permitted execution model

Private Alpha may execute Protected-operation Handlers and Policy Delegates in the Runtime process only when they are trusted, reviewed application code included in the approved application composition.

Operators must not load, register, execute, or enable:
- user-supplied executable code;
- third-party plugins or extensions that have not completed source review and explicit approval;
- dynamically downloaded modules;
- code selected by request parameters, tenant data, ordinary environment variables, or operator-editable untrusted configuration.

A new extension or plugin mechanism requires a separately reviewed admission, authorization, isolation, and operational design before it is introduced.

## 2. Composition and registration boundary

The current server composition creates the Core Engine in host-owned code. Protected-operation registration is a pre-initialization composition operation. The module-facing context exposes an execute-only protected-operation port; it does not expose Handler registration.

The current HTTP application exposes only the health route and a not-found fallback. It does not expose module, Handler, or Policy Delegate registration routes.

The Process-isolated Policy Engine accepts its evaluator module URL through a host-code constructor option and loads that module in its child process. The inspected server configuration does not provide an HTTP or environment-variable route for selecting that module.

These are current code-path observations, not a cryptographic proof that arbitrary code running with the same process privileges is contained.

## 3. Prohibited security claims

Private Alpha is **not a sandbox**. It does not provide arbitrary same-process ambient API isolation, hostile-code containment, or protection against a privileged process owner.

The explicit capability and authorization contracts apply to resources exposed through those contracts. They do not prevent trusted in-process code from using ordinary ambient Node.js APIs available to the process.

## 4. Operator controls

Before any Private Alpha deployment, the operator must:
- deploy only the exact Founder-approved and independently reviewed application artifact;
- restrict write access to the application artifact, startup scripts, and deployment configuration to approved maintainers;
- keep unreviewed packages, downloaded code, and plugin loaders out of the Runtime image;
- record the source revision and artifact provenance used for each deployment;
- stop and escalate if an operator workflow requires loading executable code not included in the reviewed artifact.

The service must not be exposed as a public or multi-tenant code-execution platform under this profile.

## 5. Evidence and limits

Read-only code-path inspection at candidate SHA `e7bfaf4af2cc28495ee1f1e28166bac599c2e86f` observed:

- `src/server.ts`: host-owned Core composition; no user-controlled module registration.
- `src/core/core-engine.ts`: Handler registration is available on the host Core object only before initialization.
- `src/core/contracts.ts`: module context exposes the execute-only protected-operation port.
- `src/api/app.ts`: health endpoint and not-found fallback only.
- `src/agent/agent-module.ts`: explicitly internal CoreModule; it registers no HTTP routes or protected operations.
- `src/core/process-isolated-policy-engine.ts` and `src/core/policy-evaluator-child.ts`: evaluator module selection is supplied through host code and loaded in a child process; no request-driven module selection was found in the inspected server path.
- `src/core/config.ts`: runtime configuration contains ordinary service settings and the absolute Audit database path; no executable module URL setting is defined.

This inspection does not independently prove every transitive dependency, deployment script, or operator action path. It does not close F-02. Independent review of the exact candidate SHA is still required.

## 6. Governance

This draft operationalizes the Founder-selected Private Alpha trust boundary. It is not a sandbox certification, independent audit, or release approval. F-02 remains **SCOPED — NOT CLOSED** until exact-head evidence and independent review are complete. No merge, tag, release, publication, deployment, or Runtime activation is authorized by this document.
