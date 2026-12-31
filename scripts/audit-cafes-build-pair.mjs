// Compare two local metadata files without loading any of the listed assets.
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MiB = 1024 * 1024;
const metadataLimit = 8 * MiB;
const receipt = [
  'dataviewer/solvers/adapters/cafes-qh9-orbital-gpujs-adapter.mjs',
  'dataviewer/solvers/adapters/gpujs-qh9-orbital-worker.js',
  'dataviewer/solvers/app.mjs',
  'dataviewer/solvers/index.html',
  'dataviewer/orbitals/library.json',
  'dataviewer/solvers/adapter-contract.mjs',
  'dataviewer/solvers/adapters/cafes-qh9-benchmark-evidence.mjs'
];
const dependencies = [
  'dataviewer/solvers/adapters/browser-worker-capacity.mjs',
  'dataviewer/solvers/adapters/gpujs-qh9-orbital-host.mjs',
  'dataviewer/solvers/adapters/native-scheduler.mjs',
  'dataviewer/solvers/adapters/gpujs-runtime/gpu-browser.min.js',
  'dataviewer/orbitals/library.mjs',
  'dataviewer/orbitals/stored-qh9.mjs',
  'dataviewer/orbitals/volume.mjs'
];
// Compressed sample pins from the reviewed two-field Pages profile.
const payloads = new Map([
  ['dataviewer/orbitals/data/cafes-qm9/qm9_000001__frame-000217.json.gz',
    { bytes: 22392, sha256: '0b3e3d495ff6ae464e18ed7cf1825661ff2aac1fbcf02346c9bc23a8cf43083c' }],
  ['dataviewer/orbitals/data/cafes-qm9/qm9_000002__frame-000226.json.gz',
    { bytes: 16836, sha256: 'c2ecc3c016d3ad78cd651375a9b45e92fb3cd5450bb3c0c36935eb30472c77f0' }]
]);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const isDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function check(condition, reason) {
  if (!condition) throw new Error('CAFES metadata rejected: ' + reason);
}

function parse(bytes, expected, name) {
  check(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= metadataLimit, name + ' size');
  check(isDigest(expected) && sha256(bytes) === expected, name + ' digest mismatch');
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new Error('CAFES metadata rejected: invalid ' + name + ' JSON');
  }
}

function indexRows(rows, name) {
  check(Array.isArray(rows), 'missing ' + name + ' list');
  const byPath = new Map();
  for (const row of rows) {
    const path = row?.path;
    check(typeof path === 'string' && !/[\\\x00-\x1f]/.test(path)
      && path.split('/').every(part => part && part !== '.' && part !== '..')
      && Number.isSafeInteger(row.bytes) && row.bytes >= 0 && row.bytes <= 100 * MiB
      && isDigest(row.sha256), 'malformed ' + name + ' entry');
    check(!byPath.has(path), 'duplicate ' + name + ' path');
    byPath.set(path, row);
  }
  return byPath;
}

export function inspectCafesBuildPair(releaseBytes, inventoryBytes, commit, releaseSHA256, inventorySHA256) {
  check(typeof commit === 'string' && /^[a-f0-9]{40}$/.test(commit), 'invalid reviewed commit');
  const release = parse(releaseBytes, releaseSHA256, 'release');
  const inventory = parse(inventoryBytes, inventorySHA256, 'inventory');
  check(release?.schema === 1 && inventory?.schema === 1 && inventory.release === 'site-release.json',
    'invalid release or inventory schema');
  check(release.source?.commit === commit && inventory.source?.commit === commit, 'source commit mismatch');
  const before = indexRows(release.payloadBeforeSiteMetadata, 'release');
  const after = indexRows(inventory.files, 'inventory');
  const binding = after.get('site-release.json');
  check(!before.has('site-release.json') && !before.has('site-inventory.json') && !after.has('site-inventory.json')
    && binding?.bytes === releaseBytes.length && binding.sha256 === releaseSHA256, 'invalid release binding');
  const artifacts = [...receipt, ...dependencies, ...payloads.keys()].map(path => {
    const source = before.get(path), emitted = after.get(path);
    const maxBytes = path === 'dataviewer/orbitals/library.json' ? 1_000_000 : MiB;
    check(source && emitted && source.bytes > 0 && source.bytes <= maxBytes
      && source.bytes === emitted.bytes && source.sha256 === emitted.sha256, 'missing or inconsistent ' + path);
    const pin = payloads.get(path);
    if (pin) check(source.bytes === pin.bytes && source.sha256 === pin.sha256, 'unexpected fixture ' + path);
    return { path, bytes: source.bytes, sha256: source.sha256 };
  });
  return { scope: 'Reviewed metadata consistency only', sourceCommit: commit, releaseSHA256, inventorySHA256,
    artifacts, deployedBytesVerified: false, executionVerified: false };
}

function readLocal(path) {
  check(!/^[\\/]{2}/.test(path) && lstatSync(path).isFile(), 'expected a local regular file');
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(fd);
    check(stat.isFile() && stat.size > 0 && stat.size <= metadataLimit, 'invalid metadata file or size');
    const bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset);
      if (count === 0) break;
      offset += count;
    }
    check(offset === stat.size, 'incomplete or changing input');
    return bytes.subarray(0, stat.size);
  } finally {
    closeSync(fd);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [release, inventory, commit, releaseSHA256, inventorySHA256] = process.argv.slice(2);
    check(process.argv.length === 7, 'supply release, inventory, reviewed source SHA and both reviewed digests');
    const result = inspectCafesBuildPair(readLocal(release), readLocal(inventory), commit, releaseSHA256, inventorySHA256);
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error.message.startsWith('CAFES metadata rejected:') ? error.message : 'Invalid local CAFES metadata.');
    process.exitCode = 1;
  }
}
