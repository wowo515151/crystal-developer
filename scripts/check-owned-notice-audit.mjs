// Hosted build inventory only. No solver or field calculation is executed.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { verifyOwnedWorkbenchBuild } from './verify-owned-workbench-build.mjs';
import { stageSolverPackages } from './stage-solver-packages.mjs';

assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.RUNNER_OS, 'Linux');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.equal(process.env.GITHUB_WORKFLOW_REF, 'wowo515151/crystal-developer/.github/workflows/owned-notice-audit.yml@refs/heads/main');
assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
assert.match(process.env.EXPECTED_SHA || '', /^[a-f0-9]{40}$/);
assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
assert.equal(process.version, 'v24.22.3');
const sha = b => createHash('sha256').update(b).digest('hex');
const spec = JSON.parse(readFileSync('solver-pipeline/packages.json', 'utf8')).packages.find(p => p.name === 'openchemlib');
assert.equal(spec.version, '9.26.0'); assert.equal(spec.license, 'BSD-3-Clause');
assert.equal(spec.url, 'https://registry.npmjs.org/openchemlib/-/openchemlib-9.26.0.tgz');
assert.equal(spec.integrity, 'sha512-pbB641c9ykhZC8eRjqQzaaYhMOWiyp2RTsZo/fvgw7fie6fvMkgzsSvK+6/ERSOTZzyZ4X8ukhJG/MxI7aGFMA==');
assert.deepEqual(spec.members, { 'package/dist/openchemlib.js': 'openchemlib.js',
  'package/dist/resources.json': 'resources.json', 'package/LICENSE': 'openchemlib-LICENSE.txt' });
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'notice-audit-'));
try {
  const stagingManifest = join(temp, 'selected-packages.json');
  writeFileSync(stagingManifest, JSON.stringify({ schema: 1, packages: [spec] }));
  const receipt = await stageSolverPackages(process.cwd(), stagingManifest);
  const pkg = receipt.packages.find(p => p.name === spec.name);
  assert.equal(pkg.integrity, spec.integrity);
  const built = buildOwnedWorkbench(join(temp, 'build'));
  const verified = verifyOwnedWorkbenchBuild(built.output, built.manifestSHA256);
  const files = new Map(verified.manifest.files.map(f => [f.path, f]));
  const read = path => { assert.ok(files.has(path)); return readFileSync(join(built.output, path)); };
  const runtime = pkg.files.map(({ publishedPath, bytes, sha256 }) => {
    const actual = files.get(publishedPath);
    assert.ok(actual && actual.bytes === bytes && actual.sha256 === sha256);
    return { path: publishedPath, bytes, sha256 };
  });
  const license = read('assets/solvers/openchemlib-LICENSE.txt').toString('utf8');
  assert.match(license, /copyright/i); assert.match(license, /Redistribution and use in source and binary forms/i);
  const notice = read('THIRD_PARTY_NOTICES').toString('utf8');
  for (const required of ['OpenChemLib JS 9.26.0','BSD-3-Clause','openchemlib-LICENSE.txt',
    '10.24435/materialscloud:1p-1m','Gramatte','Politano','Cancellieri','Utke','Jeurgens','Turlo',
    'CC BY 4.0','NiO field is held','Item-specific rights and privacy']) assert.ok(notice.includes(required), required);
  assert.match(read('LICENSE').toString('utf8'), /MIT License[\s\S]*Copyright \(c\) 2026 Warren/);
  const library = JSON.parse(read('orbital-source-assets/library.json'));
  const al = library.datasets.find(d => d.id === 'materials-cloud-al-neutral');
  const nio = library.datasets.find(d => d.id === 'materialscloud-nio-down-projectors');
  assert.equal(al.source.doi, '10.24435/materialscloud:1p-1m'); assert.equal(al.source.license, 'CC BY 4.0');
  assert.ok(nio && !files.has('orbital-source-assets/' + nio.fields[0].file));
  const field = files.get('orbital-source-assets/' + al.fields[0].file);
  assert.ok(field && field.sha256 === al.fields[0].sha256 && field.bytes === al.fields[0].bytes);
  console.log('OWNED_NOTICE_AUDIT=' + JSON.stringify({ sourceCommit: process.env.EXPECTED_SHA,
    buildSHA256: built.manifestSHA256, files: verified.files, bytes: verified.bytes,
    servingLimits: { files: 512, bytes: 64 * 1024 * 1024 }, runtime, packageIntegrity: pkg.integrity,
    noticeSHA256: sha(read('THIRD_PARTY_NOTICES')), projectLicenseSHA256: sha(read('LICENSE')),
    field: { path: field.path, bytes: field.bytes, sha256: field.sha256, doi: al.source.doi, license: al.source.license },
    heldNiOFieldIncluded: false, niOMetadataPresent: true, pubchemRights: 'item-specific-unresolved',
    provenance: 'Pinned hosted archive and staging receipt; optional assets checked against receipt and fixed module/resource hashes. Receipt itself requires trusted provisioning.',
    scope: 'One emitted internal build. No solver calculation, public deployment, Pages measurement or blanket redistribution approval.' }));
} finally {
  assert.equal(dirname(resolve(temp)), resolve(process.env.RUNNER_TEMP));
  rmSync(temp, { recursive: true, force: true });
}
