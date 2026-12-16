# RINOVYX — Neon Auth (staging)

This integration uses the official `@neon/neon-js` Managed Better Auth SDK.
It is intentionally scoped to the disposable Neon staging branch and must not
be pointed at production until the authentication contract, tenant mapping,
and deployment configuration have been reviewed.

## Configuration

Expose the branch's public Neon Auth URL to the browser build as
`VITE_NEON_AUTH_URL`. The value is an Auth URL only; never use a database
connection string, server key, or any secret in browser configuration.

Current staging Auth URL:

`https://ep-dry-haze-bgwj6u74.neonauth.c-9.eu-central-1.aws.neon.tech/rinovyx_test/auth`

## Client usage

```ts
import { createRinovyxAuth } from "./auth/neon-auth-client";

const auth = createRinovyxAuth(import.meta.env.VITE_NEON_AUTH_URL);

await auth.signUp({
  name: "Test User",
  email: "test@example.com",
  password: "use-a-unique-test-password",
});

const user = await auth.getCurrentUser();
```

The client validates input, returns only the safe user fields (id, email,
name), and does not log credentials, tokens, or session data.

## Staging branch status

- Neon Managed Better Auth provisioned on `rinovyx-staging-free-20261216`.
- Email/password sign-up enabled.
- Sign-up is currently permitted without email verification on this isolated
  test branch; this is a test-only setting, not a production recommendation.
- Localhost origins are allowed for development.
- No production branch, deployment, or main branch is changed.

## Verification boundary

The repository currently contains a small TypeScript/Express core and no
browser application, frontend entry point, lockfile, or checked-in TypeScript
configuration in its default branch. Therefore this client module is an
integration building block, not proof of an end-to-end UI flow. Before calling
the feature complete, wire it into the actual RINOVYX sign-up/sign-in screen,
install and lock dependencies, run typecheck/build/tests, and exercise
sign-up, sign-in, session restoration, sign-out, and protected routes against
this staging branch. Do not mark the feature verified until those checks pass.
