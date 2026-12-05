import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { findReferenceTotalEnergy, inspectAdoptedLock, parseXyz } from './occ-runtime-browser-check.mjs';

const descriptor = JSON.parse(readFileSync(new URL('../solver-pipeline/occ-runtime-lock-proposal.json', import.meta.url), 'utf8'));
const lockBytes = readFileSync(new URL('../solver-pipeline/occ-runtime/package-lock.json', import.meta.url));
const lock = JSON.parse(lockBytes.toString('utf8'));

test('adopted OCC lock matches exact direct pins and every entry has license and integrity provenance', () => {
  assert.equal(createHash('sha256').update(lockBytes).digest('hex'), descriptor.approvedLock.sha256);
  const summary = inspectAdoptedLock(lock, descriptor);
  assert.equal(summary.packageCount, 49);
  assert.equal(summary.registryPackages, 48);
  assert.equal(summary.bundledPackages, 1);
  assert.equal(summary.installScriptsIgnored, 1);
});

test('water reference energy is located by its raw packaged total_energy key', () => {
  assert.deepEqual(findReferenceTotalEnergy({ water: { total_energy: -5.070544344175 } }), { path: 'water.total_energy', value: -5.070544344175 });
  assert.throws(() => findReferenceTotalEnergy({ water: { total_energy: -4.9 } }), /differs/u);
});

test('optimized XYZ contains finite coordinates for every explicit atom', () => {
  const xyz = parseXyz('3\nwater\nO 0 0 0\nH 0.96 0 0\nH -0.24 0.93 0\n');
  assert.equal(xyz.count, 3);
  assert.deepEqual(xyz.atoms.map(atom => atom.element), ['O', 'H', 'H']);
  assert.throws(() => parseXyz('1\nwater\nH NaN 0 0'), /finite/u);
});

test('OCC runtime browser workflow uses the standing hosted authorization and pinned Chrome channel', () => {
  const workflow = readFileSync(new URL('../.github/workflows/occ-runtime-browser-pilot.yml', import.meta.url), 'utf8');
  assert.match(workflow, /workflow_dispatch:/u);
  assert.match(workflow, /vars\.HOSTED_EXECUTION_AUTHORIZED == 'true'/u);
  assert.match(workflow, /NPM_CONFIG_IGNORE_SCRIPTS: 'true'/u);
  assert.match(workflow, /npm ci --ignore-scripts/u);
  assert.match(workflow, /occ-runtime-browser-check\.mjs --browser/u);
  assert.match(workflow, /install --with-deps chrome/u);
  assert.match(workflow, /BROWSER_CHANNEL: chrome/u);
  assert.match(workflow, /occ-gfn2-browser\.json/u);
  assert.doesNotMatch(workflow, /OCC_GFN2_RUNTIME_REVIEWED/u);
  assert.doesNotMatch(workflow, /contents:\s*write|self-hosted|workflow_run:/u);
});

test('vendored OCC binary provenance remains distinct from the later npm OCC source head', () => {
  const provenance = descriptor.enginePayload.binaryBuildProvenance;
  assert.equal(provenance.occSourceCommit, 'b3779c33db14dbef7a1d501e3080a8bc6c23d684');
  assert.match(provenance.vendorReadme, /6feba887d5658d1859adbd417dd8347a6ffb3bbc/u);
  assert.match(provenance.officialBuildRun, /39693136435/u);
  assert.match(provenance.warning, /do not attribute/u);
});

test('OCC pilot CSP allows only local scripts plus WebAssembly compilation', () => {
  const html = readFileSync(new URL('../solver-pipeline/occ-runtime/index.html', import.meta.url), 'utf8');
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/u)?.[1];
  assert.ok(csp);
  assert.match(csp, /script-src 'self' 'wasm-unsafe-eval'/u);
  assert.match(csp, /worker-src 'self' blob:/u);
  assert.match(csp, /connect-src 'self'/u);
  assert.equal(csp.includes("'unsafe-eval'"), false);
  assert.equal(csp.includes("'unsafe-inline'"), false);
});
