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
- A successful step-up creates a new server-side session and revokes the previous browser session, preserving the existing session-rotation behavior.

## Provider configuration

The values are issuer-specific and must be confirmed against the deployed Keycloak realm and authentication flow. Configure:
- `OIDC_MFA_REQUIRED_ACR`: the exact ACR value emitted by the realm's MFA/LoA flow.
- `OIDC_MFA_REQUIRED_AMR`: the exact AMR method identifier emitted for the required second factor (for example `otp`, only if Keycloak actually emits that value).
- `OIDC_MFA_MAX_AGE_SECONDS`: freshness limit, 300 seconds by default.

The Keycloak realm must enforce the selected ACR as a real multi-factor authentication level and emit trustworthy `acr`, `amr`, and `auth_time` claims in the ID token. A client-supplied ACR request alone is not proof of MFA. Production must remain blocked until a real Keycloak integration test confirms the configured realm's actual claims and a separate security review approves the provider mapping.

## Boundaries

This change does not provision staff accounts, configure Keycloak, run migrations, enable the authenticated runtime, merge PR #143, or deploy. The runtime remains subject to existing staging and production gates.
