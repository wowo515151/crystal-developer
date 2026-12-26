import assert from 'node:assert/strict';
import { inspectDeclaredBandRows } from '../packages/data/src/retained-cell-correspondence.ts';
import { createRetainedSpectralIntervalReport, inspectRetainedSpectralDensity,
  reopenRetainedSpectralIntervalReport } from '../packages/sdk/src/retained-spectral-density-native.mjs';
import { dispatchRetainedSpectralDensityAgent, summarizeRetainedSpectralDensityAgentValue } from '../packages/sdk/src/retained-spectral-density-agent.mjs';
import { inspectRetainedStructure } from '../apps/headless/src/retained-structure-host.ts';

const method = 'catalogue.inspect-retained-spectral-density';
const listing = await inspectRetainedStructure({ operation: 'list' });
const retained = await inspectRetainedStructure({ operation: 'inspect', structureId: listing.structures[0].structureId });
const structure = retained.structure;
const sourceRecord = structure.provenance.sources[0].originalRecord;
const externalCell = { structureId: structure.id, sourceRecord, periodic: structure.periodic,
  lattice: { unit: 'angstrom', convention: 'row_vectors', vectors: structure.lattice.vectors },
  sites: structure.sites.map(site => ({ id: site.id, element: site.species[0].element, fractional: site.fractional })) };
const assignments = structure.sites.map((site,index) => ({ orbitalIndex:index+1, siteId:site.id,
  externalSite:index+1, label:'synthetic-orbital-'+(index+1), evidence:'synthetic mapping only' }));
const basis = inspectDeclaredBandRows(structure, retained, externalCell, assignments);
const sourceEvidence = { calculationId:'synthetic-agent-calc', fileSHA256:'d'.repeat(64), note:'synthetic note omitted' };
const projection = { binding:basis.binding, convention:'spinor-total-fractions@2', energyUnit:'eV',
  energyZero:'synthetic-zero', projectionSemantics:'exclusive-total-spinor-fractions',
  rows:[{ k:[0,0,0], band:1, energy:-0.5, fractions:assignments.map((_,index)=>index===0?0.4:0) }],
  sourceEvidence, spinRepresentation:'total-spinor-no-axis', wavevectorConvention:'fractional-reciprocal-3d' };
const gridPoints=[];
for (const x of [-0.5,0]) for (const y of [-0.5,0]) for (const z of [-0.5,0])
  gridPoints.push({ fractionalReciprocal:[x,y,z], weight:1/8 });
const product = { schema:'declared-prebinned-crystal-spectral-density@1',
  semantics:'total-and-exclusive-diagonal-partial-states-per-eV-per-cell', structureId:structure.id,
  structureSHA256:retained.structureSHA256, pack:retained.pack, binding:basis.binding,
  calculationId:sourceEvidence.calculationId, sourceFileSHA256:sourceEvidence.fileSHA256,
  spinRepresentation:'total-spinor-no-axis', energy:{ unit:'eV', zero:'synthetic-zero', edgesEV:[-1,0,1] },
  grid:{ kind:'periodic-3d-mesh', shape:[2,2,2], points:gridPoints },
  totalStatesPerEVPerCell:[1,2], partials:[{ siteId:assignments[0].siteId, orbitalIndex:assignments[0].orbitalIndex,
    statesPerEVPerCell:[0.2,0.3] }] };
const request = { fromEV:-1, toEV:0, siteId:assignments[0].siteId, orbitalIndex:assignments[0].orbitalIndex };
const input = { structureId:structure.id, structureSHA256:retained.structureSHA256, pack:retained.pack,
  externalCell, assignments, projection, product, request };
const sdkReport = await inspectRetainedSpectralDensity(input);
assert.equal(sdkReport.status, 'prebinned-interval-inspected-unverified', JSON.stringify(sdkReport));
const sdkSummary = await summarizeRetainedSpectralDensityAgentValue(sdkReport);
assert.equal(sdkSummary.status, sdkReport.status);
assert.deepEqual(sdkSummary.interval, { fromEV:-1, toEV:0, convention:'lower-inclusive-upper-exclusive',
  unit:'eV', energyZero:'synthetic-zero', bins:1 });
assert.equal(sdkSummary.counts.total.value, 1);
assert.equal(sdkSummary.counts.selected.value, 0.2);
assert.equal(sdkSummary.counts.remaining.value, 0.8);
assert.equal(sdkSummary.counts.remaining.unit, 'states/cell');
assert.equal(sdkSummary.source.fileSHA256, sourceEvidence.fileSHA256);
assert.match(sdkSummary.basis.bindingSHA256, /^[a-f0-9]{64}$/);
assert.equal(sdkSummary.independentVerification, false);
assert.equal(sdkSummary.physicalQualification, false);
assert.equal(sdkSummary.modelAdmissionCount, 0);
const portable = await createRetainedSpectralIntervalReport(sdkReport);
assert.equal(portable.schema, 'crystal-supplied-spectral-interval-report@1');
assert.match(portable.source.productSHA256, /^[a-f0-9]{64}$/);
assert.match(portable.basis.bindingSHA256, /^[a-f0-9]{64}$/);
assert.deepEqual(portable.rows.map(row => [row.lowerEV,row.upperEV,row.totalStatesInBinPerCell,
  row.selectedStatesInBinPerCell,row.omittedStatesInBinPerCell]), [[-1,0,1,0.2,0.8]]);
assert.deepEqual(portable.integrated, { totalStatesPerCell:1, selectedStatesPerCell:0.2,
  omittedStatesPerCell:0.8, omittedFraction:0.8 });
const liveScope = { structureId:retained.structure.id, structureSHA256:retained.structureSHA256,
  productSHA256:portable.source.productSHA256, basisBindingSHA256:portable.basis.bindingSHA256 };
const reopened = await reopenRetainedSpectralIntervalReport(JSON.stringify(portable), liveScope);
assert.equal(reopened.status, 'validated-inert-report', JSON.stringify(reopened));
assert.equal(reopened.arithmetic.omittedFraction, 0.8);
const tampered = structuredClone(portable);
tampered.rows[0].selectedStatesInBinPerCell = 0.4;
assert.equal((await reopenRetainedSpectralIntervalReport(tampered, liveScope)).status, 'withheld');
assert.equal((await reopenRetainedSpectralIntervalReport(portable, { ...liveScope, productSHA256:'e'.repeat(64) })).reason,
  'explicit-live-scope-mismatch');
const portableJson = JSON.stringify(portable);
for (const forbidden of ['synthetic note omitted','fractionalReciprocal','statesPerEVPerCell','totalStatesPerEVPerCell','"pack"'])
  assert.equal(portableJson.includes(forbidden), false, 'portable report leaked '+forbidden);
const response = JSON.parse(await dispatchRetainedSpectralDensityAgent(JSON.stringify({
  protocolVersion:1, requestId:'spectral-agent-test', method, arguments:[input] })));
assert.equal(response.ok, true, JSON.stringify(response));
assert.equal(response.requestId, 'spectral-agent-test');
assert.deepEqual(response.value, sdkSummary);
const serialized = JSON.stringify(response);
for (const forbidden of ['synthetic note omitted','sourceEvidence','"pack"','"points"','statesPerEVPerCell','totalStatesPerEVPerCell'])
  assert.equal(serialized.includes(forbidden), false, 'summary leaked '+forbidden);

const command = (override = {}) => JSON.stringify({ protocolVersion:1, requestId:'spectral-agent-negative', method,
  arguments:[input], ...override });
const failed = async (text, expected) => {
  const value = JSON.parse(await dispatchRetainedSpectralDensityAgent(text));
  assert.equal(value.ok, false, JSON.stringify(value));
  assert.equal(value.error.code, expected, JSON.stringify(value));
};
await failed(command({ method:'catalogue.unknown-operation' }), 'VALIDATION_FAILED');
await failed(command({ extra:true }), 'VALIDATION_FAILED');
await failed('{"protocolVersion":1,"protocolVersion":1,"requestId":"dup","method":"'+method+'","arguments":[]}', 'VALIDATION_FAILED');
await failed(JSON.stringify({ protocolVersion:1, requestId:'twice', method, arguments:[input,input] }), 'VALIDATION_FAILED');
await failed(command({ arguments:[{ ...input, request:{ ...request, fromEV:-0.5 } }] }), 'VALIDATION_FAILED');
await failed(command({ arguments:[{ ...input, product:{ ...product, partials:[...product.partials, product.partials[0]] } }] }), 'VALIDATION_FAILED');
await failed(command({ arguments:[{ ...input, structureSHA256:'0'.repeat(64) }] }), 'STALE_SELECTION');
let deeplyNested = {}, cursor = deeplyNested;
for (let index=0; index<20; index++) { cursor.child={}; cursor=cursor.child; }
await failed(command({ nested:deeplyNested }), 'RESOURCE_LIMIT');
const aborted = new AbortController(); aborted.abort();
const cancelled = JSON.parse(await dispatchRetainedSpectralDensityAgent(command(), aborted.signal));
assert.equal(cancelled.error.code, 'CANCELLED');
await failed(' '.repeat(2*1024*1024+1), 'RESOURCE_LIMIT');
console.log('retained spectral-density agent: synthetic SDK parity and 10 bounded route controls passed');
