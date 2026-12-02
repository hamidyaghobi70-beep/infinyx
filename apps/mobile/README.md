# INFINYX Mobile

React Native + TypeScript application for the required Android and iOS clients.

## Current status

This is an early local UI/API-contract scaffold only.

- Expo SDK 58 / React Native 0.88.
- Typed response contracts follow the proposed mobile API v1 document.
- Compile-time contract fixtures validate accepted service states and stable error codes.
- Dashboard uses a deterministic local mock adapter.
- No network requests, real sign-in, tokens, credentials, or production endpoints are included.
- The server API and authentication described in the contract are not implemented yet.

## Requirements

- Node.js 22.13 or newer.
- npm.
- Android Studio and Android SDK for Android emulator/device builds.
- macOS and Xcode for iOS simulator/device builds.

## Run locally

From this directory:

```sh
npm install
npm run typecheck
npm start
```

Use the Expo development server to open the app in an Android or iOS simulator/device. Native iOS builds require macOS and Xcode.

## Validation scope

The current Mobile CI installs dependencies, runs TypeScript type checking (including compile-time API contract fixtures), and exports the JavaScript bundle for Android and iOS. It does not compile native projects, sign binaries, install on simulators/devices, or verify a live server connection. The workflow currently uses `npm install`; a committed lockfile and reproducible `npm ci` workflow remain follow-up work.

## Next implementation gates

1. Add runtime contract and loading/error/retry state tests.
2. Review native OIDC Authorization Code + PKCE and platform-protected credential storage before implementing sign-in.
3. Implement a real API adapter only after the server endpoints and security controls exist.
4. Add native Android/iOS build verification and device compatibility coverage to CI.
5. Keep mock mode clearly separated from release configuration.

Never treat mock identity or mock service state as real account or Core Engine status.
