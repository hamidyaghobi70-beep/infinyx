# RINOVYX — Instagram Business Login integration

## Status

This document defines the server-side integration contract. The token-exchange service, tenant-scoped encrypted credential storage, authenticated start/callback routes, encrypted same-session browser binding, and compare-and-swap token rotation primitive are implemented on the feature branch. The routes remain unmounted unless all three Meta runtime values are provisioned. Meta app review and live account connection are not complete.

## Provider flow

Use **Instagram API with Instagram Login / Business Login for Instagram**. Do not substitute the legacy Facebook Login flow.

1. A signed-in store administrator starts the connection from the authenticated RINOVYX dashboard.
2. The server verifies the user's active tenant membership and `marketing.manage` permission.
3. The server creates a short-lived, single-use OAuth state bound to the tenant and initiating user, persists only its SHA-256 digest, and stores an encrypted, HttpOnly, Secure, SameSite=Lax browser-binding cookie containing the tenant, user, state, and verified session binding digest. It redirects to the exact Embed URL copied from Meta App Dashboard after validating its host, path, app ID, scope list, response type, and exact HTTPS callback URI. This flow does not send PKCE parameters because support for PKCE is not established by Meta's documented Instagram Business Login contract.
4. Meta redirects to the registered callback with a one-time authorization code. The callback requires the same authenticated RINOVYX user and browser session, opens the encrypted browser-binding cookie, verifies the returned state, and consumes the state atomically. It never accepts tenant or user identity as trusted data from query parameters.
5. The server exchanges the code at `https://api.instagram.com/oauth/access_token` using a server-side POST form, then exchanges the short-lived token at `https://graph.instagram.com/access_token` for a long-lived token.
6. The server validates the returned Instagram-scoped account ID and granted permissions, encrypts the long-lived token with AES-256-GCM, and stores it only in the tenant-scoped credential vault.
7. No publishing, messaging, ad spend, or automated outreach occurs merely because the account is connected. Each capability remains separately permission-gated and consent-aware.

## Meta dashboard values required

The account owner must eventually supply these values through the approved deployment secret/configuration process, never through chat, source code, a mobile binary, or a committed environment file:

- The complete **Embed URL** from App Dashboard → Instagram → API setup with Instagram Login → Business Login settings.
- The exact HTTPS OAuth redirect URI registered in the same dashboard.
- The Instagram App Secret from that same Instagram Business Login settings section. Do not confuse it with an unrelated Facebook App Secret.
- The dedicated `RINOVYX_META_PROVIDER_TOKEN_ENCRYPTION_KEY_BASE64` secret: canonical base64 for an independently generated 32-byte key, distinct from session, transaction, rate-limit, and finance keys.
- The app's access level and review status.

The server parses the numeric Instagram App ID from the validated Embed URL. The secret is used only server-side.

## Permission policy

Request only the scopes required by the enabled feature:

- `instagram_business_basic`: account identity and basic profile access; required for the connection.
- `instagram_business_content_publish`: only when the store explicitly enables content publishing.
- `instagram_business_manage_comments`: only when comment management is enabled.
- `instagram_business_manage_messages`: only when Instagram messaging support is enabled.

Do not request legacy scope names or unrelated permissions. Meta's current Business Login reference documents these four scope names. App Review / Advanced Access is required when the app serves professional accounts the app owner does not own or manage; Standard Access applies to accounts owned or managed by the app owner and added in the dashboard.

## Token handling

- Authorization codes are one-time and short-lived.
- Short-lived access tokens are exchanged server-side for long-lived tokens.
- The credential vault records both `token_issued_at` and `token_expires_at`; the database rejects an expiry that is not later than issuance. The refresh primitive rejects calls before 24 hours have elapsed from the recorded issuance time and rejects expired tokens. Long-lived tokens are valid for approximately 60 days. Refresh them with `GET https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=...`; schedule refresh only after the token is at least 24 hours old and before its recorded expiry. The refresh response must be validated and the replacement token encrypted before persistence. The server-side refresh primitive, issuance-time persistence, fail-closed eligibility tests, encrypted token replacement, and tenant-scoped compare-and-swap persistence are implemented. The provider request runs outside the database transaction. Durable refresh scheduling and a narrowly privileged worker are not implemented, so refresh is not automatic.
- Never return tokens or provider error bodies to the browser or logs.
- Never send the app secret to a browser, Android app, or user.
- On token exchange or persistence failure, fail closed; require the user to start a new authorization attempt.

## References

- Meta Business Login for Instagram: https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login
- Meta Instagram API changelog: https://developers.facebook.com/documentation/instagram-platform/changelog/
