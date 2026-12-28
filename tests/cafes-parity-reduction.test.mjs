import assert from 'node:assert/strict';
import test from 'node:test';
import { createCafesParityPlan, reduceCafesParityReceipts } from '../packages/data/src/cafes-parity-reduction.mjs';
import { buildNativeCafesCatalogueParityPlan } from '../apps/headless/src/native-cafes-catalogue-derived.mjs';
import { dispatchCafesCatalogueDerivedAgent } from '../packages/sdk/src/cafes-catalogue-derived-agent.mjs';
import { summarizeCafesGridEvidence } from '../packages/data/src/cafes-grid-evidence.mjs';

function row(catalogueOrder, sampleId, formula, overrides = {}) {
  return { catalogueOrder, sampleId, formula, sourceStatus: 'verified', sourceRecordSHA256: String(catalogueOrder).padStart(64, 'a'),
    compressedPayloadSHA256: 'b'.repeat(64), geometryFrameSHA256: String(catalogueOrder).padStart(64, 'c'),
    ccsdArraySHA256: 'd'.repeat(64), basisFunctions: 6, sourceSpin: 0, spinSemantics: 'restricted RHF; no per-orbital spin labels',
    matrixAxes:{aoLabelsSHA256:'1'.repeat(64),aoSourceOrderSHA256:'2'.repeat(64),aoPhaseSignsSHA256:'3'.repeat(64),occupationOrderSHA256:'4'.repeat(64)},
    channels: { 'rhf-occupied': { status: 'selected', sourceOrbitalIndex: 1, occupation: 2 },
      'rhf-virtual': { status: 'selected', sourceOrbitalIndex: 6, occupation: 0 },
      'ccsd-density': { status: 'available', sourceOrbitalIndex: null, occupation: null } }, ...overrides };
}
const receipt = (r, channel, adapter='standalone', status='observed') => ({ adapter, catalogueOrder:r.catalogueOrder,
  sampleId:r.sampleId, formula:r.formula, channel, field:channel==='ccsd-density'?'ccsd-density':'rhf-mo',
  method:channel==='ccsd-density'?'source CCSD spin-summed unrelaxed 1-RDM':'source RHF',
  units:channel==='ccsd-density'?'electron/bohr^3':'bohr^-3/2',
  fieldSemantics:channel==='ccsd-density'?'spin-summed unrelaxed CCSD 1-RDM, includes reference; no orbital response':'source RHF spatial molecular-orbital amplitude; source occupation is supplied separately; no orbital-specific alpha/beta channel label',
  sourceRecordSHA256:r.sourceRecordSHA256, geometryFrameSHA256:r.geometryFrameSHA256, ccsdArraySHA256:r.ccsdArraySHA256,
  sourceSpin:r.sourceSpin, spinSemantics:r.spinSemantics,
  aoLabelsSHA256:r.matrixAxes.aoLabelsSHA256,aoSourceOrderSHA256:r.matrixAxes.aoSourceOrderSHA256,
  aoPhaseSignsSHA256:r.matrixAxes.aoPhaseSignsSHA256,occupationOrderSHA256:r.matrixAxes.occupationOrderSHA256,
  sourceOrbitalIndex:r.channels[channel].sourceOrbitalIndex, occupation:r.channels[channel].occupation,
  phaseConvention:channel==='ccsd-density'?'density-signed-values-retained':'whole-orbital-global-sign-only',
  status, gridDefinitionSHA256:'e'.repeat(64), gridComparisonSHA256:'f'.repeat(64) });

test('roster preserves order and independent channel availability, including repeated formulas', () => {
  const rows=[row(0,'qm9_000014:frame-000270','C2H6O'),row(1,'qm9_000015:frame-000254','C2H6O',{
    channels:{'rhf-occupied':{status:'selected',sourceOrbitalIndex:1,occupation:2},'rhf-virtual':{status:'missing-virtual'},
      'ccsd-density':{status:'available',sourceOrbitalIndex:null,occupation:null}}})];
  const plan=createCafesParityPlan(rows);
  assert.deepEqual(plan.records.map(x=>x.sampleId),rows.map(x=>x.sampleId));
  assert.equal(plan.records[1].channels['rhf-virtual'].status,'missing-virtual');
  const duplicate=createCafesParityPlan([rows[0],rows[0]]);
  assert.equal(duplicate.records[1].sourceStatus,'duplicate');
  assert.equal(reduceCafesParityReceipts(duplicate,{}).sourceSelections,3);
  const summary=reduceCafesParityReceipts(plan,{});
  assert.equal(summary.recordCount,2);assert.equal(summary.plannedSelections,6);
  assert.equal(summary.perChannel['rhf-virtual'].sourceSelections,1);
  assert.equal(summary.perChannel['rhf-virtual'].interfacesPlanned,4);
  assert.equal(summary.qualified,0);assert.equal(summary.aggregateOnly,true);
});

test('same-formula frame swaps reject while omitted records remain counted as missing', () => {
  const a=row(0,'qm9_000014:frame-000270','C2H6O'),b=row(1,'qm9_000015:frame-000254','C2H6O');
  const plan=createCafesParityPlan([a,b]);
  const receipts=[];
  for(const r of [a,b])for(const channel of plan.channels)receipts.push(receipt(r,channel));
  const swapped=receipts.find(x=>x.catalogueOrder===0&&x.channel==='rhf-occupied');
  swapped.sampleId=b.sampleId;swapped.geometryFrameSHA256=b.geometryFrameSHA256;
  const summary=reduceCafesParityReceipts(plan,{standalone:receipts});
  assert.equal(summary.adapters.standalone.rejected,1);
  assert.equal(summary.adapters.standalone.missing,1);
  const omitted=reduceCafesParityReceipts(plan,{standalone:receipts.filter(x=>x.catalogueOrder!==1)});
  assert.equal(omitted.recordCount,2);assert.equal(omitted.adapters.standalone.missing,4);
});

test('zero field is retained as absent and density stays phase-independent', () => {
  const r=row(0,'qm9_000001:frame-000217','CH4'),plan=createCafesParityPlan([r]);
  const mo=receipt(r,'rhf-occupied','standalone','zero-field');
  const density=receipt(r,'ccsd-density');
  assert.equal(density.phaseConvention,'density-signed-values-retained');
  const summary=reduceCafesParityReceipts(plan,{standalone:[mo,density]});
  assert.equal(summary.adapters.standalone.zeroField,1);
  assert.equal(summary.adapters.standalone.observed,1);
  assert.equal(summary.evaluated,0);assert.equal(summary.qualified,0);
  const phased={...density,phaseSign:-1};
  assert.equal(reduceCafesParityReceipts(plan,{standalone:[phased]}).adapters.standalone.rejected,1);
  const wrongUnits={...mo,status:'observed',units:'electron/bohr^3'};
  assert.equal(reduceCafesParityReceipts(plan,{standalone:[wrongUnits]}).adapters.standalone.rejected,1);
  const wrongSurface={...mo,adapter:'agent'};
  assert.equal(reduceCafesParityReceipts(plan,{standalone:[wrongSurface]}).adapters.standalone.rejected,1);
});

test('full inert cohort agreement and one mismatch or absence retain exact denominators', () => {
  const rows=Array.from({length:100},(_,i)=>row(i,`qm9_${String(i+1).padStart(6,'0')}:frame-${String(i+1).padStart(6,'0')}`,`F${i+1}`));
  const plan=createCafesParityPlan(rows);
  const all=Object.fromEntries(['standalone','workbench','sdk','agent'].map(adapter=>[adapter,
    rows.flatMap(r=>plan.channels.map(channel=>receipt(r,channel,adapter))) ]));
  const complete=reduceCafesParityReceipts(plan,all);
  assert.equal(complete.plannedSelections,300);assert.equal(complete.sourceSelections,300);
  assert.equal(complete.interfacesPlanned,1200);assert.equal(complete.interfaceObserved,1200);
  assert.equal(complete.evaluated,0);assert.equal(complete.qualified,0);
  for(const channel of plan.channels){
    assert.equal(complete.perChannel[channel].sourceSelections,100);
    assert.equal(complete.perChannel[channel].interfacesPlanned,400);
    assert.equal(complete.perChannel[channel].pairedRecordAgreement,100);
    assert.equal(complete.perChannel[channel].pairedRecordMissing,0);
  }
  const changed=structuredClone(all);changed.sdk[7].gridComparisonSHA256='9'.repeat(64);
  const mismatch=reduceCafesParityReceipts(plan,changed).perChannel['rhf-virtual'];
  assert.equal(mismatch.pairedRecordAgreement,99);assert.equal(mismatch.pairedRecordMismatch,1);
  const absent=structuredClone(all);absent.agent=absent.agent.filter(x=>!(x.catalogueOrder===3&&x.channel==='ccsd-density'));
  const missing=reduceCafesParityReceipts(plan,absent).perChannel['ccsd-density'];
  assert.equal(missing.interfacesPlanned,400);assert.equal(missing.interfaceMissing,1);
  assert.equal(missing.pairedRecordAgreement,99);assert.equal(missing.pairedRecordMissing,1);
});

test('whole-orbital global phase is invariant; a one-node relative flip changes the fingerprint', async()=>{
  const hashBytes=async bytes=>{const {createHash}=await import('node:crypto');return createHash('sha256').update(bytes).digest('hex')};
  const base={values:[1,2,3,4,5,6,7,8],axes:[[0.5,0,0],[0,0.5,0],[0,0,0.5]],origin:[0,0,0],dimensions:[2,2,2],coordinateUnits:'angstrom',kind:'rhf-mo',hashBytes};
  const original=await summarizeCafesGridEvidence(base);
  const global=await summarizeCafesGridEvidence({...base,values:base.values.map(x=>-x)});
  const local=await summarizeCafesGridEvidence({...base,values:base.values.map((x,i)=>i===0?-x:x)});
  assert.equal(original.gridComparisonSHA256,global.gridComparisonSHA256);
  assert.notEqual(original.gridComparisonSHA256,local.gridComparisonSHA256);
  await assert.rejects(summarizeCafesGridEvidence({...base,values:Array(8).fill(0)}),{code:'DATA_CORRUPT'});
});

test('pinned 100-record metadata plan and agent publish aggregate counts without evaluating fields', async () => {
  const plan=await buildNativeCafesCatalogueParityPlan();
  assert.equal(plan.records.length,100);
  assert.equal(plan.records.filter(r=>r.channels['rhf-occupied'].status==='selected').length,100);
  assert.equal(plan.records.filter(r=>r.channels['rhf-virtual'].status==='selected').length,100);
  assert.equal(plan.records.filter(r=>r.channels['ccsd-density'].status==='available').length,100);
  const reply=JSON.parse(await dispatchCafesCatalogueDerivedAgent(JSON.stringify({protocolVersion:1,requestId:'cohort-status',
    method:'cafes.catalogue.derived.parity.reduce',arguments:[{}]})));
  assert.equal(reply.ok,true);assert.equal(reply.value.recordCount,100);assert.equal(reply.value.plannedSelections,300);
  assert.equal(reply.value.evaluated,0);assert.equal(reply.value.qualified,0);assert.equal(reply.value.aggregateOnly,true);
  assert.equal(Object.hasOwn(reply.value,'records'),false);
});
