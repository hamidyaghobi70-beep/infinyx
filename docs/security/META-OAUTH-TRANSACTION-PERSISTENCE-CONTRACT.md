# Meta OAuth transaction persistence contract

This layer defines the storage boundary only. It is not mounted into the API
and does not create tables or perform provider network requests.

## Required production repository behavior

- Insert only the SHA-256 state digest, provider, tenant ID, initiating user ID,
  exact HTTPS redirect URI, and expiry.
- Do not persist raw OAuth state, authorization codes, access tokens, or
  provider responses.
- Do not generate or persist a PKCE verifier for Instagram Business Login:
  Meta's published Instagram Business Login contract does not establish PKCE
  support for this flow. Do not send PKCE parameters unless Meta documents
  support for this exact authorization flow.
- The caller must obtain tenant and user binding from the authenticated,
  tenant-authorized transaction context, not callback query parameters.
- Implement consume as one atomic conditional database statement:

```sql
UPDATE rinovyx_meta_oauth_transactions
   SET consumed_at = $5
 WHERE state_hash = $1
   AND provider = $2
   AND tenant_id = $3
   AND initiating_user_id = $4
   AND consumed_at IS NULL
   AND expires_at > $5
RETURNING provider, tenant_id, initiating_user_id, redirect_uri, expires_at;
```

The operation must run inside the same tenant-scoped transaction and include
the tenant predicate even when row-level security is enabled. A callback is
rejected if no row is returned. Two concurrent callbacks must never both
succeed.

## Remaining integration work

The authenticated start/callback routes, same-session callback binding,
provider token exchange, encrypted credential persistence, and webhook
handlers remain separate integration work. They must be mounted only behind
the existing authenticated API and CSRF boundary.
