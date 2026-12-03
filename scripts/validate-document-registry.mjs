import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const registryPath = path.join(root, 'docs/governance/document-control/registry.md');
const errors = [];

function fail(message) {
  errors.push(message);
}

if (!fs.existsSync(registryPath)) {
  console.error('Document registry is missing: docs/governance/document-control/registry.md');
  process.exit(1);
}

const source = fs.readFileSync(registryPath, 'utf8');
for (const field of ['Registry ID:', 'Version:', 'Status:', 'Last reviewed against repository:']) {
  if (!source.includes(field)) fail(`Registry metadata is missing "${field}"`);
}

const lines = source.split(/\r?\n/);
const headerIndex = lines.findIndex(line => line.trim().startsWith('| Document ID |'));
if (headerIndex < 0) {
  fail('Could not find the critical document register table header.');
} else {
  const headers = lines[headerIndex].split('|').map(value => value.trim()).filter(Boolean);
  const requiredHeaders = ['Document ID', 'Canonical title / expected artifact', 'Version', 'Status', 'Canonical path / evidence'];
  for (const header of requiredHeaders) {
    if (!headers.includes(header)) fail(`Registry table is missing column "${header}".`);
  }

  const indexes = Object.fromEntries(requiredHeaders.map(name => [name, headers.indexOf(name)]));
  const seenIds = new Set();
  const records = [];

  for (let i = headerIndex + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith('|')) {
      if (records.length) break;
      continue;
    }
    if (/^\|\s*:?-{3,}/.test(line)) continue;
    const cells = line.split('|').slice(1, -1).map(value => value.trim());
    if (!cells.length || cells.every(value => !value)) continue;
    const id = cells[indexes['Document ID']]?.replace(/\*\*/g, '').trim();
    const status = cells[indexes.Status]?.replace(/\*\*/g, '').trim();
    const evidence = cells[indexes['Canonical path / evidence']] ?? '';

    if (!id) {
      fail(`Registry row ${i + 1} has no Document ID.`);
      continue;
    }
    if (seenIds.has(id)) fail(`Duplicate Document ID: ${id}`);
    seenIds.add(id);

    if (!/^(DRAFT|PROPOSED|APPROVED|ACTIVE|SUPERSEDED|WITHDRAWN|MISSING)(\s*\/\s*VERIFY)?$/.test(status ?? '')) {
      fail(`Document ${id} has an invalid status: "${status}".`);
    }

    const links = [...evidence.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)].map(match => match[1]);
    const localLinks = links.filter(link => !/^(?:[a-z]+:)?\/\//i.test(link) && !link.startsWith('#'));

    if (status === 'MISSING') {
      if (localLinks.length) fail(`Document ${id} is marked MISSING but includes a local canonical-file link.`);
    } else if (!links.length) {
      fail(`Document ${id} is not MISSING but has no canonical-file link.`);
    }

    for (const link of links.filter(value => /^https:\/\/github\.com\//i.test(value))) {
      const match = link.match(/^https:\/\/github\.com\/[^/]+\/[^/]+\/blob\/([a-f0-9]{40})\/.+/i);
      if (!match) fail(`Document ${id} has a GitHub link that is not commit-pinned: ${link}`);
    }

    for (const link of localLinks) {
      const cleanLink = decodeURIComponent(link.split('#')[0].split('?')[0]);
      const target = path.resolve(path.dirname(registryPath), cleanLink);
      if (target !== root && !target.startsWith(root + path.sep)) {
        fail(`Document ${id} links outside the repository: ${link}`);
      } else if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
        fail(`Document ${id} points to a missing file: ${link}`);
      }
    }

    records.push({ id, status, evidence });
  }

  const shutdown = records.find(record => record.id === 'INFINYX-SHUTDOWN-TIMEOUT-v6.2');
  if (!shutdown) fail('Required blocker INFINYX-SHUTDOWN-TIMEOUT-v6.2 is absent from the registry.');
  else if (shutdown.status !== 'MISSING') fail('INFINYX-SHUTDOWN-TIMEOUT-v6.2 must remain MISSING until the original is verified.');

  const eng002 = records.find(record => record.id === 'INFINYX-ENG-002');
  if (eng002 && eng002.status !== 'PROPOSED') {
    fail('INFINYX-ENG-002 must remain PROPOSED unless its authority and approval are separately evidenced.');
  }
}

if (errors.length) {
  console.error('Document registry validation failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Document registry validation passed.');
console.log('All registered local paths exist; IDs and statuses are valid.');
console.log('The unrecovered Shutdown Timeout Contract remains explicitly marked MISSING.');
