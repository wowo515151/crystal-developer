import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';
import { setBuildDiagnosticContext } from './build-diagnostic.mjs';

const MAX_ARCHIVE = 8 * 1024 * 1024;
const MAX_EXPANDED = 16 * 1024 * 1024;
const RDKIT_NAME = '@rdkit/rdkit';
const RDKIT_VERSION = '2026.9.3';
const RDKIT_URL = 'https://registry.npmjs.org/@rdkit/rdkit/-/rdkit-2026.9.3.tgz';
const RDKIT_INTEGRITY = 'sha512-95tRQOv/ouVdi132vuLJGiTFhBWkfCM3bTANHWd6l7cBroilbkNfrfpaKiSMuiELy2i98TF1gRnlBTaedbXXqw==';
const RDKIT_METADATA_SOURCE = 'https://registry.npmjs.org/@rdkit%2Frdkit/2026.9.3';
const RDKIT_SELECTED_MEMBERS = Object.freeze({
  'package/dist/RDKit_minimal.js': 'rdkit-2026.9.3-minimal.js',
  'package/dist/RDKit_minimal.wasm': 'rdkit-2026.9.3-minimal.wasm',
  'package/LICENSE': 'rdkit-2026.9.3-LICENSE.txt',
});
const RDKIT_REQUIRED_MEMBERS = Object.freeze(['package/dist/RDKit_minimal.d.ts']);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const string = bytes => bytes.toString('utf8').split('\0', 1)[0];
const licenseMemberPresence = members => ({
  canonical: members.has('package/LICENSE'),
  LICENSEtxt: members.has('package/LICENSE.txt'),
  lowercaseLICENSEtxt: members.has('package/license.txt'),
  LICENCE: members.has('package/LICENCE'),
});
const selectedLicenseGuard = content => content == null ? 'selected-member-missing'
  : content.length === 0 ? 'selected-member-empty'
    : content.length > MAX_EXPANDED ? 'selected-member-oversized' : 'selected-member-valid';

export function validateSolverPackageSpecification(specification) {
  setBuildDiagnosticContext('package-manifest');
  assert.ok(specification && typeof specification === 'object' && !Array.isArray(specification));
  assert.ok(typeof specification.name === 'string'
    && (/^[a-z][a-z0-9-]*$/u.test(specification.name) || specification.name === RDKIT_NAME),
  'only the existing unscoped packages and the one reviewed RDKit package are accepted');
  assert.match(specification.version, /^\d+\.\d+\.\d+$/u);
  if (specification.name === RDKIT_NAME) {
    assert.equal(specification.version, RDKIT_VERSION);
    assert.equal(specification.license, 'BSD-3-Clause');
    assert.equal(specification.url, RDKIT_URL);
    assert.equal(specification.integrity, RDKIT_INTEGRITY);
    assert.equal(specification.metadataSource, RDKIT_METADATA_SOURCE);
    assert.deepEqual(specification.members, RDKIT_SELECTED_MEMBERS);
    assert.deepEqual(specification.requiredMembers, RDKIT_REQUIRED_MEMBERS);
  } else {
    assert.match(specification.name, /^[a-z][a-z0-9-]*$/u);
    assert.equal(specification.url, `https://registry.npmjs.org/${specification.name}/-/${specification.name}-${specification.version}.tgz`);
    assert.equal(specification.metadataSource, `https://registry.npmjs.org/${specification.name}/${specification.version}`);
    assert.ok(!Object.hasOwn(specification, 'requiredMembers'), 'verification-only members are limited to the reviewed RDKit package');
  }
  assert.match(specification.integrity, /^sha512-[A-Za-z0-9+/]{86}==$/u);
  assert.equal(typeof specification.license, 'string');
  assert.ok(specification.members && typeof specification.members === 'object' && !Array.isArray(specification.members));
  return true;
}

export function validateSolverPackageArchive(specification, members) {
  validateSolverPackageSpecification(specification);
  setBuildDiagnosticContext('package-metadata');
  assert.ok(members instanceof Map, 'verified package members must be a Map');
  const metadataText = members.get('package/package.json')?.toString('utf8') || '{}';
  const metadata = JSON.parse(metadataText);
  assert.equal(metadata.name, specification.name); assert.equal(metadata.version, specification.version);
  assert.equal(metadata.license, specification.license);
  assert.equal(Object.keys(metadata.dependencies || {}).length, 0, 'separate runtime dependencies require review');
  if (specification.name === RDKIT_NAME) {
    for (const key of ['optionalDependencies', 'peerDependencies']) {
      assert.equal(Object.keys(metadata[key] || {}).length, 0, `RDKit ${key} require separate review`);
    }
    setBuildDiagnosticContext('selected-member');
    for (const member of Object.keys(specification.members)) {
      const content = members.get(member);
      if (member === 'package/LICENSE') {
        setBuildDiagnosticContext('license-notice', {
          guard: selectedLicenseGuard(content), members: licenseMemberPresence(members),
        });
      } else setBuildDiagnosticContext('selected-member');
      assert.ok(content?.length > 0 && content.length <= MAX_EXPANDED, `missing or oversized selected RDKit member ${member}`);
    }
    setBuildDiagnosticContext('required-member');
    const verifiedOnlyMembers = [];
    for (const member of specification.requiredMembers) {
      const content = members.get(member);
      assert.ok(content?.length > 0 && content.length <= MAX_EXPANDED, `missing or oversized required RDKit member ${member}`);
      verifiedOnlyMembers.push({ member, bytes: content.length, sha256: sha256(content), published: false });
    }
    setBuildDiagnosticContext('license-notice', {
      guard: 'notice-text', members: licenseMemberPresence(members),
    });
    const license = members.get('package/LICENSE');
    const licenseText = license?.toString('utf8') || '';
    assert.ok(license?.length > 0 && /copyright/iu.test(licenseText)
      && /redistribution and use/iu.test(licenseText),
      'RDKit archive must contain a retained BSD license notice or stop for separate license review');
    return { metadata, verifiedOnlyMembers };
  }
  return { metadata, verifiedOnlyMembers: [] };
}

// Read ordinary npm tar members into bounded memory. Nothing is extracted as
// filesystem paths, and no archive member or installation hook is executed.
export function readPackageArchive(bytes, integrity) {
  setBuildDiagnosticContext('archive-integrity');
  assert.ok(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= MAX_ARCHIVE);
  assert.match(integrity, /^sha512-[A-Za-z0-9+/]{86}==$/u);
  assert.equal('sha512-' + createHash('sha512').update(bytes).digest('base64'), integrity, 'solver package integrity mismatch');
  setBuildDiagnosticContext('archive-format');
  const tar = gunzipSync(bytes, { maxOutputLength: MAX_EXPANDED });
  const members = new Map();
  let offset = 0, finished = false;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every(value => value === 0)) { finished = true; break; }
    const octal = (field, label) => {
      const text = string(field).trim();
      assert.match(text, /^[0-7]+$/u, `invalid tar ${label}`);
      const number = Number.parseInt(text, 8);
      assert.ok(Number.isSafeInteger(number) && number >= 0);
      return number;
    };
    let checksum = 0;
    for (let i = 0; i < 512; i++) checksum += i >= 148 && i < 156 ? 32 : header[i];
    assert.equal(checksum, octal(header.subarray(148, 156), 'checksum'), 'tar header checksum mismatch');
    const prefix = string(header.subarray(345, 500));
    const name = (prefix ? prefix + '/' : '') + string(header.subarray(0, 100));
    assert.ok(name.startsWith('package/') && !name.includes('\\') && !name.includes('\ufffd'));
    assert.ok(name.split('/').every((part, index, parts) => (part && part !== '.' && part !== '..') || (part === '' && index === parts.length - 1)), 'unsafe tar member name');
    const kind = String.fromCharCode(header[156]);
    assert.ok(kind === '0' || kind === '\0' || kind === '5', 'links and extended tar entries are not accepted');
    const size = octal(header.subarray(124, 136), 'size');
    assert.ok(size <= MAX_EXPANDED && offset + 512 + size <= tar.length);
    assert.equal(string(header.subarray(157, 257)), '', 'tar link target refused');
    assert.ok(!members.has(name), 'duplicate tar member');
    if (kind === '5') assert.equal(size, 0);
    else members.set(name, tar.subarray(offset + 512, offset + 512 + size));
    offset += 512 + Math.ceil(size / 512) * 512;
    assert.ok(members.size <= 64, 'package member count exceeds budget');
  }
  assert.ok(finished, 'tar archive lacks a complete terminator');
  return members;
}

async function fetchBounded(url) {
  setBuildDiagnosticContext('package-fetch');
  const response = await fetch(url, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(30_000) });
  assert.equal(response.status, 200);
  const chunks = []; let total = 0;
  const reader = response.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      assert.ok(total <= MAX_ARCHIVE, 'solver archive exceeds download budget');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks);
}

export async function stageSolverPackages(siteRoot, manifestPath = 'solver-pipeline/packages.json') {
  setBuildDiagnosticContext('hosted-preflight');
  assertHostedEnvironment();
  setBuildDiagnosticContext('package-manifest');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.schema, 1); assert.ok(manifest.packages.length > 0 && manifest.packages.length <= 20);
  for (const specification of manifest.packages) validateSolverPackageSpecification(specification);
  const destination = path.resolve(siteRoot, 'assets/solvers');
  mkdirSync(destination, { recursive: true });
  const evidence = { schema: 1, sourceCommit: process.env.GITHUB_SHA, workflowRunId: process.env.GITHUB_RUN_ID,
    scope: 'Pinned official npm browser assets acquired on standard hosted runner; no install hooks or local workstation execution.', packages: [] };
  const destinations = new Set();
  for (const specification of manifest.packages) {
    const archive = await fetchBounded(specification.url);
    const members = readPackageArchive(archive, specification.integrity);
    const { metadata, verifiedOnlyMembers } = validateSolverPackageArchive(specification, members);
    const files = [];
    setBuildDiagnosticContext('package-publication');
    for (const [member, filename] of Object.entries(specification.members)) {
      assert.match(filename, /^[A-Za-z0-9][A-Za-z0-9._-]*$/u);
      assert.ok(!destinations.has(filename), 'duplicate published asset'); destinations.add(filename);
      const content = members.get(member);
      assert.ok(content?.length > 0 && content.length <= MAX_EXPANDED, `missing or oversized solver asset ${member}`);
      if (filename.endsWith('.json')) JSON.parse(content.toString('utf8'));
      if (filename.endsWith('-LICENSE.txt')) assert.match(content.toString('utf8'), /copyright/iu);
      writeFileSync(path.join(destination, filename), content, { flag: 'wx' });
      files.push({ member, publishedPath: `assets/solvers/${filename}`, bytes: content.length, sha256: sha256(content) });
    }
    evidence.packages.push({ name: metadata.name, version: metadata.version, license: metadata.license,
      url: specification.url, metadataSource: specification.metadataSource, integrity: specification.integrity,
      archiveSHA256: sha256(archive), verifiedOnlyMembers, files });
  }
  writeFileSync(path.join(destination, 'packages.json'), JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
  mkdirSync('dataviewer-evidence', { recursive: true });
  writeFileSync('dataviewer-evidence/solver-packages.json', JSON.stringify(evidence, null, 2) + '\n');
  return evidence;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await stageSolverPackages(process.argv[2] || 'dist');
}
