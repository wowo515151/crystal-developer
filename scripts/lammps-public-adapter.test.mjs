import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lennardJonesPairEnergy, expectedFloat32PairDistance, validateLammpsLJInput } from '../dataviewer/solvers/adapters/lammps-lj-contract.mjs';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { summarizeLammpsSourcePacketFailure } from './publish-lammps-runtime.mjs';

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

test('source-packet failure evidence keeps bounded phase, endpoint and identity metadata without raw errors', () => {
  const report = {
    state: 'failed', context: 'pages', sourceRepository: 'wowo515151/crystal-developer',
    sourceCommit: 'a'.repeat(40), runId: '123456', runAttempt: '1',
    package: { name: 'lammps.js', version: '1.6.2', integrity: 'sha512-8VkygwFxcR73Qu0V2C+B32k6H4UwTwrT8ql+nRyy38QqsW6eKFF16V762cN6YvIUcppb9oRCDTLwynSB6B8WxA==' },
    upstream: {
      wrapper: { name: 'lammps.js', repository: 'https://github.com/andeplane/lammps.js.git', commit: 'c6e5499716c87ba688d60e9b90edbc49d5fb748c', tree: '6b23ba047a56ee352efd41529e50c43b3fdf33dd' },
      native: { name: 'LAMMPS', repository: 'https://github.com/lammps/lammps.git', commit: '098ffdefa525cabc82272925de02e9884f58c657', tree: 'fb46e34ff904f48a3a68191e27f00a091c376d15' },
    },
    bounds: { maxFileBytes: 1024, maxSourceBytes: 4096, maxFiles: 20, maxArchiveBytes: 8192, maxReportBytes: 16384 },
    failurePhase: 'pinned-source-fetch', failureCode: 'SOURCE_IDENTITY_OR_BOUND_CHECK_FAILED',
    failureObservation: {
      phase: 'pinned-source-fetch', failedStep: 'LAMMPS:tree-metadata-api', category: 'SOURCE_IDENTITY_OR_BOUND_CHECK_FAILED',
      errorClass: 'assertion', publicUrlClass: 'github-rest-pinned-git-tree-metadata',
      pinnedSource: { name: 'LAMMPS', repository: 'https://github.com/lammps/lammps.git', commit: '098ffdefa525cabc82272925de02e9884f58c657', tree: 'fb46e34ff904f48a3a68191e27f00a091c376d15' },
      publicEndpoint: 'https://api.github.com/repos/lammps/lammps/git/trees/fb46e34ff904f48a3a68191e27f00a091c376d15?recursive=1',
      expectedHttpStatus: 200, observedHttpStatus: 403, rawErrorMessage: 'Bearer secret must not escape',
    },
    stepTimings: [{ name: 'LAMMPS:tree-metadata-api', state: 'failed', elapsedMs: 17 }],
    rawError: 'Bearer secret must not escape', environment: { GITHUB_TOKEN: 'secret' },
  };
  const evidence = JSON.parse(summarizeLammpsSourcePacketFailure(report).toString('utf8'));
  assert.equal(evidence.observation.publicUrlClass, 'github-rest-pinned-git-tree-metadata');
  assert.equal(evidence.observation.expectedHttpStatus, 200);
  assert.equal(evidence.observation.observedHttpStatus, 403);
  assert.equal(evidence.observation.treeIdentity, undefined);
  assert.equal(evidence.observation.pinnedSource.tree, 'fb46e34ff904f48a3a68191e27f00a091c376d15');
  assert.equal(evidence.failedSteps[0].name, 'LAMMPS:tree-metadata-api');
  assert.equal(JSON.stringify(evidence).includes('secret'), false);
  assert.equal(JSON.stringify(evidence).includes('rawError'), false);
  const workflow = readFileSync(new URL('../.github/workflows/dataviewer-pages.yml', import.meta.url), 'utf8');
  assert.match(workflow, /dataviewer-evidence\/lammps-source-packet-failure\.json/u);
  assert.throws(() => summarizeLammpsSourcePacketFailure({ ...report, sourceRepository: 'https://user:secret@evil.example/repo' }), /source repository identity mismatch/u);
  const taintedPhase = summarizeLammpsSourcePacketFailure({ ...report, failurePhase: 'credential-secret', failureObservation: { raw: 'credential-secret' } });
  assert.equal(JSON.parse(taintedPhase.toString('utf8')).observation.phase, 'unknown');
  assert.equal(taintedPhase.toString('utf8').includes('credential-secret'), false);
});
