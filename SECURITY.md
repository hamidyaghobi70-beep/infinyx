# Security policy

INFINYX / RINOVYX is an actively developed project and is not approved for production use.

## Reporting a vulnerability

Please do not publish exploit details, credentials, private keys, customer information, or other sensitive data in a public issue or pull request.

If GitHub's private vulnerability reporting feature is enabled for this repository, use the repository's **Security → Report a vulnerability** flow. If it is unavailable, contact the repository owner through a private GitHub communication channel and ask for a secure reporting route.

Include, where safe:
- the affected commit SHA and component;
- the impact and conditions required to reproduce the issue;
- a minimal reproduction that does not access real customer data;
- relevant logs with secrets, tokens, identifiers, and personal data removed.

Do not attempt to access another tenant's data, disrupt shared services, or test against production systems.

## Scope and expectations

- The default branch and active development branches may have different code; report the exact branch and SHA.
- A green CI run is not a security certification or production-readiness approval.
- No response-time commitment or bug-bounty program is promised by this policy.
- Do not disclose a vulnerability publicly until the repository owner has had a reasonable opportunity to investigate and coordinate a fix.
