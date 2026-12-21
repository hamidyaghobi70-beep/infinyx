# Platform Finance MFA Step-up Contract

Status: Implemented in PR #143 draft; provider-specific configuration and independent final audit remain required.

## Enforcement contract

- OIDC ID-token claims are accepted only after the existing Authorization Code + PKCE validation completes.
- The BFF extracts `auth_time` (Unix seconds), `acr` and `amr`; malformed or incomplete claim sets are not treated as MFA assurance.
- Validated assurance is stored only inside the AES-256-GCM encrypted server-side session token bundle. It is not exposed by the browser session endpoint.
- Platform payment verify and reject operations require all three conditions:
  1. `acr` exactly matches `OIDC_MFA_REQUIRED_ACR`.
  2. `amr` contains `OIDC_MFA_REQUIRED_AMR`.
  3. `auth_time` is not in the future and is no older than `OIDC_MFA_MAX_AGE_SECONDS` (30–900 seconds; default 300).
- Missing policy or assurance fails closed. Read-only finance endpoints are not subject to this mutation gate.
- The step-up entry point is `/auth/login?step_up=platform-finance`. It requests the configured `acr_values`, `prompt=login`, and `max_age=0`. The callback is accepted as a step-up only if the resulting verified ID token carries the exact required ACR/AMR and a fresh `auth_time`.
- A successful step-up upgrades MFA assurance on the existing server-side session without rotating its opaque session ID. The update is conditional and compare-and-swap protected against concurrent refresh or logout. If logout wins the race, the step-up fails closed and cannot recreate or revive the session; if step-up wins first, the subsequent logout still revokes that same session. The existing CSRF token is preserved.

## Provider configuration

## Verification boundary

The automated Keycloak interoperability harness currently proves ordinary Authorization Code + PKCE login and the PostgreSQL-backed BFF session lifecycle. It does **not** prove that the configured Keycloak realm presents an actual OTP challenge or emits the required ACR/AMR values after successful second-factor completion. Until a realm with an enforced MFA flow is exercised and its signed ID-token claims are captured and verified, provider-specific MFA assurance remains an external acceptance gate; do not infer OTP enforcement from `acr_values`, `prompt=login`, or `max_age=0` alone.


The values are issuer-specific and must be confirmed against the deployed Keycloak realm and authentication flow. Configure:
- `OIDC_MFA_REQUIRED_ACR`: the exact ACR value emitted by the realm's MFA/LoA flow.
- `OIDC_MFA_REQUIRED_AMR`: the exact AMR method identifier emitted for the required second factor (for example `otp`, only if Keycloak actually emits that value).
- `OIDC_MFA_MAX_AGE_SECONDS`: freshness limit, 300 seconds by default.

The Keycloak realm must enforce the selected ACR as a real multi-factor authentication level and emit trustworthy `acr`, `amr`, and `auth_time` claims in the ID token. A client-supplied ACR request alone is not proof of MFA. Production must remain blocked until a real Keycloak integration test confirms the configured realm's actual claims and a separate security review approves the provider mapping.

## Boundaries

This change does not provision staff accounts, configure Keycloak, run migrations, enable the authenticated runtime, merge PR #143, or deploy. The runtime remains subject to existing staging and production gates.
