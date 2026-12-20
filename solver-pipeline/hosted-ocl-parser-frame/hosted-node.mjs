import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { stageSolverPackages } from '../../scripts/stage-solver-packages.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const here = 'solver-pipeline/hosted-ocl-parser-frame';
const boundary = {
  method: 'Molecule.fromMolfileWithAtomMap',
  mapDirection: 'source-zero-based-to-molecule-zero-based',
  parserFrame: '(x,-y,-z)', coordinateTolerance: 0.0001,
  limits: 'Two synthetic explicit-H V2000 fixtures only. No raw-frame preservation, production identity, stereo roundtrip, conformer or quantum qualification.'
};
const required = ['scripts/stage-solver-packages.mjs', 'scripts/acquisition.mjs',
  'scripts/bootstrap-policy.mjs', 'scripts/build-diagnostic.mjs', 'solver-pipeline/packages.json',
  'solver-pipeline/ocl-identity-reference/fixtures.json', `${here}/hosted-node.mjs`];
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.RUNNER_OS, 'Linux');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.equal(process.env.GITHUB_WORKFLOW_REF, 'wowo515151/crystal-developer/.github/workflows/hosted-ocl-parser-frame.yml@refs/heads/main');
assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
assert.equal(process.version, 'v24.22.3');
assert.match(process.env.EXPECTED_SHA || '', /^[0-9a-f]{40}$/u);
assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
assert.match(process.env.PROBE_ID || '', /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u);
const gitBlob = file => execFileSync('git', ['rev-parse', `HEAD:${file}`], { encoding: 'utf8' }).trim();
assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), process.env.EXPECTED_SHA);
const profile = json(`${here}/profile.json`);
assert.equal(profile.version, 1);
assert.deepEqual(profile.files.map(file => file.path), required);
for (const file of profile.files) {
  assert.equal(hash(readFileSync(file.path)), file.sha256, file.path);
  assert.equal(gitBlob(file.path), file.gitBlob, file.path);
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
assert.deepEqual(fixtures.cases.map(item => item.atoms.length), [3, 6]);
assert.equal(fixtures.mapDirection, boundary.mapDirection);
assert.equal(fixtures.coordinateTolerance, boundary.coordinateTolerance);

let phase = 'stage';
async function diagnose() {
  const cwd = process.cwd();
  const root = mkdtempSync(path.join(process.env.RUNNER_TEMP, 'ocl-parser-frame-'));
  try {
    writeFileSync(path.join(root, 'package.json'), '{"type":"module"}\n');
    writeFileSync(path.join(root, 'ocl-manifest.json'), JSON.stringify({ schema: 1, packages: [spec] }));
    process.chdir(root);
    const staged = await stageSolverPackages(root, 'ocl-manifest.json');
    assert.equal(staged.packages.length, 1);
    const asset = staged.packages[0];
    assert.equal(asset.integrity, spec.integrity);
    assert.equal(asset.archiveSHA256, 'e0f1a844efa178e4000ecf22c88006fff55cc19e1ef374ccf8180fbf5bb946f2');
    const expectedHashes = {
      'package/dist/openchemlib.js': '2d7fb693bc4ee83dbc8d3a2fd3cd7edcc0195ac2af3b5daac948b4f99cede4b3',
      'package/dist/resources.json': 'd2741130d5a5546aeebebc43eb3dac937881b04755fefe5925e4b228a56bee14',
      'package/LICENSE': '38dc3aed3def8cc4dd15ac879daa4af9b0d71af86fef82611ca1752497c6f464'
    };
    assert.equal(asset.files.length, 3);
    for (const file of asset.files) {
      const bytes = readFileSync(path.join(root, file.publishedPath));
      assert.equal(bytes.length, file.bytes);
      assert.equal(hash(bytes), file.sha256);
      assert.equal(file.sha256, expectedHashes[file.member]);
    }
    phase = 'identity';
    const resource = pathToFileURL(path.join(root, 'assets/solvers/resources.json')).href;
    globalThis.fetch = async url => {
      assert.equal(String(url), resource);
      return new Response(readFileSync(path.join(root, 'assets/solvers/resources.json')));
    };
    const { Molecule } = await import(pathToFileURL(path.join(root, 'assets/solvers/openchemlib.js')).href);
    assert.equal(typeof Molecule?.fromMolfileWithAtomMap, 'function');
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
      const molfileSHA256 = hash(molfile);
      assert.equal(molfileSHA256, {
        water: 'cce274f4f39bdb418281d6720a4c087f6c9ab0118bbc6b69babe612f52508f2a',
        methanol: 'bce8e73569d545544b5f99c4b4cfcbba61beef3a275566987c72854a0f030196'
      }[fixture.id]);
      const parsed = Molecule.fromMolfileWithAtomMap(molfile);
      const mol = parsed?.molecule;
      const map = parsed?.map && Array.from(parsed.map);
      const n = fixture.atoms.length;
      const checks = { bijection: !!mol && mol.getAllAtoms() === n && map?.length === n && new Set(map).size === n && map.every(i => Number.isInteger(i) && i >= 0 && i < n),
        elements: false, bonds: false, neutral: false, nonStereo: false, rawCoordinates: false, parserCoordinates: false };
      const coordinates = [];
      if (checks.bijection) {
        checks.elements = fixture.atoms.every((atom, i) => mol.getAtomicNo(map[i]) === ({ H: 1, C: 6, O: 8 })[atom.element]);
        checks.neutral = map.every(i => mol.getAtomCharge(i) === 0 && mol.getAtomMass(i) === 0 && mol.getAtomRadical(i) === 0);
        checks.nonStereo = map.every(i => mol.getAtomParity(i) === 0)
          && Array.from({ length: mol.getAllBonds() }, (_, b) => b).every(b => mol.getBondParity(b) === 0);
        const bonds = [];
        for (let b = 0; b < mol.getAllBonds(); b++) bonds.push([mol.getBondAtom(0, b), mol.getBondAtom(1, b), mol.getBondOrder(b)]);
        checks.bonds = bonds.length === fixture.bonds.length && fixture.bonds.every(([a, b]) => bonds.some(([x, y, order]) => order === 1 && ((x === map[a] && y === map[b]) || (x === map[b] && y === map[a]))));
        for (let i = 0; i < n; i++) {
          const [x, y, z] = fixture.atoms[i].xyz;
          const j = map[i];
          coordinates.push({ sourceIndex: i, mappedIndex: j, sourceXYZ: [x, y, z],
            actualXYZ: [mol.getAtomX(j), mol.getAtomY(j), mol.getAtomZ(j)], expectedParserXYZ: [x, -y, -z] });
        }
        const matches = (actual, expected) => actual.every((v, k) => Number.isFinite(v) && Math.abs(v - expected[k]) <= fixtures.coordinateTolerance);
        checks.rawCoordinates = coordinates.every(row => matches(row.actualXYZ, row.sourceXYZ));
        checks.parserCoordinates = coordinates.every(row => matches(row.actualXYZ, row.expectedParserXYZ));
      }
      results.push({ id: fixture.id, molfileSHA256, map: map ?? null, checks, coordinates });
    }
    return { asset, results };
  } finally {
    process.chdir(cwd);
    rmSync(root, { recursive: true, force: false });
  }
}
try {
  const { asset, results } = await diagnose();
  const pass = results.every(({ checks }) => checks.bijection && checks.elements && checks.bonds && checks.neutral && checks.nonStereo && checks.parserCoordinates);
  console.log('HOSTED_PARSER_FRAME_RESULT=' + JSON.stringify({ ...boundary, state: pass ? 'passed' : 'unavailable',
    reason: pass ? null : 'graph-or-parser-frame-check-failed', sourceCommit: process.env.GITHUB_SHA,
    runId: process.env.GITHUB_RUN_ID, probeId: process.env.PROBE_ID, node: process.version, cleanup: 'owned-temp-removed', asset, results }));
} catch (error) {
  console.log('HOSTED_PARSER_FRAME_RESULT=' + JSON.stringify({ ...boundary, state: 'unavailable', phase,
    reason: String(error?.message || 'unknown').slice(0, 160), sourceCommit: process.env.GITHUB_SHA,
    runId: process.env.GITHUB_RUN_ID, probeId: process.env.PROBE_ID }));
  process.exitCode = 1;
}
