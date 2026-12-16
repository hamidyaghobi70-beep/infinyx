## Purpose

<!-- What problem does this change solve? -->

## Scope and affected boundaries

<!-- API, domain, persistence, migrations, security, UI, CI, docs, operations -->

## Exact source

- Base branch:
- Base SHA:
- Head SHA:

## Validation performed

- [ ] `npm run typecheck`
- [ ] `npm run build`
- [ ] `npm test`
- [ ] `npm run test:process`
- [ ] `npm run db:migrate:check`
- [ ] Relevant PostgreSQL / Keycloak integration tests
- [ ] Relevant browser E2E tests

List the exact commands and distinguish local execution from GitHub Actions evidence.

## Database and migration impact

- [ ] No migration change
- [ ] New forward-only migration; historical upgrade and rerun tested
- [ ] Existing migration history was not rewritten

## Security, tenancy and privacy

- [ ] Authentication and authorization impact assessed
- [ ] Cross-tenant access and negative cases tested where relevant
- [ ] No secrets, customer data, or sensitive logs added

## Runtime and release impact

- [ ] No external side effects enabled
- [ ] No production deployment or real-money behavior authorized by this PR
- [ ] Documentation and release gates updated to match actual behavior

## Known limitations

<!-- State what remains unimplemented, untested, or environment-dependent. -->
