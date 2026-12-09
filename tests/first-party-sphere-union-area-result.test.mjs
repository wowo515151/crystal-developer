import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';

const sphereGeometry = (overrides = {}) => ({
  kind: 'sampled-expanded-spheres', centersAngstrom: [[0,0,0]], siteLabels: ['A'],
  expandedRadiiAngstrom: [1.25], samplesPerSphere: 256, exposedSampleCounts: [256],
  estimatedAreasAngstrom2: [4 * Math.PI * 1.25 * 1.25], ...overrides,
});

test('legacy result normalization keeps its exact schema-one keys and JSON order when sphere geometry is absent', () => {
  const result = validateSolverResult({ summary: 'Legacy result', metrics: [] });
  assert.deepEqual(Object.keys(result), ['schema', 'summary', 'metrics', 'structure', 'network', 'provenance']);
  assert.equal(JSON.stringify(result), '{"schema":1,"summary":"Legacy result","metrics":[],"structure":null,"network":null,"provenance":{}}');
});

test('sphere geometry accepts one full caller sphere and preserves bounded numeric arrays', () => {
  const result = validateSolverResult({ summary: 'One sphere', metrics: [], sphereGeometry: sphereGeometry() });
  assert.deepEqual(result.sphereGeometry, sphereGeometry());
  assert.deepEqual(Object.keys(result), ['schema', 'summary', 'metrics', 'structure', 'network', 'provenance', 'sphereGeometry']);
});

test('sphere geometry rejects bad radii, centers, labels, counts, areas, lengths, unknown keys, and geometry conflicts', () => {
  const invalid = [
    sphereGeometry({ expandedRadiiAngstrom: [55.01] }),
    sphereGeometry({ centersAngstrom: [[1000.01,0,0]] }),
    sphereGeometry({ siteLabels: ['unsafe label'] }),
    sphereGeometry({ siteLabels: ['A'], centersAngstrom: [[0,0,0],[1,0,0]] }),
    sphereGeometry({ exposedSampleCounts: [257] }),
    sphereGeometry({ estimatedAreasAngstrom2: [1] }),
    { ...sphereGeometry(), extra: true },
  ];
  for (const geometry of invalid) assert.throws(() => validateSolverResult({ metrics: [], sphereGeometry: geometry }));
  assert.throws(() => validateSolverResult({ metrics: [], sphereGeometry: sphereGeometry(), network: {
    label: 'conflict', nodeCoordinatesAngstrom: [[0,0,0],[1,0,0]], edges: [],
  } }), /only one geometry type/u);
  assert.throws(() => validateSolverResult({ metrics: [], sphereGeometry: sphereGeometry(), structure: {
    format: 'xyz', data: '1\nH\nH 0 0 0',
  } }), /only one geometry type/u);
});
