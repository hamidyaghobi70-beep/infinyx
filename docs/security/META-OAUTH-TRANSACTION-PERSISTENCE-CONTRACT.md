# Meta OAuth transaction persistence contract

This layer defines the storage boundary only. It is not mounted into the API and
does not create tables or perform provider network requests.

## Required production repository behavior

- Insert the SHA-256 state digest, provider, tenant ID, initiating user ID,
  encrypted PKCE verifier, exact HTTPS redirect URI, and expiry.
- Never store raw OAuth state, plaintext PKCE verifier, authorization code,
  access token, or provider response in logs.
- The caller must obtain tenant and user binding from the authenticated,
  tenant-authorized transaction context, not from callback query parameters.
- Implement consume as a single atomic database statement, for example:

```sql
UPDATE rinovyx_meta_oauth_transactions
   SET consumed_at = $6
 WHERE state_hash = $1
   AND provider = $2
   AND tenant_id = $3
   AND initiating_user_id = $4
   AND consumed_at IS NULL
   AND expires_at > $6
RETURNING provider, tenant_id, initiating_user_id,
          encrypted_code_verifier, redirect_uri, expires_at;
```

The operation must run inside the same tenant-scoped transaction and include
the tenant predicate even when row-level security is enabled. A callback is
rejected if no row is returned. Two concurrent callbacks must never both
succeed.

## Not yet implemented

The repository adapter, database migration, schema-readiness registration,
router mounting, Meta token exchange, and webhook handlers remain deliberately
separate follow-up work. They must be delivered together only after reconciling
the current migration lineage and permission/RLS conventions.
