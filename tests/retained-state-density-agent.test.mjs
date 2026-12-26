import assert from 'node:assert/strict';
import { computeRetainedStateDensityProductSHA256 } from '../packages/data/src/retained-state-density-metadata.ts';
import { inspectDeclaredBandRows } from '../packages/data/src/retained-cell-correspondence.ts';
import { inspectRetainedStateDensityForSelected } from '../apps/headless/src/retained-state-density.ts';
import { inspectRetainedStructure } from '../apps/headless/src/retained-structure-host.ts';
import { dispatchRetainedStateDensityAgent, summarizeRetainedStateDensityAgentValue } from '../packages/sdk/src/retained-state-density-agent.mjs';

const lattice = [[2,0,0],[0.5,3,0],[0.2,0.3,4]];
const retained = { id: 'retained:synthetic-agent-si', periodic: [true,true,true], lattice: { vectors: lattice },
  sites: [{ id: 'site:si:1', fractional: [0,0,0], species: [{ element: 'Si', occupancy: 1 }] }],
  provenance: { sources: [{ originalRecord: 'source:synthetic-only' }] } };
const pin = { structureSHA256: 'a'.repeat(64), pack: { id: 'pack:synthetic-agent', version: '1',
  manifestSHA256: 'b'.repeat(64), catalogueHash: 'c'.repeat(64) } };
const selected = { structure: retained, structureSHA256: pin.structureSHA256, pack: pin.pack };
const externalCell = { structureId: retained.id, sourceRecord: 'source:synthetic-only', periodic: [true,true,true],
  lattice: { unit: 'angstrom', convention: 'row_vectors', vectors: lattice },
  sites: [{ id: 'site:si:1', element: 'Si', fractional: [0,0,0] }] };
const assignments = [{ orbitalIndex: 1, siteId: 'site:si:1', externalSite: 1, label: 's', evidence: 'synthetic mapping' }];
const binding = inspectDeclaredBandRows(retained, pin, externalCell, assignments).binding;
const projection = { binding, convention: 'spinor-total-fractions@2', projectionSemantics: 'exclusive-total-spinor-fractions',
  spinRepresentation: 'total-spinor-no-axis', wavevectorConvention: 'fractional-reciprocal-3d', energyUnit: 'eV', energyZero: 'synthetic-zero',
  sourceEvidence: { calculationId: 'synthetic:agent-calc', fileSHA256: 'd'.repeat(64), note: 'synthetic only' },
  rows: [{ k: [0.25,0,0.125], band: 3, energy: -0.4, fractions: [0.7] }] };
const product = { schema: 'declared-real-space-state-density@1', semantics: 'single-isolated-spinor-state-probability-density',
  structureId: retained.id, structureSHA256: pin.structureSHA256, pack: pin.pack,
  frame: { id: `${retained.id}:crystal-cartesian`, coordinateUnit: 'angstrom', originAngstrom: [0.25,-0.5,1], latticeVectorsAngstrom: lattice },
  state: { calculationId: 'synthetic:agent-calc', electronicSourceSHA256: 'd'.repeat(64), kFractional: [0.25,0,0.125],
    bandIndex: 3, energyEV: -0.4, energyUnit: 'eV', energyZero: 'synthetic-zero', spinRepresentation: 'total-spinor-no-axis',
    multiplicity: 1, degeneracyState: 'nondegenerate', stateKind: 'isolated-single-state', reciprocalConvention: 'includes-2pi' },
  grid: { dimensions: [2,2,2], order: 'x-fastest-periodic-half-open@1', pointSampling: 'cell-centered', unit: 'angstrom^-3', values: Array(8).fill(1/24) } };
product.productSHA256 = await computeRetainedStateDensityProductSHA256(product);
const request = { sampleIndices: [0,7], plane: { axis: 1, index: 0 } };
const fullReport = await inspectRetainedStateDensityForSelected(selected, { structureId: retained.id,
  structureSHA256: pin.structureSHA256, pack: pin.pack, externalCell, assignments, projection, product, request });
const summary = summarizeRetainedStateDensityAgentValue(fullReport);
assert.equal(summary.status, 'normalization-consistent-unverified');
assert.equal(summary.modelAdmissionCount, 0);
assert.equal(summary.independentVerification, false);
assert.deepEqual(summary.grid.dimensions, [2,2,2]);
assert.equal(summary.grid.unit, 'angstrom^-3');
assert.deepEqual(summary.selectedSamples.map(row => row.flatIndex), [0,7]);
assert.deepEqual(summary.selectedSamples[0].fractional, [0.25,0.25,0.25]);
assert.equal(summary.plane.axis, 1);
assert.equal(summary.plane.fixedIndex, 0);
assert.deepEqual(summary.plane.remainingAxes, [0,2]);
assert.equal(summary.plane.sampleCount, 4);
const serialized = JSON.stringify(summary);
for (const forbidden of ['source note', 'synthetic only', 'sourceEvidence', 'productSHA256', 'plane.samples', '"values"', '"pack"'])
  assert.equal(serialized.includes(forbidden), false, `summary leaked ${forbidden}`);
assert.ok(summary.provenanceLimitation.includes('not independently verified'));

const withheld = summarizeRetainedStateDensityAgentValue({ status: 'withheld', reason: 'stale-selection',
  densityReport: { status: 'withheld', reasons: ['density-product-retained-selection-mismatch'], declaration: 'user-declared' } });
assert.equal(withheld.status, 'withheld');
assert.deepEqual(withheld.withheldReasons, ['density-product-retained-selection-mismatch']);
const unsupported = summarizeRetainedStateDensityAgentValue({ status: 'withheld',
  densityReport: { status: 'withheld', reasons: ['unknown-or-unsupported-density-semantics'], declaration: 'user-declared' } });
assert.deepEqual(unsupported.withheldReasons, ['unknown-or-unsupported-density-semantics']);

const command = (method, args = [{}]) => JSON.stringify({ protocolVersion: 1, requestId: 'density-test', method, arguments: args });
const listing = await inspectRetainedStructure({ operation: 'list' });
const descriptor = await inspectRetainedStructure({ operation: 'inspect', structureId: listing.structures[0].structureId });
const staleArgument = { structureId: descriptor.structure.id, structureSHA256: '0'.repeat(64), pack: descriptor.pack,
  externalCell: {}, assignments: [], projection: {}, product: {}, request: { sampleIndices: [], plane: { axis: 0, index: 0 } } };
const unknown = JSON.parse(await dispatchRetainedStateDensityAgent(command('catalogue.unknown-operation', [staleArgument])));
assert.equal(unknown.ok, false);
assert.equal(unknown.error.code, 'VALIDATION_FAILED');
const stale = JSON.parse(await dispatchRetainedStateDensityAgent(command('catalogue.inspect-retained-state-density', [staleArgument])));
assert.equal(stale.ok, false);
assert.equal(stale.error.code, 'STALE_SELECTION');
const oversizedArgs = [{ structureId: retained.id, structureSHA256: pin.structureSHA256, pack: pin.pack,
  externalCell, assignments, projection, product, request: { sampleIndices: Array(65).fill(0), plane: { axis: 0, index: 0 } } }];
const oversizedSamples = JSON.parse(await dispatchRetainedStateDensityAgent(command('catalogue.inspect-retained-state-density', oversizedArgs)));
assert.equal(oversizedSamples.error.code, 'RESOURCE_LIMIT');
const extraField = JSON.parse(await dispatchRetainedStateDensityAgent(JSON.stringify({ protocolVersion: 1, requestId: 'density-test',
  method: 'catalogue.inspect-retained-state-density', arguments: [oversizedArgs[0]], rawGrid: true })));
assert.equal(extraField.error.code, 'VALIDATION_FAILED');
const rightsEnvelope = JSON.parse(await dispatchRetainedStateDensityAgent(command('catalogue.inspect-retained-state-density',
  [{ ...oversizedArgs[0], rights: { license: 'assumed' } }])));
assert.equal(rightsEnvelope.error.code, 'VALIDATION_FAILED');
const aborted = new AbortController(); aborted.abort();
const cancelled = JSON.parse(await dispatchRetainedStateDensityAgent(command('catalogue.inspect-retained-state-density'), aborted.signal));
assert.equal(cancelled.error.code, 'CANCELLED');
const oversizedText = JSON.parse(await dispatchRetainedStateDensityAgent(' '.repeat(4 * 1024 * 1024 + 1)));
assert.equal(oversizedText.error.code, 'RESOURCE_LIMIT');
console.log('retained state-density agent: synthetic summary parity passed; 7 bounded route controls passed');
