import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// The existing Molstar source pin proves byte identity, but explicitly
// declines to establish license applicability. No public-profile acquisition
// may proceed until a separately reviewed exact-module rights record exists.
export function checkPublicSiteRightsPreflight(root = process.cwd()) {
  const bytes = Buffer.from(readFileSync(path.join(root, 'scripts/molstar-tmalign-module-pins.json'), 'utf8').replaceAll('\r\n', '\n'));
  const hash = createHash('sha256').update(bytes).digest('hex');
  assert.equal(bytes.length, 3131);
  assert.equal(hash, '10fcf34a06dcd77d2a8c7dbc24924b5d88310d21c83682c1aee13e5d9d3068ed');
  const pins = JSON.parse(bytes);
  assert.equal(pins.package.name, 'molstar');
  assert.equal(pins.package.version, '5.13.0');
  assert.equal(pins.licenseApplicabilityClosed, false,
    'Reassess the public omission when the exact Molstar rights record changes');
  return Object.freeze({ id: 'molstar-tmalign', engine: 'molstar',
    directory: 'assets/solvers/molstar-5.13.0',
    reason: 'Unavailable in this public profile because exact Molstar 5.13.0 module license applicability remains unreviewed. No replacement alignment is provided.' });
}

export function publicWithheldRuntimes(root = process.cwd()) {
  const molstar = checkPublicSiteRightsPreflight(root);
  const bytes = readFileSync(path.join(root, 'solver-pipeline/webgpu-q-runtime/source-pin.json'));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), 'a986d16e545540890c57456ac7e1ec9ee2f8ca4abf2b4f25f7db13947a128e3f');
  const pin = JSON.parse(bytes);
  assert.equal(pin.commit, 'aad6fc7525488242b0665a7e0c5df019a1810b02');
  assert.ok(pin.files.some(file => file.path === 'src/chemistry/df.ts' && /review pinned provenance/u.test(file.license)));
  assert.ok(pin.files.some(file => file.path === 'src/manybody/dense-eig.ts' && /review pinned file notice/u.test(file.license)));
  return [molstar, Object.freeze({ id: 'webgpu-q-cpu-h2', engine: 'webgpuQ',
    directory: 'assets/solvers/webgpu-q-v0.12.0',
    reason: 'Unavailable in this public profile because exact webgpu-q bundled source provenance and license applicability remain unreviewed. No replacement is provided.' })];
}
