# ADR: Cross-platform framework for Android and iOS clients

**Status:** Proposed recommendation; framework selection is not yet approved  
**Date:** 2026-12-02  
**Scope:** INFINYX mobile dashboard v1  
**Related:** `docs/architecture/mobile-api-security-foundation.md`, `docs/api/mobile-dashboard-v1-contract.md`

## 1. Context

INFINYX requires both Android and iOS clients before the first Core Engine release. The Core Engine remains a server-hosted TypeScript/Node.js service; mobile clients consume the versioned HTTPS API and do not run the engine locally.

Repository inspection on `integration/infinyx-core-runtime-v1` found:
- TypeScript strict-mode Node.js project (Node >=22.12).
- Express 5, Zod, Pino, Vitest and Supertest.
- No existing Android or iOS application, React Native project, Flutter project, Dart toolchain configuration, or mobile CI workflow was identified in the inspected root manifest and API entry point.
- Current API exposes only `GET /health`; authentication and dashboard endpoints are not implemented.

This is a repository/toolchain assessment, not a benchmark on actual Android/iOS devices. Native build availability and developer-machine toolchains have not been verified.

## 2. Decision drivers

1. Deliver both platforms from one maintained client codebase.
2. Keep the app aligned with the existing TypeScript API and schema ecosystem.
3. Support OIDC Authorization Code + PKCE through the system browser and platform-secure credential storage.
4. Provide reliable native networking, lifecycle, accessibility, and release builds.
5. Keep the initial implementation small: sign-in, read-only dashboard, loading/error/offline states.
6. Avoid paid framework dependencies and avoid coupling the app to a particular identity provider or hosting service.
7. Make Android and iOS CI builds reproducible and independently testable.

## 3. Options

### React Native (TypeScript)

**Strengths**
- Reuses TypeScript and familiar development practices from the server repository.
- Makes it straightforward to share API schemas, generated API types, validation conventions, and contract fixtures where appropriate.
- One primary application language for the initial product.
- Supports native platform integrations when secure storage, browser-based OIDC, or lifecycle behavior requires them.

**Trade-offs**
- Native modules still require platform-specific configuration and testing.
- Dependency compatibility and upgrade discipline matter.
- A React Native app is not equivalent to a web page; real Android and iOS builds and device tests remain mandatory.
- Expo can simplify development/build workflows, but its use must not be treated as a substitute for native release validation.

### Flutter (Dart)

**Strengths**
- Mature cross-platform UI framework with consistent rendering.
- Strong tooling for a single shared UI codebase and predictable layouts.
- Native platform integration is available through plugins and platform channels.

**Trade-offs**
- Introduces Dart as a second primary language alongside the existing TypeScript backend.
- API types and validation models would need generation or separately maintained Dart definitions.
- Secure OIDC, storage, and platform plugin compatibility still require native validation.

### Separate native apps (Kotlin + Swift)

**Strengths**
- Direct access to platform APIs and native user experience.
- Maximum platform-specific control.

**Trade-offs**
- Two client codebases and duplicated dashboard/API/session behavior.
- Higher maintenance and testing effort for the same first-release feature set.
- Not justified by the current read-only dashboard scope unless later requirements demand it.

## 4. Comparative assessment

| Criterion | React Native | Flutter | Kotlin + Swift |
|---|---|---|---|
| Fit with existing TypeScript | Strong | Low | Low |
| Shared UI/client code | Strong | Strong | Low |
| Reuse of API contracts/types | Strong potential | Requires generation/translation | Requires generation/translation |
| Native platform access | Via native modules | Via plugins/platform channels | Direct |
| One primary app language | Yes (TypeScript) | Yes (Dart) | No |
| Initial dashboard delivery complexity | Expected lower for this repository | Moderate | Highest |
| Platform-specific testing need | Required | Required | Required |

This is a qualitative fit assessment, not a measured performance or quality benchmark.

## 5. Recommendation

**Preferred candidate: React Native with TypeScript**, subject to a short implementation spike before treating the framework choice as final.

Reasoning:
- The existing project and API contract work are already TypeScript-based.
- The first mobile workflow is a small authenticated, read-only dashboard rather than a graphics-heavy or device-hardware-intensive application.
- A shared TypeScript client can reduce language and contract duplication while preserving the required native Android/iOS application deliverables.

Do not add React Native dependencies to the Core Engine package. Create a separate mobile workspace/package (for example, `apps/mobile`) with its own dependency manifest, scripts, tests, and CI jobs. Keep server-only packages and secrets out of the mobile bundle.

Expo may be evaluated as a React Native development/build toolchain, but do not assume Expo Go is sufficient for native authentication or secure-storage integration. The selected setup must produce reproducible Android and iOS release builds and support the native modules required by the approved OIDC and secure-storage design.

## 6. Required validation spike

Before locking the framework, create a disposable proof of concept that demonstrates:

1. Clean installation from a documented lockfile on CI.
2. A successful Android debug build and iOS simulator build.
3. A reproducible release configuration for both platforms (signing secrets must remain outside source control).
4. Navigation between sign-in placeholder and read-only dashboard screens.
5. Typed API client against a local mock/contract fixture, without requiring hosting.
6. Loading, empty, unauthorized, server-error, timeout, and offline/retry UI states.
7. Platform-secure storage integration using test-only credentials; never commit real credentials.
8. A documented path for system-browser OIDC Authorization Code + PKCE integration.
9. Unit tests and a basic API contract test on both platform targets.
10. Dependency/license review and a documented upgrade strategy.

The spike must not connect to production services, create paid accounts, expose a local server publicly, or store real user data.

## 7. Acceptance and decision gate

Accept React Native if the spike passes all mandatory items on both platforms and no blocking security, licensing, native-module, or CI issue is found.

If it fails, record the concrete failure evidence and compare Flutter against the same acceptance criteria. Do not switch to two separate native apps without a documented requirement that justifies the duplicated maintenance cost.

## 8. Consequences and boundaries

- Android and iOS remain equally mandatory release targets.
- This recommendation does not select an identity provider, hosting provider, API deployment, or paid service.
- This ADR does not authorize a production sign-in flow before the identity-provider and session-policy decisions are approved.
- No real authentication secrets or production credentials may be placed in the mobile app.
- No module start/stop, configuration writes, agent execution, or other privileged actions are included in dashboard v1.
- The Core Engine release gate remains blocked until both mobile clients pass CI, compatibility, security, and secured end-to-end tests against a release-candidate API.
- No merge, deployment, or release is authorized by this proposal.
