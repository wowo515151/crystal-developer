import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const registry = read('../../../dataviewer/solvers/registry.mjs');
const adapter = read('../occ-gfn2-adapter.mjs');
const catalogue = JSON.parse(read('../../../dataviewer/solvers/catalogue.json'));
const builder = read('./build-occ-browser-asset.mjs');
const preinstall = read('./occ-runtime-preinstall.mjs');
const policy = read('./occ-runtime-policy.mjs');
const workflow = read('../../../.github/workflows/dataviewer-pages.yml');
const notice = read('../DISTRIBUTION-NOTICE.md');

test('OCC is the second explicitly bounded local adapter and catalogue ID matches registry ID', () => {
  const implemented = catalogue.candidates.filter(item => item.implementationStatus === 'implemented');
  assert.deepEqual(implemented.map(item => item.id), ['openchemlib-mmff94']);
  assert.doesNotMatch(registry, /occ-gfn2-xtb/u);
  assert.equal(catalogue.candidates.find(item => item.id === 'occ-gfn2-xtb').implementationStatus, 'skipped');
  assert.match(adapter, /MAX_RUNTIME_MS = 120_000/u);
  assert.match(adapter, /signal/u);
});

test('public OCC input boundary rejects unreviewed charge, spin, units, fields and oversized geometry', () => {
  const implementation = read('../occ-gfn2-adapter.mjs');
  assert.match(implementation, /MAX_ATOMS = 30/u);
  assert.match(implementation, /charge !== 0/u);
  assert.match(implementation, /uhf !== 0/u);
  assert.match(implementation, /coordinateUnits !== 'angstrom'/u);
  assert.match(implementation, /Unsupported GFN2 input field/u);
  assert.match(implementation, /ALLOWED_ELEMENTS/u);
});

test('release bundler verifies exact pins and copies full production license texts without staging source packages', () => {
  assert.match(builder, /assertNoRootExtensions\(ROOT\)/u);
  assert.match(builder, /assertNoRootExtensions\(ISOLATED\)/u);
  assert.match(builder, /DESCRIPTOR\.approvedLock\.sha256/u);
  assert.match(builder, /DESCRIPTOR\.approvedLock\.manifestSha256/u);
  assert.match(builder, /DESCRIPTOR\.enginePayload\.wasmSha256/u);
  assert.match(builder, /DESCRIPTOR\.enginePayload\.dataSha256/u);
  assert.match(builder, /packageDir, candidate\.name/u);
  assert.match(builder, /SOURCE-NOTICE\.md/u);
  assert.doesNotMatch(builder, /copyFileSync\([^\n]*(?:\.mjs|\.js|\.ts)/u);
  assert.match(preinstall, /assertOccRuntimePolicy/u);
  assert.match(policy, /assertNoRootExtensions\(ROOT\)/u);
  assert.match(policy, /assertNoRootExtensions\(ISOLATED\)/u);
  assert.match(policy, /unchangedRootPins\.lockSha256/u);
  assert.match(policy, /approvedLock\.sha256/u);
  assert.match(policy, /execFileSync\('npm', \['--version'\]/u);
});

test('public release omits OCC while retaining the reversible GPL/source packet proposal', () => {
  assert.doesNotMatch(workflow, /working-directory: solver-pipeline\/occ-runtime/u);
  assert.doesNotMatch(read('../../../scripts/build-dataviewer-site.mjs'), /build-occ-browser-asset/u);
  assert.match(builder, /DESCRIPTOR\.engine\.licenseSha256/u);
  assert.match(builder, /nativeLicenseRecords/u);
  assert.match(notice, /https:\/\/github\.com\/peterspackman\/occ\/actions\/runs\/39693136435/u);
  assert.match(notice, /b3779c33db14dbef7a1d501e3080a8bc6c23d684/u);
  assert.match(notice, /6feba887d5658d1859adbd417dd8347a6ffb3bbc/u);
  assert.match(notice, /no independent byte-identical rebuild is claimed/u);
  assert.match(notice, /full installed license texts/u);
});
