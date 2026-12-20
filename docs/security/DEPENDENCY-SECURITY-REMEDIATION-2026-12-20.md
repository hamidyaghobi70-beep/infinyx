# Dependency Security Remediation — 2026-12-20

- Status: PATCH APPLIED IN BRANCH; EXACT-HEAD AUDIT PENDING
- Advisory: GHSA-p4f5-76q4-ffq7 / CVE-2026-140097
- Package: `vite`
- Previous locked version: `7.3.7`
- Patched version: `7.3.8`

The previous exact-head CI audit identified one critical direct development dependency vulnerability in Vite 7.3.7. The advisory affects network-exposed Vite development servers and identifies 7.3.8 as the fixed release for the Vite 7 line.

Applied:
- `package.json` pins Vite to `7.3.8`;
- `package-lock.json` root devDependency, resolved tarball, integrity and package version are updated to the published 7.3.8 artifact;
- dependency graph and other packages are otherwise unchanged.

The lockfile's Vite 7.3.8 integrity is:
`sha512-3tTi78MAKhVk9h+YZVXMQ8POmneJuE97QUPAWtJghHzhH7BAyiqQOC2KZh1DWOsu/USB2cRXhznPByaabvYXfw==`

Acceptance: exact-head `npm ci`, build, full test suite and `npm audit` must pass. Do not waive the audit or assume remediation is complete until the current CI run reports success.
