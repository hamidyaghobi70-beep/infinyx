# Audit Evidence Registry

This directory indexes independent audit evidence. Do not claim audit approval without the exact auditor-authored report and audited commit SHA.

Each audit record must state:

- Audit ID and report location
- Auditor identity or authorized role
- Exact repository, branch, and commit SHA audited
- Scope included and explicitly excluded
- Findings, severity, and disposition
- Evidence links, including relevant CI run IDs
- Decision: approve, conditional approval, or hold
- Date and limitations

A green CI run is technical evidence, not an independent audit. Audit approval is not Founder operational authorization.

See the [Documentation Registry](../README.md).
