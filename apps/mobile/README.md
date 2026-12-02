# INFINYX Mobile — React Native validation spike

**Status:** Initial mock dashboard source added; Expo project initialization and native builds remain unverified.  
**Platforms:** Android and iOS are both required.  
**Framework candidate:** React Native + TypeScript using Expo's default template.

## Purpose

Validate the preferred cross-platform framework with a minimal read-only dashboard client. This is a separate app workspace and must not change the Core Engine runtime or its dependencies.

## Why Expo default template

Expo's official default template includes Expo Router and TypeScript configuration and is intended for multi-screen apps. Use the current stable template at initialization, then commit the generated lockfile and exact SDK versions. Do not guess or manually pin transitive native package versions.

Official setup references:
- https://docs.expo.dev/more/create-expo/
- https://docs.expo.dev/guides/typescript/
- https://docs.expo.dev/get-started/set-up-your-environment/

## Current source prototype

The branch now contains:
- `app/_layout.tsx`: minimal Expo Router root layout.
- `app/index.tsx`: read-only dashboard preview with explicitly labelled mock data and a local retry interaction.
- `src/api/contracts.ts`: typed v1 dashboard response and view-state contracts.
- `src/api/api-client.ts`: read-only `GET` client for the two proposed v1 endpoints, with HTTPS/loopback-only origin validation (rejecting URL user-info), redirect rejection, `no-store` requests, bounded request timeout, bearer-token header handling, JSON content-type and 64 KiB response-size checks, schema validation, and typed failure outcomes. It does not acquire, refresh, or persist tokens.

### Runtime compatibility gate — unresolved

The bounded response reader requires `Response.body.getReader()`, `ReadableStream`, and a fatal UTF-8 `TextDecoder`. These capabilities have not been verified in the target React Native / Expo runtime because the generated Expo project and native builds do not yet exist. The client intentionally fails closed when a readable response stream is unavailable; it must not fall back to unbounded `response.text()`. Before enabling live API use, verify these APIs on both Android and iOS. If either platform lacks support, select and review a compatible bounded-stream implementation or a vetted polyfill, then add platform-specific tests. This is a release blocker, not a validated compatibility claim.
- `src/dashboard/dashboard-state.ts`: exhaustive mapping from API outcomes to UI states.

These files are an initial source prototype, not yet a complete runnable Expo project. The generated Expo package manifest, lockfile, app configuration, TypeScript configuration, tests, and CI workflows have not been committed. No Android or iOS build has been run.

## Initialize

From the repository root, create the app in this directory using the official default template:

```bash
npx create-expo-app@latest apps/mobile --template default
```

If the CLI asks for a project name or SDK selection, use `infinyx-mobile` and the current stable SDK. Then:

```bash
cd apps/mobile
npx expo-doctor
npx expo start
```

Commit the generated `package.json`, lockfile, app configuration, TypeScript config, and generated starter files together. Keep the app dependencies isolated from the root Core Engine package.

## Spike scope

Implement only:
1. Dashboard screen with clearly marked mock data.
2. Loading, empty, unauthorized, server-error, offline, and retry states.
3. Typed API response models matching `docs/api/mobile-dashboard-v1-contract.md`.
4. API client with configurable development base URL; no hard-coded production URL.
5. Authentication placeholder only. Do not collect or store real credentials until the identity provider and session policy are approved.
6. Unit tests for response parsing and UI state mapping.

Do not implement module controls, write operations, agent execution, production sign-in, analytics, or push notifications in this spike.

## Remaining implementation work

- Generate the complete Expo app with the official CLI and commit its exact manifest, lockfile, and configuration.
- Add unit tests for URL validation (including URL user-info rejection), JSON content-type and response-size limits, response parsing, HTTP error mapping, timeout, and network failure.
- Connect the dashboard UI to a mock adapter first; keep live API use disabled until the server contract and authentication are implemented and reviewed.
- Add separate Android and iOS CI jobs after confirming reproducible build commands.

## Android and iOS validation

- Android: run on an Android emulator and at least one supported physical device before release readiness.
- iOS: run on an iOS simulator and at least one supported physical device before release readiness.
- Verify safe-area layout, navigation, accessibility labels, app background/foreground behavior, and network interruption handling on both platforms.
- Verify the build from a clean checkout using the committed lockfile.
- Add independent Android and iOS CI jobs after the generated project and build commands are verified.
- iOS native builds require a macOS/Xcode environment. A successful Android build does not count as iOS validation.

## Security boundaries

- No client secret may be embedded in the app.
- Do not put tokens, passwords, signing keys, or service credentials in source control or build logs.
- Do not use real user accounts or production services during the mock-data spike.
- The future native sign-in flow must use the approved system-browser OIDC Authorization Code + PKCE design.
- Store approved session credentials only with platform-protected storage.
- No production API or public server exposure is authorized by this spike.

## Exit criteria

The framework recommendation can be accepted only after:
- `expo-doctor` passes.
- Android build and tests pass from a clean checkout.
- iOS simulator build and tests pass from a clean checkout.
- Both platforms pass the dashboard state tests.
- Native dependency, license, and security reviews show no blocker.
- CI evidence is recorded for both platform jobs.

Until all criteria pass, React Native remains the preferred candidate rather than a validated final selection.
