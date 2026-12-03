# Mobile Framework Decision: Android and iOS

**Status:** Selected and approved by the Founder
**Decision:** React Native + TypeScript
**Scope:** Required Android and iOS clients for the first INFINYX Core Engine release

## Decision record

The Founder approved React Native + TypeScript as the cross-platform framework for the required Android and iOS clients. This supersedes the earlier provisional evaluation recommendation.

The selection is based on alignment with the repository's existing TypeScript toolchain and the ability to share or generate typed API contracts with clear package boundaries. Flutter is not selected for this release.

This decision selects the framework only. It does not certify native build readiness, approve an identity provider, authorize paid services, or authorize public deployment, merge, or release.

## Architecture constraints

- Android and iOS are both mandatory release deliverables.
- Both clients connect to the server-hosted Core Engine through the versioned HTTPS API.
- Running the Node.js Core Engine locally on either mobile platform is out of scope.
- Keep API contracts explicit and shared/generated through deliberate package boundaries; do not couple clients to internal server modules.
- Real OIDC sign-in remains blocked on a separate identity-provider decision and a secured test environment.
- Credentials must ultimately use Android Keystore-backed storage and iOS Keychain through reviewed native integrations.
- No client-side authorization check is a security boundary; authorization remains server-side.
- No production endpoint, real credential, or write operation is introduced by this framework decision.

## Required implementation and validation

1. Keep the current local/mock preview clearly separated from release configuration.
2. Add reproducible dependency installation using a real committed lockfile and `npm ci`.
3. Maintain TypeScript checks and shared API contract tests.
4. Add native Android build verification and device/emulator testing.
5. Add native iOS build verification on macOS with simulator/device testing.
6. Review OIDC Authorization Code + PKCE and protected credential storage before implementing sign-in.
7. Add release-build checks for transport security, configuration separation, and absence of debug trust overrides.
8. Verify both platforms against the same secured release-candidate API before release consideration.

## Release constraints

- Both Android and iOS must pass native build, compatibility, security, and end-to-end checks.
- Independent security and architecture review is required.
- Core Engine release remains blocked until both clients and the server API satisfy the approved release gates.
- This framework decision does not authorize paid services, account creation, public exposure, deployment, merge, tagging, or release.

Related: `docs/architecture/mobile-api-security-foundation.md`.
