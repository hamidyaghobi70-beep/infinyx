# Mobile Framework Evaluation: Android and iOS

**Status:** Proposed evaluation; no framework selected or approved
**Scope:** Required Android and iOS clients for the first INFINYX Core Engine release

## Context

Both Android and iOS apps are mandatory before Core Engine release. They connect to the server-hosted engine through the versioned HTTPS API. Local execution of the Node.js engine on mobile is out of scope. The repository currently uses TypeScript and Node.js and has no mobile framework or mobile build pipeline.

## Evaluation

| Criterion | React Native + TypeScript | Flutter |
|---|---|---|
| Language | TypeScript/JavaScript | Dart |
| Fit with current repository | Strong; aligns with existing TypeScript tooling | Adds a separate language and toolchain |
| API contracts | TypeScript types can be shared or generated with clear package boundaries | Can generate clients from an API schema; no direct TypeScript type reuse |
| Native integration | Native modules and platform APIs; library quality must be reviewed | Platform channels and plugins; plugin quality must be reviewed |
| Platforms | Android and iOS; iOS release builds require macOS/Xcode | Android and iOS; iOS release builds require macOS/Xcode |
| Local-first development | Possible without hosted build subscriptions | Possible without hosted build subscriptions |

## Provisional recommendation

Recommend React Native with TypeScript for evaluation and a small proof of concept, but do not treat it as selected. It reduces the number of language ecosystems introduced into a TypeScript-first repository and allows deliberate reuse of API contract types. It still requires native-device testing and platform-specific security integrations.

Before selection, validate current toolchain compatibility, maintained OIDC Authorization Code + PKCE support, Android Keystore-backed and iOS Keychain storage, reproducible local builds, GitHub Actions feasibility (including macOS), dependency licensing, maintenance, and security posture.

## Proof-of-concept scope if approved

- Minimal app shell and navigation.
- Typed API client against the documented mobile API contract.
- Mock/local fixtures for the proposed profile and dashboard endpoints.
- Loading, empty, unavailable, unauthorized, and retry states.
- Unit tests for response parsing and state handling.
- Local Android and iOS build verification.

Do not add real identity-provider credentials, production endpoints, write operations, or deployment configuration. Real OIDC integration remains blocked on a separate provider decision and a secured test environment.

## Approval and release constraints

- Framework selection requires explicit project-owner approval.
- This evaluation does not authorize paid services, account creation, public exposure, deployment, merge, or release.
- Both Android and iOS remain mandatory release deliverables.
- Core Engine release readiness remains blocked until both clients pass required build, compatibility, security, and end-to-end checks.

Related: `docs/architecture/mobile-api-security-foundation.md`.