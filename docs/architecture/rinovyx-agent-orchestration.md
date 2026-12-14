# RINOVYX Agent Orchestration

## What is implemented

The `RINOVYX AI Agent Orchestration` GitHub Actions workflow coordinates repository-local specialist gates for every pull request targeting the technical-candidate integration branch and for pushes to the orchestrator branch.

The coordinator records the exact head/base SHA and changed-file inventory. Specialist gates run:
- TypeScript type checking and production compilation.
- Migration-source validation.
- Security-focused Vitest suite.
- Full unit/API Vitest suite.
- A release-policy check documenting the workflow's read-only boundary.

Each run publishes a Markdown and JSON evidence artifact. A failed gate fails the workflow. Runs are cancelled when superseded by a newer commit. The workflow uses read-only GitHub permissions, locked dependencies, no external model endpoint, no additional service, and no paid AI API.

## Important capability boundary

This first executable version is a deterministic agent orchestrator, not autonomous LLM inference. Its agents are specialized automated workers with explicit responsibilities and machine-verifiable gates. No model is called and no repository content is transmitted to an AI vendor. A genuine reasoning-model agent requires an approved inference runtime and credentials; do not silently introduce a paid endpoint or assume GitHub-hosted inference is free.

A future model adapter must be explicitly enabled, use a founder-approved endpoint/model, minimize transmitted context, redact secrets, enforce output schemas, and remain advisory. Model output must never override deterministic checks or repository permissions.

## Founder control

Routine engineering evidence is generated automatically. Only the founder authorizes consequential business decisions and production release. The workflow cannot merge, deploy, run production migrations, activate paid services, or bypass branch protection.

## Run locally

```sh
npm ci
node scripts/rinovyx-ai-agents.mjs
```

The report is written to `artifacts/rinovyx-agent-report.md` and `artifacts/rinovyx-agent-report.json`.
