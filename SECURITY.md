# Security Policy

## Scope

This policy applies to security vulnerabilities in the RINOVYX code and repository configuration. The public repository is not a statement that the application is production-ready or approved for real customer data.

## Reporting a vulnerability

**Do not report suspected vulnerabilities in a public GitHub issue, discussion, pull request or commit.**

Use GitHub's private vulnerability reporting / Security Advisory workflow for this repository if it is enabled. If private reporting is not available, contact the repository maintainer privately through an established private channel and ask for a secure reporting route before sending technical details.

Do not include passwords, access tokens, private keys, bank credentials, live customer data, payment receipts or other secrets in a report. Use synthetic examples and redact identifying values.

A useful report includes:

- affected component, file path and commit SHA;
- concise impact and security boundary involved;
- reproducible steps using a local or disposable test environment;
- sanitized request/response evidence and relevant logs;
- suggested mitigation, if known.

Do not attempt to access, modify, exfiltrate or disrupt another person's data or a live service while validating a finding. Stop testing if you encounter real personal or financial data.

## Response and disclosure

The maintainers will assess reports, request clarification through the private channel where necessary, and coordinate remediation and disclosure with the reporter. No response-time or remediation-time guarantee is made by this document.

Do not publish exploit details or non-public vulnerability information before coordinated disclosure has been agreed. Security fixes should be reviewed and tested against the exact commit they are intended to protect.

## Supported versions

There is no production-supported release at this time. Report vulnerabilities affecting the current active development line and identify the exact commit or branch tested.
