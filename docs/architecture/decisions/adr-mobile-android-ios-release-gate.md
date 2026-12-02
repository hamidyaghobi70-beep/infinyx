# ADR: Android and iOS Clients Before Core Engine Release

- **Status:** Proposed; implementation and security review required
- **Decision date:** 2026-12-02
- **Scope:** Release prerequisite for Android and iOS access to INFINYX

## Context

The current INFINYX foundation is a TypeScript/Node.js 22+ server-side modular monolith using Express. The current HTTP surface exposes only `GET /health`; business APIs, user authentication, authorization, tenant isolation, and durable audit are not implemented. The server documentation explicitly prohibits public-internet exposure.

The product requirement is to make INFINYX usable from both Android and iOS before the Core Engine is released.

## Decision

Use a **server-connected mobile client architecture**:

- The Core Engine and business modules run on the secured INFINYX server.
- Android and iOS apps connect to the server through a documented, versioned HTTPS API.
- The Core Engine is not required to run inside the mobile app in this release.
- Android and iOS are both release targets; neither is optional.
- Local/offline execution of the Core Engine on a phone is out of scope for this release and requires a separate architecture decision.

## Required work before release

1. **API and security foundation**
   - Define versioned API contracts, request/response schemas, error semantics, and compatibility rules.
   - Implement user authentication, authorization, session/token lifecycle, and access revocation.
   - Define transport security, rate limiting/abuse controls, secret handling, audit requirements, and safe deployment boundaries.
   - Do not expose the current starter server publicly until the missing security controls are implemented and independently reviewed.

2. **Mobile application clients**
   - Deliver installable Android and iOS client applications.
   - Implement secure sign-in/session handling, API connectivity, loading/error states, and graceful handling of network loss and recovery.
   - Ensure the clients use the same documented API contracts and do not embed server secrets.

3. **Verification**
   - Add Android and iOS build/test workflows to CI.
   - Test supported OS/device configurations, authentication and authorization boundaries, API contract compatibility, network interruption/retry behavior, and session expiry/revocation.
   - Keep platform support claims limited to configurations actually built and tested.

4. **Release readiness**
   - Complete independent security and architecture review of the public API and mobile authentication flows.
   - Publish installation/distribution guidance and supported-version policy.
   - Record evidence that both Android and iOS clients connect successfully to the release-candidate server.

## Release gate

**The Core Engine must not be declared ready for release until both Android and iOS client deliverables and their required CI/security checks pass.** A green server-only CI pipeline is not evidence of Android or iOS support.

## Current baseline and limitations

At the time this ADR is proposed, the repository does not yet provide the required business API or authentication/authorization. The existing `/health` endpoint is only a liveness check. No mobile app, Android/iOS build workflow, or production-ready public API is claimed by this decision.

## Consequences

- The existing Node.js server architecture can remain the initial execution environment for the Core Engine.
- Mobile support is delivered through API clients rather than attempting to port Node.js runtime dependencies to Android/iOS.
- API contracts and security controls become prerequisites for app implementation and release.
- This ADR establishes scope and a release gate; it does not itself implement the API, apps, security controls, or authorize deployment/release.
