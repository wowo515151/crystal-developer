import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { stageSolverPackages } from '../../scripts/stage-solver-packages.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const boundary = { method: 'Molecule.fromMolfileWithAtomMap',
  mapDirection: 'source-zero-based-to-molecule-zero-based', coordinateTolerance: 0.0001,
  limits: 'Synthetic explicit-H water and methanol only; parity checks on these fixtures only. No SMILES serialization or roundtrip, production bridge, conformer generation, or quantum qualification.' };
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const profile = json('solver-pipeline/ocl-identity-reference/profile.json');
const required = ['scripts/stage-solver-packages.mjs', 'scripts/acquisition.mjs',
  'scripts/bootstrap-policy.mjs', 'scripts/build-diagnostic.mjs', 'solver-pipeline/packages.json',
  'solver-pipeline/ocl-identity-reference/fixtures.json'];
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.RUNNER_OS, 'Linux');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.equal(process.env.GITHUB_WORKFLOW_REF, 'wowo515151/crystal-developer/.github/workflows/hosted-ocl-identity.yml@refs/heads/main');
assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
assert.equal(process.version, 'v24.22.3');
assert.match(process.env.EXPECTED_SHA || '', /^[0-9a-f]{40}$/u);
assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
assert.match(process.env.PROBE_ID || '', /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u);
assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), process.env.EXPECTED_SHA);
assert.equal(profile.version, 1);
assert.deepEqual(profile.files.map(file => file.path), required);
for (const file of profile.files) {
  assert.equal(hash(readFileSync(file.path)), file.sha256, file.path);
  assert.equal(execFileSync('git', ['rev-parse', `HEAD:${file.path}`], { encoding: 'utf8' }).trim(), file.gitBlob);
}
const spec = json('solver-pipeline/packages.json').packages.find(item => item.name === 'openchemlib');
assert.equal(spec.version, '9.26.0');
assert.equal(spec.license, 'BSD-3-Clause');
assert.equal(spec.url, 'https://registry.npmjs.org/openchemlib/-/openchemlib-9.26.0.tgz');
assert.equal(spec.integrity, 'sha512-pbB641c9ykhZC8eRjqQzaaYhMOWiyp2RTsZo/fvgw7fie6fvMkgzsSvK+6/ERSOTZzyZ4X8ukhJG/MxI7aGFMA==');
assert.deepEqual(spec.members, { 'package/dist/openchemlib.js': 'openchemlib.js',
  'package/dist/resources.json': 'resources.json', 'package/LICENSE': 'openchemlib-LICENSE.txt' });
const fixtures = json('solver-pipeline/ocl-identity-reference/fixtures.json');
assert.deepEqual(fixtures.cases.map(item => item.id), ['water', 'methanol']);
assert.equal(fixtures.mapDirection, 'source-zero-based-to-molecule-zero-based');
assert.equal(fixtures.coordinateTolerance, 0.0001);
let phase = 'stage';
try {
  const root = mkdtempSync(path.join(process.env.RUNNER_TEMP, 'ocl-identity-'));
  writeFileSync(path.join(root, 'package.json'), '{"type":"module"}\n');
  writeFileSync(path.join(root, 'ocl-manifest.json'), JSON.stringify({ schema: 1, packages: [spec] }));
  process.chdir(root);
  const staged = await stageSolverPackages(root, 'ocl-manifest.json');
  assert.equal(staged.packages.length, 1);
  const asset = staged.packages[0];
  assert.equal(asset.integrity, spec.integrity);
  for (const file of asset.files) {
    const bytes = readFileSync(path.join(root, file.publishedPath));
    assert.equal(bytes.length, file.bytes);
    assert.equal(hash(bytes), file.sha256);
  }
  phase = 'identity';
  const resource = pathToFileURL(path.join(root, 'assets/solvers/resources.json')).href;
  globalThis.fetch = async url => {
    assert.equal(String(url), resource);
    return new Response(readFileSync(path.join(root, 'assets/solvers/resources.json')));
  };
  const { Molecule } = await import(pathToFileURL(path.join(root, 'assets/solvers/openchemlib.js')).href);
  const requiredApi = ['fromMolfileWithAtomMap'];
  if (!Molecule || requiredApi.some(name => typeof Molecule[name] !== 'function')) {
    console.log('HOSTED_IDENTITY_RESULT=' + JSON.stringify({ ...boundary, state: 'unavailable', reason: 'missing-static-api', sourceCommit: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID, probeId: process.env.PROBE_ID, asset }));
  } else {
    const results = [];
    for (const fixture of fixtures.cases) {
      const lines = [fixture.id, '  CrystalDeveloper  3D', '',
        `${String(fixture.atoms.length).padStart(3)}${String(fixture.bonds.length).padStart(3)}  0  0  0  0            999 V2000`];
      for (const atom of fixture.atoms) {
        lines.push(atom.xyz.map(n => n.toFixed(4).padStart(10)).join('') + ' ' + atom.element.padEnd(3) + ' 0  0  0  0  0  0  0  0  0  0  0  0');
      }
      for (const [a, b] of fixture.bonds) lines.push(`${String(a + 1).padStart(3)}${String(b + 1).padStart(3)}  1  0  0  0  0`);
      lines.push('M  END');
      const molfile = lines.join('\n') + '\n';
      const parsed = Molecule.fromMolfileWithAtomMap(molfile);
      const mol = parsed?.molecule;
      const map = parsed?.map && Array.from(parsed.map);
      const checks = { bijection: false, elements: false, coordinates: false, bonds: false, neutral: false, nonStereo: false };
      const n = fixture.atoms.length;
      checks.bijection = !!mol && mol.getAllAtoms() === n && map?.length === n && new Set(map).size === n && map.every(i => Number.isInteger(i) && i >= 0 && i < n);
      if (checks.bijection) {
        checks.elements = fixture.atoms.every((atom, i) => mol.getAtomicNo(map[i]) === ({ H: 1, C: 6, O: 8 })[atom.element]);
        checks.coordinates = fixture.atoms.every((atom, i) => [mol.getAtomX(map[i]), mol.getAtomY(map[i]), mol.getAtomZ(map[i])].every((v, k) => Number.isFinite(v) && Math.abs(v - atom.xyz[k]) <= fixtures.coordinateTolerance));
        checks.neutral = map.every(i => mol.getAtomCharge(i) === 0 && mol.getAtomMass(i) === 0 && mol.getAtomRadical(i) === 0);
        checks.nonStereo = map.every(i => mol.getAtomParity(i) === 0)
          && Array.from({ length: mol.getAllBonds() }, (_, b) => b).every(b => mol.getBondParity(b) === 0);
        const actual = [];
        for (let b = 0; b < mol.getAllBonds(); b++) actual.push([mol.getBondAtom(0, b), mol.getBondAtom(1, b), mol.getBondOrder(b)]);
        checks.bonds = actual.length === fixture.bonds.length && fixture.bonds.every(([a, b]) => actual.some(([x, y, order]) => order === 1 && ((x === map[a] && y === map[b]) || (x === map[b] && y === map[a]))));
      }
      results.push({ id: fixture.id, molfileSHA256: hash(molfile), map: map ?? null, checks });
    }
    const pass = results.every(r => Object.values(r.checks).every(Boolean));
    console.log('HOSTED_IDENTITY_RESULT=' + JSON.stringify({ ...boundary, state: pass ? 'passed' : 'unavailable', reason: pass ? null : 'mapping-or-identity-check-failed', sourceCommit: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID, probeId: process.env.PROBE_ID, node: process.version, asset, results }));
  }
} catch (error) {
  console.log('HOSTED_IDENTITY_RESULT=' + JSON.stringify({ ...boundary, state: 'unavailable', phase, reason: String(error?.message || 'unknown').slice(0, 160), sourceCommit: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID, probeId: process.env.PROBE_ID }));
  process.exitCode = 1;
}
