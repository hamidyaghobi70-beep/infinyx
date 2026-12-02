import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const validator = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../scripts/validate-document-registry.mjs');
const roots = [];
function fixture(rows) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'infinyx-doc-registry-'));
  roots.push(root);
  const dir = path.join(root, 'docs/governance/document-control');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'policy.md'), '# policy\n');
  const table = [
    '| Document ID | Canonical title / expected artifact | Version | Status | Canonical path / evidence |',
    '|---|---|---|---|---|',
    ...rows,
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'registry.md'),
    '# Registry\n\nRegistry ID: TEST\nVersion: 1\nStatus: Proposed\nLast reviewed against repository: today\n\n' + table + '\n');
  return root;
}
function run(root) {
  return spawnSync(process.execPath, [validator], { cwd: root, encoding: 'utf8' });
}
test.after(() => roots.forEach(root => fs.rmSync(root, { recursive: true, force: true })));

const missing = '| INFINYX-SHUTDOWN-TIMEOUT-v6.2 | Original contract | 6.2 | **MISSING** | No verified original found |';
const eng = '| INFINYX-ENG-002 | Proposed design contract | — | PROPOSED | [policy](./policy.md) |';

test('accepts a valid registry and existing canonical path', () => {
  const result = run(fixture([missing, eng]));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /validation passed/);
});
test('rejects duplicate document IDs', () => {
  const result = run(fixture([missing, eng, eng]));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Duplicate Document ID/);
});
test('rejects invalid status values', () => {
  const bad = '| INFINYX-ENG-002 | Proposed design contract | — | MAYBE | [policy](./policy.md) |';
  const result = run(fixture([missing, bad]));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /invalid status/);
});
test('rejects missing local canonical paths', () => {
  const bad = '| INFINYX-ENG-002 | Proposed design contract | — | PROPOSED | [policy](./absent.md) |';
  const result = run(fixture([missing, bad]));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /points to a missing file/);
});
test('rejects GitHub evidence links that are not commit-pinned', () => {
  const bad = '| INFINYX-ENG-002 | Proposed design contract | — | PROPOSED | [policy](https://github.com/example/repo/blob/main/policy.md) |';
  const result = run(fixture([missing, bad]));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /not commit-pinned/);
});
test('keeps the unrecovered v6.2 original marked MISSING', () => {
  const bad = '| INFINYX-SHUTDOWN-TIMEOUT-v6.2 | Original contract | 6.2 | PROPOSED | [policy](./policy.md) |';
  const result = run(fixture([bad, eng]));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /must remain MISSING/);
});
