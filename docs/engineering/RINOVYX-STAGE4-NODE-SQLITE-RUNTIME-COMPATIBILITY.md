# RINOVYX — Stage 4 Node.js SQLite Runtime Compatibility Finding

- **Document ID:** `RINOVYX-REPORT-STAGE4-NODE-COMPAT-001`
- **Date:** 2026-12-07
- **Status:** READ-ONLY ENGINEERING FINDING
- **Scope:** Runtime compatibility only; no source changes

## 1. Exact repository evidence

Reviewed branch: `integration/infinyx-core-runtime-v1`.

Current `package.json` declares:
```json
"engines": { "node": ">=22.12.0" }
```

Current `.nvmrc` contains `22`, and `.github/workflows/ci.yml` configures `actions/setup-node` with `node-version: 22`. This selects the current Node 22 release line, not the declared minimum patch release. The workflow therefore does not prove compatibility at Node 22.12.0.

The existing Stage 4 SQLite adapter uses the built-in `node:sqlite` module.

## 2. Official Node.js version history

The official Node.js v22.12.0 CLI documentation lists `--experimental-sqlite` as the flag required to enable `node:sqlite`.

The official Node.js v22.13.0 documentation records that SQLite became unflagged in v22.13.0, while remaining an experimental-stability API.

Sources:
- https://nodejs.org/download/release/v22.12.0/docs/api/cli.html
- https://nodejs.org/download/release/v22.13.0/docs/api/cli.html

## 3. Finding

The repository's declared minimum `>=22.12.0` is inconsistent with an assumption that the built-in SQLite adapter starts without an experimental flag across the full supported range.

The current CI configuration does not close this gap because it tests the moving Node 22 line rather than explicitly testing 22.12.0 and the intended minimum.

## 4. Recommended resolution

Recommended engineering change, pending explicit engineering/Founder acceptance:
1. Raise the minimum to `>=22.13.0` if the project intends to use built-in `node:sqlite` without a startup flag.
2. Pin CI to test the exact minimum patch (22.13.0) in addition to the current supported Node 22 line.
3. Add a runtime smoke test that imports and opens `node:sqlite` without `--experimental-sqlite`.
4. Record the experimental stability status as a known runtime risk; unflagged does not mean stable.

Alternative: retain 22.12.0 only if the product deliberately supports and tests the required experimental startup flag. This is not the recommended path.

## 5. Governance

This is a read-only finding and recommendation. No `package.json`, `.nvmrc`, workflow, lockfile, source, or runtime setting was changed. No implementation, migration, merge, release, or deployment is authorized by this report.
