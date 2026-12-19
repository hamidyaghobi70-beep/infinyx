# RINOVYX self-service account registration

This change adds a role-bound OIDC registration path for buyers and sellers. It does not create or store passwords in RINOVYX. The identity provider remains the password, email-verification, and credential-recovery authority.

## Flow

1. The public registration page asks whether the new account is a buyer or seller.
2. The selected role is stored inside the existing AES-GCM encrypted, one-time OIDC login transaction. It is not trusted from the callback URL.
3. The browser completes the identity provider's own registration and email-verification flow.
4. The callback requires a verified email claim, a non-empty profile name, a valid issuer, and a valid subject.
5. A database-owned SECURITY DEFINER function atomically creates the internal user, immutable external identity, account-security state (through the existing trigger), identity lifecycle (through the existing trigger), and onboarding profile.
6. Buyer profiles start as active. Seller profiles start as pending_review; self-registration does not grant a seller tenant, owner membership, or access to seller operations.
7. The new session is issued through the existing OIDC BFF and the browser is sent to /account. The account page reads only the signed-in user's own profile through /api/account/profile.

Duplicate identity or email registrations fail closed. Email verification is required. Existing identities cannot use the signup route to change their account type.

## Identity-provider requirements

The OIDC provider must allow self-registration in its hosted login experience and enforce email verification. Its ID token/user-info claims must include:

- email
- email_verified: true
- name

The client must permit the openid email profile scopes. If the provider's hosted page does not show a Register link, enable its self-registration option in the provider's realm/tenant settings. RINOVYX does not collect or proxy passwords.

## Preview service configuration

The Render backend preview currently exposes only these environment-variable names: AUDIT_DB_PATH, HOST, NODE_ENV, RINOVYX_AUTHENTICATED_API_ENABLED, and RINOVYX_DEPLOYMENT_ENV. It does not currently expose the database or OIDC configuration required to activate this flow.

Before enabling the authenticated registration path on the preview backend, configure these values in the Render Dashboard (never commit secrets):

- RINOVYX_AUTHENTICATED_API_ENABLED=true
- DATABASE_URL — the intended non-production PostgreSQL database, with TLS as required by the deployment.
- OIDC_ISSUER
- OIDC_CLIENT_ID
- OIDC_CLIENT_SECRET
- OIDC_REDIRECT_URI=https://rinovyx-backend-preview.onrender.com/auth/callback
- PUBLIC_ORIGIN=https://rinovyx-backend-preview.onrender.com
- API_AUDIENCE
- OIDC_MFA_REQUIRED_ACR and OIDC_MFA_REQUIRED_AMR — optional as a pair for the separate finance step-up flow; they are not required for basic buyer/seller registration.
- SESSION_ENCRYPTION_KEY_BASE64 — base64 of 32 cryptographically random bytes.
- TRANSACTION_ENCRYPTION_KEY_BASE64 — a separate base64 value of 32 cryptographically random bytes.
- RATE_LIMIT_HASH_KEY_BASE64 — a separate base64 value of 32 cryptographically random bytes.

The redirect URI must be registered exactly in the identity provider's confidential OIDC client. Do not reuse one encryption/HMAC key for multiple purposes.

## Database deployment gate

Migration 111_rinovyx_self_service_registration.cjs must be applied to the intended non-production database before the callback can provision accounts. The migration creates the onboarding profile table and a narrowly granted database provisioning function. The app role receives profile SELECT access and EXECUTE on that function; it does not receive direct INSERT rights on internal identity tables.

The current staging migration workflow is validation-only and does not connect to or modify a database. Do not enable public registration until the migration has been applied and the OIDC provider's self-registration/email-verification settings have been verified.

## Remaining product work

This is the account-creation and identity foundation, not the full buyer/seller product experience. Buyer order history, saved addresses, and order actions are not yet exposed in a buyer dashboard. Seller review/approval operations and the approved seller's tenant/store bootstrap still need to be implemented. The current account page states these limitations instead of presenting them as completed features.
