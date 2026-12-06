import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lennardJonesPairEnergy, expectedFloat32PairDistance, validateLammpsLJInput } from '../dataviewer/solvers/adapters/lammps-lj-contract.mjs';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';

const sample = Object.freeze({ initialDistance: 1.5, epsilon: 1, sigma: 1, cutoff: 2.5, maxIterations: 1000 });

test('LJ input is a bounded exact request and rejects arbitrary script fields', () => {
  assert.deepEqual(validateLammpsLJInput(sample), sample);
  assert.throws(() => validateLammpsLJInput({ ...sample, script: 'shell rm -rf' }), /exactly/u);
  assert.throws(() => validateLammpsLJInput({ ...sample, cutoff: sample.initialDistance }), /cutoff/u);
  assert.throws(() => validateLammpsLJInput({ ...sample, maxIterations: 99 }), /maxIterations/u);
});

test('pair energy and minimization references match the analytic 12/6 Lennard-Jones case', () => {
  assert.ok(Math.abs(lennardJonesPairEnergy(1.5, 1, 1) - (-0.320336594278575)) < 1e-14);
  assert.equal(lennardJonesPairEnergy(2 ** (1 / 6), 1, 1), -1);
  assert.equal(lennardJonesPairEnergy(2 ** (1 / 6) * 1.25, 1.25, 1.25), -1.25);
});

test('reference distance accounts for the actual binary32 position transport', () => {
  assert.equal(expectedFloat32PairDistance(1.5), 1.5);
  assert.equal(expectedFloat32PairDistance(1.4), Math.fround(5.4) - Math.fround(4));
});

test('candidate result shape passes the shared metrics/network export contract', () => {
  const result = validateSolverResult({
    summary: 'Two-site reduced LJ reference; schematic display only.',
    metrics: [
      { label: 'Initial LJ pair energy', value: -0.32, units: 'reduced LJ energy units' },
      { label: 'Analytic initial energy reference', value: -0.32, units: 'reduced LJ energy units' },
      { label: 'Minimized pair separation', value: 2 ** (1 / 6), units: 'σ (reduced LJ length)' },
    ],
    network: {
      label: 'Two generic LJ sites · schematic only', nodeCoordinatesAngstrom: [[-0.56, 0, 0], [0.56, 0, 0]],
      nodeLabels: ['site-1', 'site-2'], edges: [[0, 1]], nodeValues: null,
      edgeMeaning: 'Evaluated nonbonded LJ pair; schematic connector, not a chemical bond.',
    },
    provenance: { displayGeometry: 'Scaled for display only; not physical coordinates.', energyReporting: 'Raw reduced LJ energy; not normalized by epsilon.' },
  });
  assert.equal(result.schema, 1);
  assert.equal(result.structure, null);
  assert.equal(result.network.edges.length, 1);
  assert.equal(result.metrics[0].units, 'reduced LJ energy units');
});

test('public worker keeps the exact pinned serial runtime path and schematic-only geometry disclosure', () => {
  const worker = readFileSync(new URL('../dataviewer/solvers/adapters/lammps-lj-worker.mjs', import.meta.url), 'utf8');
  const adapter = readFileSync(new URL('../dataviewer/solvers/adapters/lammps-lj-adapter.mjs', import.meta.url), 'utf8');
  const publisher = readFileSync(new URL('./publish-lammps-runtime.mjs', import.meta.url), 'utf8');
  const packetBuilder = readFileSync(new URL('./stage-lammps-source-packet.mjs', import.meta.url), 'utf8');
  assert.match(worker, /lammps-js-1\.6\.2-c6e5499\/engine\/worker\.js/u);
  assert.match(worker, /variant: 'serial'/u);
  assert.match(worker, /instanceof Float32Array/u);
  assert.match(worker, /nodeCoordinatesAngstrom: displayCoordinates/u);
  assert.match(worker, /Centered Float32 positions scaled at 1 display-only Å per reduced σ/u);
  assert.match(adapter, /RUN_LIMIT_MS = 30_000/u);
  assert.match(publisher, /assertDataViewerPublisherIdentity\(\)/u);
  assert.match(publisher, /context: 'pages'/u);
  assert.match(publisher, /lammps-corresponding-source\.tar\.gz/u);
  assert.match(publisher, /GPL-2\.0-LICENSE\.txt/u);
  assert.match(packetBuilder, /context === 'inspection' \|\| context === 'pages'/u);
  assert.match(packetBuilder, /allowAnonymous \|\| typeof token === 'string'/u);
  assert.match(packetBuilder, /FIRST_PARTY/u);
});
