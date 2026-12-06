import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { validateNmaInput } from '../dataviewer/solvers/adapters/nmajs-contract.mjs';
import {
  analyticLennardJones, openmmLJBridgeArrays, openmmLJInitializeArguments,
  pairPositionsAngstrom, validateOpenMMLjInput, validateOpenMMVersion,
} from '../dataviewer/solvers/adapters/openmm-lj-contract.mjs';
import { h2ReferenceForGeometry, resultXyz, validateWebgpuQH2Input, webgpuQWorkerRequest } from '../dataviewer/solvers/adapters/webgpu-q-contract.mjs';
import { parseRequest } from '../solver-pipeline/webgpu-q-runtime/site/input.mjs';
import { readFileSync } from 'node:fs';

test('GNM validates bounded coordinate input and shared graph-output contract', () => {
  const request = validateNmaInput({
    name: 'three-node-path', coordinatesAngstrom: [[0, 0, 0], [3.8, 0, 0], [7.6, 0, 0]],
    cutoffAngstrom: 4.1, modeCount: 2,
  });
  assert.equal(request.coordinatesAngstrom.length, 3);
  assert.throws(() => validateNmaInput({ ...request, extra: true }), /exactly|optional name/u);
  assert.throws(() => validateNmaInput({ ...request, cutoffAngstrom: Infinity }), /finite/u);
  const result = validateSolverResult({
    summary: 'GNM graph output', metrics: [{ label: 'Contact count', value: 2, units: 'edges' }],
    network: { label: 'three-node-path', nodeCoordinatesAngstrom: request.coordinatesAngstrom,
      nodeLabels: ['1', '2', '3'], edges: [[0, 1], [1, 2]], nodeValues: [1, 0.5, 1],
      edgeMeaning: 'GNM spatial contact, not a chemical bond', nodeValueMeaning: 'relative score' },
  });
  assert.deepEqual(result.network.edges, [[0, 1], [1, 2]]);
  assert.throws(() => validateSolverResult({ metrics: [], network: {
    label: 'bad graph', nodeCoordinatesAngstrom: request.coordinatesAngstrom,
    nodeLabels: ['1', '2', '3'], edges: [[0, 1], [0, 1]],
  } }), /duplicate edges/u);
});

test('OpenMM LJ bridge contract matches independent pair energy and force reference', () => {
  const request = validateOpenMMLjInput({ separationAngstrom: 4.5, sigmaNm: 0.3, epsilonKjMol: 1 });
  const expected = analyticLennardJones(request);
  assert.ok(Math.abs(expected.energyKjMol - (-0.3203365942785745)) < 1e-14);
  assert.ok(Math.abs(expected.forceRightXKjMolNm - (-3.860096103487184)) < 1e-12);
  assert.deepEqual(pairPositionsAngstrom(4.5), [-2.25, 0, 0, 2.25, 0, 0]);
  const arrays = openmmLJBridgeArrays(request);
  const bridgeArgs = openmmLJInitializeArguments(arrays.map((_, index) => index + 100));
  assert.equal(arrays.length, 31);
  assert.equal(bridgeArgs.length, 40);
  assert.equal(bridgeArgs[0], 2);
  assert.equal(bridgeArgs[1], 100);
  assert.equal(bridgeArgs[2], 101);
  assert.equal(bridgeArgs.at(-2), 0.001);
  assert.throws(() => validateOpenMMLjInput({ separationAngstrom: 4.5, sigmaNm: 0.3, epsilonKjMol: 1, systemXml: '<x/>' }), /exactly/u);
  assert.equal(validateOpenMMVersion('8.2'), '8.2');
  assert.equal(validateOpenMMVersion('8.2.0'), '8.2.0');
  assert.throws(() => validateOpenMMVersion('8.3.0'), /Expected OpenMM 8\.2/u);
});

test('webgpu-q public contract is restricted to supplied neutral-singlet H2', () => {
  const input = { xyzText: '2\nH2 along X\nH -0.3675 0 0\nH 0.3675 0 0', charge: 0,
    multiplicity: 1, method: 'RHF', basis: 'STO-3G' };
  const request = validateWebgpuQH2Input(input);
  assert.equal(request.distanceAngstrom, 0.735);
  assert.equal(h2ReferenceForGeometry(request.distanceAngstrom)?.totalEnergyEh, -1.116998996754004);
  assert.equal(h2ReferenceForGeometry(0.8), null, 'reference must not be attached to a different input geometry');
  const engineRequest = webgpuQWorkerRequest(request);
  assert.deepEqual(Object.keys(engineRequest).sort(), ['basis', 'charge', 'method', 'multiplicity', 'xyzText']);
  assert.equal('distanceAngstrom' in engineRequest, false, 'derived validator metadata must not leak into the strict worker schema');
  assert.equal(parseRequest(engineRequest).distanceAngstrom, 0.735, 'the final worker transport must satisfy the private CPU engine parser');
  assert.throws(() => validateWebgpuQH2Input({ ...input, charge: 1 }), /neutral singlet/u);
  assert.throws(() => validateWebgpuQH2Input({ ...input, extra: 1 }), /exactly/u);
  const xyz = resultXyz({ coordinatesAngstrom: [
    { symbol: 'H', pos: [-0.3675, 0, 0] }, { symbol: 'H', pos: [0.3675, 0, 0] },
  ] });
  assert.match(xyz, /H -0\.36750000 0\.00000000 0\.00000000/u);
  assert.match(xyz, /H 0\.36750000 0\.00000000 0\.00000000/u);
});

test('webgpu-q Vite module loads only after hosted identity and source-pin checks', () => {
  const source = readFileSync(new URL('../scripts/stage-webgpu-q-public-runtime.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /^\s*import\s+\{\s*build\s+as\s+viteBuild\s*\}\s+from\s+['"]vite['"]/mu);
  assert.ok(source.indexOf('const identity = assertDataViewerPublisherIdentity()') < source.indexOf("await import('vite')"));
  assert.ok(source.indexOf("await import('vite')") < source.indexOf('for (const file of pin.files)'));
});
