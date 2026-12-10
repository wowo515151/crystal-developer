import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { readPackageArchive, stageSolverPackages, validateSolverPackageArchive, validateSolverPackageSpecification } from '../scripts/stage-solver-packages.mjs';

function fixture(name, content = 'verified fixture', type = '0') {
  const header = Buffer.alloc(512);
  header.write(name, 0, 100);
  header.write('0000644\0', 100); header.write('0000000\0', 108); header.write('0000000\0', 116);
  header.write(Buffer.byteLength(content).toString(8).padStart(11, '0') + '\0', 124);
  header.fill(32, 148, 156); header.write(type, 156);
  const checksum = header.reduce((sum, value) => sum + value, 0);
  header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148);
  const padding = Buffer.alloc(Math.ceil(Buffer.byteLength(content) / 512) * 512);
  padding.write(content);
  const bytes = gzipSync(Buffer.concat([header, padding, Buffer.alloc(1024)]));
  return [bytes, 'sha512-' + createHash('sha512').update(bytes).digest('base64')];
}

function archiveFixture(entries) {
  const members = [];
  for (const [name, content] of entries) {
    const header = Buffer.alloc(512);
    header.write(name, 0, 100); header.write('0000644\0', 100); header.write('0000000\0', 108); header.write('0000000\0', 116);
    header.write(Buffer.byteLength(content).toString(8).padStart(11, '0') + '\0', 124);
    header.fill(32, 148, 156); header.write('0', 156);
    header.write('0000000\0', 257); header.write('ustar\0', 257); header.write('00', 263);
    const checksum = header.reduce((sum, value) => sum + value, 0);
    header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148);
    const body = Buffer.from(content, 'utf8');
    const padding = Buffer.alloc(Math.ceil(body.length / 512) * 512); body.copy(padding);
    members.push(header, padding);
  }
  const bytes = gzipSync(Buffer.concat([...members, Buffer.alloc(1024)]));
  return [bytes, 'sha512-' + createHash('sha512').update(bytes).digest('base64')];
}

const rdkitSpecification = JSON.parse(readFileSync(new URL('../solver-pipeline/packages.json', import.meta.url), 'utf8'))
  .packages.find(item => item.name === '@rdkit/rdkit');

test('reads only integrity-verified ordinary package files as inert bytes', () => {
  const [bytes, integrity] = fixture('package/dist/example.js');
  assert.equal(readPackageArchive(bytes, integrity).get('package/dist/example.js').toString(), 'verified fixture');
  const altered = Buffer.from(bytes); altered[15] ^= 1;
  assert.throws(() => readPackageArchive(altered, integrity), /integrity mismatch/u);
});

test('refuses traversal, backslashes, links and unreviewed extended records', () => {
  for (const [name, type] of [['package/../escape', '0'], ['package/a\\b', '0'], ['/absolute', '0'], ['package/link', '1'], ['package/link', '2'], ['package/pax', 'x']]) {
    const [bytes, integrity] = fixture(name, 'untrusted', type);
    assert.throws(() => readPackageArchive(bytes, integrity), undefined, `${name} ${type}`);
  }
});

test('refuses malformed and oversized compressed input before materialization', () => {
  assert.throws(() => readPackageArchive(Buffer.alloc(0), ''));
  assert.throws(() => readPackageArchive(Buffer.alloc(8 * 1024 * 1024 + 1), ''));
  assert.throws(() => readPackageArchive(Buffer.from('not gzip'), 'sha512-' + createHash('sha512').update('not gzip').digest('base64')));
});

test('workstation acquisition fails before filesystem or network work', async () => {
  // This test is deliberately only for a source-only workstation environment.
  if (process.env.GITHUB_ACTIONS !== 'true') await assert.rejects(stageSolverPackages('not-created'), /restricted to GitHub Actions/u);
});

test('only the exact captured RDKit package identity, tarball URL, integrity and member map are permitted', () => {
  assert.ok(rdkitSpecification);
  assert.equal(validateSolverPackageSpecification(rdkitSpecification), true);
  assert.equal(rdkitSpecification.version, '2026.9.3');
  assert.equal(rdkitSpecification.url, 'https://registry.npmjs.org/@rdkit/rdkit/-/rdkit-2026.9.3.tgz');
  assert.equal(rdkitSpecification.integrity, 'sha512-95tRQOv/ouVdi132vuLJGiTFhBWkfCM3bTANHWd6l7cBroilbkNfrfpaKiSMuiELy2i98TF1gRnlBTaedbXXqw==');
  const mutations = [
    ['arbitrary scope', { name: '@other/library' }],
    ['other package', { name: '@rdkit/other' }],
    ['other version', { version: '2026.9.4' }],
    ['constructed or alternate URL', { url: 'https://registry.npmjs.org/@rdkit/rdkit/-/rdkit-2026.9.4.tgz' }],
    ['redirect-capable host', { url: 'https://example.invalid/rdkit.tgz' }],
    ['integrity substitution', { integrity: 'sha512-' + 'A'.repeat(86) + '==' }],
    ['metadata source substitution', { metadataSource: 'https://registry.npmjs.org/@rdkit%2Frdkit/latest' }],
    ['license substitution', { license: 'MIT' }],
    ['unreviewed selected member', { members: { ...rdkitSpecification.members, 'package/src/index.js': 'other.js' } }],
    ['unreviewed required member', { requiredMembers: ['package/dist/another.d.ts'] }],
  ];
  for (const [label, change] of mutations) assert.throws(() => validateSolverPackageSpecification({ ...rdkitSpecification, ...change }), undefined, label);
  assert.throws(() => validateSolverPackageSpecification({ ...rdkitSpecification, name: 'unscoped-name', url: 'https://registry.npmjs.org/unscoped-name/-/unscoped-name-2026.9.3.tgz' }), undefined,
    'the RDKit identity remains bound to its exact scoped name');
});

test('synthetic RDKit archive verification checks metadata, optional/peer dependencies, exact members and retained BSD notice without importing bytes', () => {
  const metadata = JSON.stringify({ name: '@rdkit/rdkit', version: '2026.9.3', license: 'BSD-3-Clause', dependencies: {} });
  const entries = [
    ['package/package.json', metadata],
    ['package/dist/RDKit_minimal.js', 'synthetic unexecuted wrapper bytes'],
    ['package/dist/RDKit_minimal.wasm', 'synthetic unexecuted wasm bytes'],
    ['package/dist/RDKit_minimal.d.ts', 'declare function get_mol(): void;'],
    ['package/LICENSE', 'Copyright (c) synthetic fixture\nBSD 3-Clause License\nRedistribution and use in source and binary forms are permitted.\n'],
  ];
  const [bytes, integrity] = archiveFixture(entries);
  const members = readPackageArchive(bytes, integrity);
  const verified = validateSolverPackageArchive(rdkitSpecification, members);
  assert.equal(verified.metadata.name, '@rdkit/rdkit');
  assert.equal(verified.metadata.version, '2026.9.3');
  assert.deepEqual(verified.verifiedOnlyMembers.map(item => item.member), ['package/dist/RDKit_minimal.d.ts']);
  assert.equal(verified.verifiedOnlyMembers[0].published, false);
  assert.deepEqual(Object.keys(rdkitSpecification.members), [
    'package/dist/RDKit_minimal.js', 'package/dist/RDKit_minimal.wasm', 'package/LICENSE',
  ]);

  for (const mutate of [
    rows => rows.filter(([name]) => name !== 'package/dist/RDKit_minimal.d.ts'),
    rows => rows.filter(([name]) => name !== 'package/LICENSE'),
    rows => rows.map(([name, body]) => [name, name === 'package/LICENSE' ? 'BSD 3-Clause License\nnotice absent' : body]),
    rows => rows.map(([name, body]) => [name, name === 'package/LICENSE' ? 'Copyright (c) synthetic fixture\nBSD 3-Clause License\n' : body]),
    rows => rows.map(([name, body]) => [name, name === 'package/package.json'
      ? JSON.stringify({ name: '@rdkit/rdkit', version: '2026.9.3', license: 'BSD-3-Clause', dependencies: {}, optionalDependencies: { extra: '1' } }) : body]),
    rows => rows.map(([name, body]) => [name, name === 'package/package.json'
      ? JSON.stringify({ name: '@rdkit/rdkit', version: '2026.9.3', license: 'BSD-3-Clause', dependencies: {}, peerDependencies: { extra: '1' } }) : body]),
  ]) {
    const [changedBytes, changedIntegrity] = archiveFixture(mutate(entries));
    assert.throws(() => validateSolverPackageArchive(rdkitSpecification, readPackageArchive(changedBytes, changedIntegrity)));
  }
  const altered = Buffer.from(bytes); altered[20] ^= 1;
  assert.throws(() => readPackageArchive(altered, integrity), /integrity mismatch/u);
});
