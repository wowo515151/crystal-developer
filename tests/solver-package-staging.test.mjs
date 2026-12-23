import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { readPackageArchive, stageSolverPackages, validateSolverPackageArchive, validateSolverPackageSpecification } from '../scripts/stage-solver-packages.mjs';
import { currentBuildDiagnosticContext, formatBuildDiagnostic, setBuildDiagnosticContext } from '../scripts/build-diagnostic.mjs';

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

const activePackageManifest = JSON.parse(readFileSync(new URL('../solver-pipeline/packages.json', import.meta.url), 'utf8'));
const rdkitHeldFixture = JSON.parse(readFileSync(new URL('./fixtures/rdkit-held-package-specification.json', import.meta.url), 'utf8'));
const rdkitSpecification = rdkitHeldFixture.packageSpecification;
assert.deepEqual(activePackageManifest.packages.map(item => item.name), ['openchemlib']);
assert.equal(rdkitHeldFixture.status, 'held-not-active');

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


test('build diagnostic annotations expose only a fixed title and allowlisted stage/code pair', () => {
  assert.equal(formatBuildDiagnostic('archive-integrity'),
    '::error title=CrystalDeveloper bounded build diagnostic::stage=archive-integrity;code=PACKAGE_ARCHIVE_INTEGRITY_FAILED');
  assert.throws(() => formatBuildDiagnostic('untrusted-package-path'), /unknown bounded build diagnostic stage/u);
  assert.throws(() => setBuildDiagnosticContext('untrusted-package-path'), /unknown bounded build diagnostic stage/u);
  const members = { canonical: true, LICENSEtxt: false, lowercaseLICENSEtxt: false, LICENCE: false };
  setBuildDiagnosticContext('license-notice', { guard: 'notice-text', members });
  assert.equal(formatBuildDiagnostic(),
    '::error title=CrystalDeveloper bounded build diagnostic::stage=license-notice;code=PACKAGE_LICENSE_INVALID;package=rdkit-2026.9.3;licenseGuard=notice-text;canonical=true;LICENSEtxt=false;lowercaseLICENSEtxt=false;LICENCE=false');
  setBuildDiagnosticContext('selected-member');
  assert.deepEqual(currentBuildDiagnosticContext(), { stage: 'selected-member', code: 'PACKAGE_SELECTED_MEMBER_MISSING' });
  assert.equal(formatBuildDiagnostic(),
    '::error title=CrystalDeveloper bounded build diagnostic::stage=selected-member;code=PACKAGE_SELECTED_MEMBER_MISSING');
  assert.throws(() => setBuildDiagnosticContext('license-notice', { guard: 'notice-text', members: { ...members, secretPath: true } }), /fixed allowlist/u);
  setBuildDiagnosticContext('license-notice');
  assert.deepEqual(currentBuildDiagnosticContext(), { stage: 'license-notice', code: 'PACKAGE_LICENSE_INVALID' });
  assert.equal(formatBuildDiagnostic(),
    '::error title=CrystalDeveloper bounded build diagnostic::stage=license-notice;code=PACKAGE_LICENSE_INVALID');
});

test('license diagnostic rejects changing accessors without invoking getters or exposing raw text', () => {
  const members = { canonical: true, LICENSEtxt: false, lowercaseLICENSEtxt: false, LICENCE: false };
  let guardGetterCalls = 0;
  const changingGuard = { members };
  Object.defineProperty(changingGuard, 'guard', { enumerable: true, get() { guardGetterCalls++; return guardGetterCalls === 1 ? 'notice-text' : 'RAW_UNTRUSTED_GUARD'; } });
  assert.throws(() => setBuildDiagnosticContext('license-notice', changingGuard), /fixed allowlist/u);
  assert.equal(guardGetterCalls, 0);
  assert.equal(formatBuildDiagnostic(),
    '::error title=CrystalDeveloper bounded build diagnostic::stage=license-notice;code=PACKAGE_LICENSE_INVALID');

  let memberGetterCalls = 0;
  const changingMembers = { LICENSEtxt: false, lowercaseLICENSEtxt: false, LICENCE: false };
  Object.defineProperty(changingMembers, 'canonical', { enumerable: true, get() { memberGetterCalls++; return memberGetterCalls === 1 ? true : 'RAW_UNTRUSTED_MEMBER'; } });
  assert.throws(() => setBuildDiagnosticContext('license-notice', { guard: 'notice-text', members: changingMembers }), /fixed allowlist/u);
  assert.equal(memberGetterCalls, 0);
  assert.equal(formatBuildDiagnostic().includes('RAW_UNTRUSTED'), false);
});

test('fatal build error emits one safe annotation and suppresses arbitrary exception text', () => {
  const diagnosticUrl = new URL('../scripts/build-diagnostic.mjs', import.meta.url).href;
  const childSource = `import { installBuildDiagnosticHandler, setBuildDiagnosticContext } from ${JSON.stringify(diagnosticUrl)};\n`
    + `installBuildDiagnosticHandler(); setBuildDiagnosticContext('required-member');\n`
    + `throw new Error('SECRET_PACKAGE_MEMBER_AND_PATH');\n`;
  const childEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    ['PATH', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR'].includes(key.toUpperCase())));
  childEnv.GITHUB_ACTIONS = 'false';
  const child = spawnSync(process.execPath, ['--input-type=module', '--eval', childSource], {
    encoding: 'utf8', timeout: 5000, env: childEnv,
  });
  assert.equal(child.status, 1);
  assert.equal(child.stdout,
    '::error title=CrystalDeveloper bounded build diagnostic::stage=required-member;code=PACKAGE_REQUIRED_MEMBER_MISSING\n');
  assert.equal(child.stderr, '');
  assert.equal(child.stdout.includes('SECRET_PACKAGE_MEMBER_AND_PATH'), false);
});

test('package validation sets safe diagnostic context for manifest, integrity, archive, member and license guards', () => {
  assert.throws(() => validateSolverPackageSpecification({ ...rdkitSpecification, url: 'https://invalid.example/source.tgz' }));
  assert.deepEqual(currentBuildDiagnosticContext(), { stage: 'package-manifest', code: 'PACKAGE_MANIFEST_INVALID' });
  const [bytes, integrity] = archiveFixture([
    ['package/package.json', JSON.stringify({ name: '@rdkit/rdkit', version: '2026.9.3', license: 'BSD-3-Clause', dependencies: {} })],
    ['package/dist/RDKit_minimal.js', 'wrapper bytes'],
    ['package/dist/RDKit_minimal.wasm', 'wasm bytes'],
    ['package/dist/RDKit_minimal.d.ts', 'types bytes'],
    ['package/LICENSE', 'Copyright (c) fixture\nBSD 3-Clause License\nRedistribution and use permitted.\n'],
  ]);
  const altered = Buffer.from(bytes); altered[20] ^= 1;
  assert.throws(() => readPackageArchive(altered, integrity), /integrity mismatch/u);
  assert.deepEqual(currentBuildDiagnosticContext(), { stage: 'archive-integrity', code: 'PACKAGE_ARCHIVE_INTEGRITY_FAILED' });

  const invalidCompressed = Buffer.from('not a gzip archive');
  const invalidIntegrity = 'sha512-' + createHash('sha512').update(invalidCompressed).digest('base64');
  assert.throws(() => readPackageArchive(invalidCompressed, invalidIntegrity));
  assert.deepEqual(currentBuildDiagnosticContext(), { stage: 'archive-format', code: 'PACKAGE_ARCHIVE_FORMAT_INVALID' });

  const badMetadata = new Map([
    ['package/package.json', Buffer.from('{ malformed package metadata')],
    ['package/dist/RDKit_minimal.js', Buffer.from('wrapper bytes')],
    ['package/dist/RDKit_minimal.wasm', Buffer.from('wasm bytes')],
    ['package/dist/RDKit_minimal.d.ts', Buffer.from('types bytes')],
    ['package/LICENSE', Buffer.from('Copyright (c) fixture\nBSD 3-Clause License\nRedistribution and use permitted.\n')],
  ]);
  assert.throws(() => validateSolverPackageArchive(rdkitSpecification, badMetadata));
  assert.deepEqual(currentBuildDiagnosticContext(), { stage: 'package-metadata', code: 'PACKAGE_METADATA_INVALID' });

  const missingRequired = new Map([
    ['package/package.json', Buffer.from(JSON.stringify({ name: '@rdkit/rdkit', version: '2026.9.3', license: 'BSD-3-Clause', dependencies: {} }))],
    ['package/dist/RDKit_minimal.js', Buffer.from('wrapper bytes')],
    ['package/dist/RDKit_minimal.wasm', Buffer.from('wasm bytes')],
    ['package/LICENSE', Buffer.from('Copyright (c) fixture\nBSD 3-Clause License\nRedistribution and use permitted.\n')],
  ]);
  assert.throws(() => validateSolverPackageArchive(rdkitSpecification, missingRequired));
  assert.deepEqual(currentBuildDiagnosticContext(), { stage: 'required-member', code: 'PACKAGE_REQUIRED_MEMBER_MISSING' });

  const missingSelected = new Map([
    ['package/package.json', Buffer.from(JSON.stringify({ name: '@rdkit/rdkit', version: '2026.9.3', license: 'BSD-3-Clause', dependencies: {} }))],
    ['package/dist/RDKit_minimal.wasm', Buffer.from('wasm bytes')],
    ['package/dist/RDKit_minimal.d.ts', Buffer.from('types bytes')],
    ['package/LICENSE', Buffer.from('Copyright (c) fixture\nBSD 3-Clause License\nRedistribution and use permitted.\n')],
  ]);
  assert.throws(() => validateSolverPackageArchive(rdkitSpecification, missingSelected));
  assert.deepEqual(currentBuildDiagnosticContext(), { stage: 'selected-member', code: 'PACKAGE_SELECTED_MEMBER_MISSING' });

  const missingLicense = new Map([
    ['package/package.json', Buffer.from(JSON.stringify({ name: '@rdkit/rdkit', version: '2026.9.3', license: 'BSD-3-Clause', dependencies: {} }))],
    ['package/dist/RDKit_minimal.js', Buffer.from('wrapper bytes')],
    ['package/dist/RDKit_minimal.wasm', Buffer.from('wasm bytes')],
    ['package/dist/RDKit_minimal.d.ts', Buffer.from('types bytes')],
  ]);
  missingLicense.set('package/LICENSE.txt', Buffer.from('alternate spelling is diagnostic data only'));
  assert.throws(() => validateSolverPackageArchive(rdkitSpecification, missingLicense));
  assert.deepEqual(currentBuildDiagnosticContext(), {
    stage: 'license-notice', code: 'PACKAGE_LICENSE_INVALID', package: 'rdkit-2026.9.3',
    licenseGuard: 'selected-member-missing',
    licenseMembers: { canonical: false, LICENSEtxt: true, lowercaseLICENSEtxt: false, LICENCE: false },
  });

  const badLicense = new Map([
    ['package/package.json', Buffer.from(JSON.stringify({ name: '@rdkit/rdkit', version: '2026.9.3', license: 'BSD-3-Clause', dependencies: {} }))],
    ['package/dist/RDKit_minimal.js', Buffer.from('wrapper bytes')],
    ['package/dist/RDKit_minimal.wasm', Buffer.from('wasm bytes')],
    ['package/dist/RDKit_minimal.d.ts', Buffer.from('types bytes')],
    ['package/LICENSE', Buffer.from('license notice missing required text')],
  ]);
  assert.throws(() => validateSolverPackageArchive(rdkitSpecification, badLicense));
  assert.deepEqual(currentBuildDiagnosticContext(), {
    stage: 'license-notice', code: 'PACKAGE_LICENSE_INVALID', package: 'rdkit-2026.9.3',
    licenseGuard: 'notice-text',
    licenseMembers: { canonical: true, LICENSEtxt: false, lowercaseLICENSEtxt: false, LICENCE: false },
  });
});

test('selected RDKit license member diagnostics distinguish empty and oversized content without weakening the guard', () => {
  const required = [
    ['package/package.json', Buffer.from(JSON.stringify({ name: '@rdkit/rdkit', version: '2026.9.3', license: 'BSD-3-Clause', dependencies: {} }))],
    ['package/dist/RDKit_minimal.js', Buffer.from('wrapper bytes')],
    ['package/dist/RDKit_minimal.wasm', Buffer.from('wasm bytes')],
    ['package/dist/RDKit_minimal.d.ts', Buffer.from('types bytes')],
  ];
  for (const [license, guard] of [[Buffer.alloc(0), 'selected-member-empty'], [Buffer.alloc(16 * 1024 * 1024 + 1), 'selected-member-oversized']]) {
    const members = new Map([...required, ['package/LICENSE', license]]);
    assert.throws(() => validateSolverPackageArchive(rdkitSpecification, members));
    assert.equal(currentBuildDiagnosticContext().licenseGuard, guard);
    assert.equal(currentBuildDiagnosticContext().licenseMembers.canonical, true);
  }
});


test('R1 builder sets bounded diagnostic contexts before owned failure phases', () => {
  const builder = readFileSync(new URL('../scripts/build-dataviewer-site.mjs', import.meta.url), 'utf8');
  assert.match(builder, /installBuildDiagnosticHandler\(\);/u);
  assert.match(builder, /setBuildDiagnosticContext\('r1-workbench'\);\s*assert\.equal\(process\.env\.RELEASE_PROFILE/u);
  assert.match(builder, /setBuildDiagnosticContext\('r1-workbench'\);\s*execFileSync/u);
  assert.match(builder, /setBuildDiagnosticContext\('catalogue-fixture-gates'\);\s*const solverCataloguePath/u);
  const inventoryContext = builder.indexOf("setBuildDiagnosticContext('site-inventory');");
  const inventoryWalk = builder.indexOf('const files = walk(dist);', inventoryContext);
  assert.ok(inventoryContext >= 0 && inventoryWalk > inventoryContext);
  assert.match(builder.slice(inventoryContext, inventoryWalk), /projectPublicSolverCatalogue\(solverCatalogue, root\)/u);
});
