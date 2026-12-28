import { createHash } from 'node:crypto';
import { inspectJson } from '../../contracts/src/json.ts';
import { analyzeBandReferenceCoverage } from '../../../scripts/band-reference-coverage.mjs';

const manifestSHA256='d4355aec99478dc2a3dd1b82fe2067a62ba6b82f467a4a74c0ccbf7433c9f93e';
const limits={maxBytes:1048576,maxDepth:15,maxNodes:50000,maxArrayLength:384};
const method='catalogue.periodic-reference-freeze';
const comparator='mp-149';
const forbidden=new Set(['JVASP-1002','JVASP-48','JVASP-5','JVASP-7577','JVASP-104',comparator]);
const digest = text=>createHash('sha256').update(text).digest('hex');
const hashOK = value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
const label = s=>typeof s==='string' && /^[a-zA-Z0-9][A-Za-z0-9:._@/-]{0,159}$/.test(s) &&
  !/^(unknown|unset|none|unspecified)$/i.test(s);
const exact = (value,fields)=>value && typeof value==='object' && !Array.isArray(value) &&
  JSON.stringify(Object.keys(value).sort())===JSON.stringify(fields.split(','));
function fail(code='VALIDATION_FAILED') { throw Object.assign(Error('Invalid reference declaration.'),{code}); }
function stop(signal) { if (signal?.aborted) fail('CANCELLED'); }

function canonical(value) {
  if (Array.isArray(value)) return '['+value.map(canonical).join(',')+']';
  if (!value || typeof value!=='object') return JSON.stringify(value);
  return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}';
}
const pin = value=>digest(canonical(value));
export function bandEvidenceSHA256(input) {
  inspectJson(input,limits);
  return pin(input);
}

export function normalizePeriodicReferenceId(value) {
  if (typeof value!=='string' || !/^(?:JVASP|mp)-[1-9][0-9]{0,11}$/i.test(value)) fail();
  return value.replace(/^jvasp-/i,'JVASP-').replace(/^mp-/i,'mp-');
}

function coordinate(value) {
  return Array.isArray(value) && value.length===3 && value.every(x=>Number.isFinite(x) && x>=-0.5 && x<0.5);
}
function key(id,k) { return id+'@'+k.join(','); }

function readManifest(text) {
  if (typeof text!=='string' || digest(text)!==manifestSHA256) fail('MANIFEST_MISMATCH');
  const data=JSON.parse(text);
  const baseline=analyzeBandReferenceCoverage(data,[]);
  if (baseline.rows.length!==39 || data.cases.length!==3 || data.sampling.fractionalPoints.length!==13) fail();
  return data;
}
const geometry = entry=>pin({retainedStructureId:entry.retainedStructureId,
  retainedLatticeAngstrom:entry.retainedLatticeAngstrom,retainedSites:entry.retainedSites});

function inspectSplit(split,locks) {
  if (split===null) return ['training-and-selection-unregistered'];
  if (!exact(split,'evidenceSHA256,records') || !hashOK(split.evidenceSHA256) || !Array.isArray(split.records)) fail();
  const problems=new Set(),ids=new Set();
  for (const record of split.records) {
    if (!exact(record,'atomCounts,fileSHA256,id,role') || !hashOK(record.fileSHA256) ||
        !['fit','model-selection','tolerance-selection'].includes(record.role) || !label(record.id) ||
        !record.atomCounts || Array.isArray(record.atomCounts) || !Object.keys(record.atomCounts).length ||
        !Object.entries(record.atomCounts).every(([el,n])=>/^[A-Z][a-z]?$/.test(el) &&
          Number.isSafeInteger(n) && n>0)) fail();
    const {atomCounts:atoms}=record;
    const elements=Object.keys(atoms).sort().join(',');
    const identity=/^(jvasp|mp)-/i.test(record.id) ? normalizePeriodicReferenceId(record.id).toLowerCase() : record.id.toLowerCase();
    if (ids.has(identity+'#'+record.role)) fail();
    ids.add(identity+'#'+record.role);
    if ([...forbidden].some(id=>id.toLowerCase()===identity) ||
        locks.some(lock=>lock.fileSHA256===record.fileSHA256)) problems.add('held-out-identity-leak');
    if (locks.some(lock=>lock.payloadSHA256===record.fileSHA256)) problems.add('held-out-payload-leak');
    if (elements==='Si' || elements==='C' || (elements==='O,Ti' && atoms.O===2*atoms.Ti))
      problems.add('held-out-composition-leak');
  }
  return [...problems];
}

const pinFields=['fileSHA256','rightsSHA256','sourceCellSHA256','transformEvidenceSHA256','orderedSitesSHA256',
  'bandOrderSHA256','methodSHA256','potentialSHA256','precisionEvidenceSHA256','toleranceEvidenceSHA256','payloadSHA256'];
const tolerances=['absoluteSignedMeanEV','maeEV','rmseEV','maxAbsoluteEV','edgeLocationFractional','directGapEV','indirectGapEV'];
const lockKeys=[...pinFields,'materialId','structureId','geometrySHA256','axes','sitePermutation','functional','spin',
  'spinOrbit','firstBand','lastBand','energyReferenceId','alignment','precisionEV','tolerances'].sort().join(',');

function checkLock(lock,entry) {
  if (!exact(lock,lockKeys) || !pinFields.every(field=>hashOK(lock[field])) ||
      lock.structureId!==entry.retainedStructureId || lock.geometrySHA256!==geometry(entry) ||
      lock.functional!=='optB88-vdW' || !label(lock.spin) || typeof lock.spinOrbit!=='boolean' ||
      !Number.isSafeInteger(lock.firstBand) || !Number.isSafeInteger(lock.lastBand) ||
      lock.firstBand<0 || lock.lastBand<=lock.firstBand || lock.lastBand-lock.firstBand>=256 ||
      !label(lock.energyReferenceId) || lock.alignment!=='common-source-zero-eV' ||
      !Number.isFinite(lock.precisionEV) || lock.precisionEV<=0 ||
      !exact(lock.tolerances,[...tolerances].sort().join(',')) ||
      !tolerances.every(field=>Number.isFinite(lock.tolerances[field]) && lock.tolerances[field]>=0) ||
      lock.tolerances.edgeLocationFractional>0.5) fail('INVALID_LOCK');
  const {axes,sitePermutation}=lock;
  if (!Array.isArray(axes) || axes.length!==3 || !axes.every(Number.isSafeInteger) ||
      axes.map(Math.abs).sort().join(',')!=='1,2,3' ||
      !Array.isArray(sitePermutation) || sitePermutation.length!==entry.retainedSites ||
      !sitePermutation.every(n=>Number.isSafeInteger(n) && n>=0 && n<entry.retainedSites) ||
      new Set(sitePermutation).size!==sitePermutation.length) fail('INVALID_COORDINATE_MAP');
}

function prepare(protocol,signal) {
  stop(signal);
  inspectJson(protocol,limits);
  if (!exact(protocol,'locks,manifestText,split') || !Array.isArray(protocol.locks) || protocol.locks.length>3) fail();
  const manifest=readManifest(protocol.manifestText);
  const locks=new Map();
  for (const entry of protocol.locks) {
    const id=normalizePeriodicReferenceId(entry?.materialId);
    const target=manifest.cases.find(c=>c.id===id);
    if (!target || locks.has(id)) fail();
    const lock={...entry,materialId:id};
    checkLock(lock,target);
    if ([...locks.values()].some(l=>l.fileSHA256===lock.fileSHA256)) fail('REUSED_REFERENCE_FILE');
    locks.set(id,lock);
  }
  const splitReasons=inspectSplit(protocol.split,[...locks.values(),{ fileSHA256:manifest.sourceRecords.retainedPackSHA256 }]);
  const materials=manifest.cases.map(entry=>({
    materialId:entry.id,formula:entry.formula,crystalSystem:entry.crystalSystem,
    structureId:entry.retainedStructureId,geometrySHA256:geometry(entry),
    requestIds:manifest.sampling.fractionalPoints.map(p=>key(entry.id,p.fractionalReciprocal)),
    lockSHA256:locks.has(entry.id)?pin(locks.get(entry.id)):null
  }));
  const snapshot={schema:'band-reference-freeze@1',manifestSHA256,materials,
    splitSHA256:pin(protocol.split),splitReasons,requested:39,
    companionOnly:manifest.sampling.fractionalPoints.map(p=>key(comparator,p.fractionalReciprocal)),
    targetRoles:'evaluation-only',scoreComputed:false,modelAdmissionCount:0};
  return { snapshot, manifest, locks, freezeSHA256:pin(snapshot) };
}

/** No prediction, residual or fitted shift is accepted while setting the comparison protocol. */
export function freezeBandReferenceProtocol(protocol,signal) {
  const { snapshot, freezeSHA256 }=prepare(protocol,signal);
  return { ...snapshot, freezeSHA256 };
}

/** Select the preregistered point identities only after validating the original pinned manifest bytes. */
export function selectPeriodicBandReferencePoints(input,signal) {
  stop(signal);
  inspectJson(input,limits);
  if (!exact(input,'manifestText,selection') || typeof input.manifestText!=='string' ||
      !exact(input.selection,'geometrySHA256,materialId,structureId')) fail();
  const manifest=readManifest(input.manifestText), selection=input.selection;
  const materialId=normalizePeriodicReferenceId(selection.materialId);
  if (materialId!==selection.materialId || !label(selection.structureId) || !hashOK(selection.geometrySHA256)) fail();
  const matches=manifest.cases.filter(row=>row.id===materialId);
  if (matches.length!==1) fail();
  const entry=matches[0], expectedGeometrySHA256=geometry(entry);
  if (entry.retainedStructureId!==selection.structureId || expectedGeometrySHA256!==selection.geometrySHA256) fail();
  const requests=manifest.sampling.fractionalPoints.map(({fractionalReciprocal})=>({
    requestId:materialId+'/8/'+fractionalReciprocal.map(axis=>8*axis).join(','),
    fractionalReciprocal
  }));
  if (requests.length!==13 || new Set(requests.map(row=>row.requestId)).size!==requests.length) fail();
  return {schema:'periodic-reference-point-selection@1',manifestSHA256,materialId,
    structureId:entry.retainedStructureId,geometrySHA256:expectedGeometrySHA256,requests,
    independentObservedEnergyCount:0,scoreComputed:false,comparisonEligible:false,
    disposition:'coordinate-identities-only; no independent observed energies are available for scoring'};
}

/** Read the exact preregistered JSON shard without opening a catalogue host. */
export function selectArchivedBandStudy(input,signal) {
  stop(signal);
  inspectJson(input,limits);
  if (!exact(input,'manifestText,structureText') || typeof input.structureText!=='string') fail();
  const manifest=readManifest(input.manifestText);
  const shardSHA256=digest(input.structureText);
  if (shardSHA256!==manifest.sourceRecords.retainedPackSHA256) fail('MANIFEST_MISMATCH');
  const rows=JSON.parse(input.structureText);
  const materials=manifest.cases.map(entry=>{
    stop(signal);
    const matches=rows.filter(row=>row.id===entry.retainedStructureId);
    if (matches.length!==1) fail('SOURCE_MISMATCH');
    const structure=matches[0];
    const source=structure.provenance.sources.find(row=>row.originalRecord===entry.id);
    if (!source || structure.kind!=='structure' || structure.lattice.unit!=='angstrom' ||
        structure.lattice.convention!==entry.retainedBasisConvention ||
        !structure.periodic.every(value=>value===true) || structure.periodic.length!==3) fail('SOURCE_MISMATCH');
    const geometrySHA256=geometry({retainedStructureId:structure.id,
      retainedLatticeAngstrom:structure.lattice.vectors,retainedSites:structure.sites.length});
    const selected=selectPeriodicBandReferencePoints({manifestText:input.manifestText,selection:{
      materialId:entry.id,structureId:structure.id,geometrySHA256}},signal);
    // Match the cell-comparison archive's listed field order and encoding.
    const retained={structureId:structure.id,periodic:structure.periodic,lattice:structure.lattice,
      sites:structure.sites.map(site=>{
        if (site.species.length!==1 || site.species[0].occupancy!==1) fail('SOURCE_MISMATCH');
        return {id:site.id,element:site.species[0].element,fractional:site.fractional};
      })};
    return {...selected,structureSHA256:pin(structure),phaseId:structure.phaseId,
      referenceSHA256:digest(JSON.stringify(retained)),
      orderedSitesSHA256:pin(structure.sites),lattice:structure.lattice,sites:structure.sites,
      source:{id:source.id,originalRecord:source.originalRecord,doi:source.doi,license:source.license}};
  });
  const requested=new Set(materials.flatMap(row=>row.requests.map(point=>point.requestId)));
  if (requested.size!==39) fail('SOURCE_MISMATCH');
  return {schema:'archived-band-study-selection@1',manifestSHA256,shardSHA256,materials,
    requested:requested.size,independentObservedEnergyCount:0,comparisonEligible:false,scoreComputed:false};
}

/** Select frozen k-point identities from one exact, reread retained source record. */
export async function selectRetainedPeriodicBandReferencePoints(input,signal) {
  stop(signal);
  inspectJson(input,limits);
  if (!exact(input,'expectedStructureSHA256,manifestText,materialId') ||
      typeof input.manifestText!=='string' || !hashOK(input.expectedStructureSHA256)) fail();
  const manifest=readManifest(input.manifestText);
  const materialId=normalizePeriodicReferenceId(input.materialId);
  if (materialId!==input.materialId) fail();
  const matches=manifest.cases.filter(row=>row.id===materialId);
  if (matches.length!==1) fail();
  const entry=matches[0];
  const {inspectRetainedStructure}=await import('./retained-structure-native.mjs');
  const retained=await inspectRetainedStructure({operation:'inspect',structureId:entry.retainedStructureId},signal);
  stop(signal);
  const structure=retained.structure;
  const sourceIds=(structure?.provenance?.sources??[]).map(source=>source.id);
  const exactSourceId=sourceIds.includes(materialId) || structure?.id?.endsWith(':'+materialId+':structure');
  const lattice=structure?.lattice?.vectors;
  if (structure?.id!==entry.retainedStructureId || !exactSourceId ||
      !Array.isArray(lattice) || canonical(lattice)!==canonical(entry.retainedLatticeAngstrom) ||
      !Array.isArray(structure.sites) || structure.sites.length!==entry.retainedSites ||
      retained.structureSHA256!==input.expectedStructureSHA256) fail('SOURCE_MISMATCH');
  const frozenGeometrySHA256=geometry({retainedStructureId:structure.id,
    retainedLatticeAngstrom:lattice,retainedSites:structure.sites.length});
  const selected=selectPeriodicBandReferencePoints({manifestText:input.manifestText,selection:{
    materialId,structureId:structure.id,geometrySHA256:frozenGeometrySHA256
  }},signal);
  const {geometrySHA256,...selection}=selected;
  return {...selection,schema:'retained-periodic-reference-point-selection@1',frozenGeometrySHA256,
    structureSHA256:retained.structureSHA256,sourcePack:retained.pack,
    requests:selected.requests.map(row=>({...row,fractionalReciprocal:[...row.fractionalReciprocal]}))};
}

function mapPoint(axes,source) {
  if (!coordinate(source)) fail();
  return axes.map(code=>{
    const x=Math.sign(code)*source[Math.abs(code)-1];
    return x===0.5 ? -0.5 : x===0 ? 0 : x;
  });
}

// Keep the two states at one occurrence. No interpolation or fit to the path.
function directSeparation(edge,lock,values) {
  const upper=values[edge.conductionMinimum.bandIndex-lock.firstBand];
  const lower=values[edge.valenceMaximum.bandIndex-lock.firstBand];
  const gap=upper-lower;
  if (!Number.isFinite(gap)) fail();
  return gap;
}

function edgeReasons(edge,lock,energies,id) {
  if (edge===null) return ['missing-independent-extrema'];
  if (!exact(edge,'conductionMinimum,directMinimum,searchEvidence,valenceMaximum') &&
      !exact(edge,'conductionMinimum,searchEvidence,valenceMaximum') &&
      !exact(edge,'conductionMinimum,valenceMaximum')) return ['invalid-edge-records'];
  const reasons=[];
  const search=edge.searchEvidence;
  const searchRows=new Map();
  if (!Array.isArray(search) || search.length<2) reasons.push('missing-extrema-search-evidence');
  else for (const row of search) {
    if (!exact(row,'bandEnergiesEV,fractionalReciprocal') || !coordinate(row.fractionalReciprocal) ||
        !Array.isArray(row.bandEnergiesEV) || row.bandEnergiesEV.length!==lock.lastBand-lock.firstBand+1 ||
        !row.bandEnergiesEV.every(Number.isFinite)) {
      reasons.push('invalid-extrema-search-point');
      continue;
    }
    const mapped=mapPoint(lock.axes,row.fractionalReciprocal);
    const requestId=key(id,mapped);
    if (searchRows.has(requestId)) {
      reasons.push('duplicate-extrema-search-point');
      continue;
    }
    searchRows.set(requestId,row.bandEnergiesEV);
    const observed=energies.get(requestId);
    if (observed && observed.some((value,index)=>value!==row.bandEnergiesEV[index]))
      reasons.push('search-state-order-conflict');
  }
  for (const [name,item] of Object.entries(edge)) {
    if (name==='searchEvidence' || name==='directMinimum') continue;
    if (!exact(item,'bandIndex,energyEV,fractionalReciprocal,spin') || !coordinate(item.fractionalReciprocal) ||
        !Number.isFinite(item.energyEV) || !Number.isSafeInteger(item.bandIndex) ||
        item.bandIndex<lock.firstBand || item.bandIndex>lock.lastBand || item.spin!==lock.spin) {
      reasons.push('invalid-'+name);
      continue;
    }
    const values=energies.get(key(id,mapPoint(lock.axes,item.fractionalReciprocal)));
    const index=item.bandIndex-lock.firstBand;
    if (values && values[index]!==item.energyEV) reasons.push('edge-array-conflict-'+name);
    const searched=searchRows.get(key(id,mapPoint(lock.axes,item.fractionalReciprocal)));
    if (!searched || searched[index]!==item.energyEV) reasons.push('edge-search-record-mismatch-'+name);
    // A fixed state axis can disprove a supplied bound without establishing
    // an extremum or its location from the finite sample.
    for (const sample of [...energies.values(),...searchRows.values()]) {
      if (name==='valenceMaximum' ? sample[index]>item.energyEV : sample[index]<item.energyEV) {
        reasons.push('edge-bound-conflict-'+name);
        break;
      }
    }
  }
  if (edge.valenceMaximum && edge.conductionMinimum &&
      edge.valenceMaximum.bandIndex >= edge.conductionMinimum.bandIndex)
    reasons.push('invalid-valence-conduction-order');
  if (!reasons.length && Object.hasOwn(edge,'directMinimum')) {
    const point=edge.directMinimum;
    if (!coordinate(point)) return ['invalid-direct-minimum'];
    const values=searchRows.get(key(id,mapPoint(lock.axes,point)));
    if (!values) return ['missing-direct-search-vector'];
    const declared=directSeparation(edge,lock,values);
    for (const row of [...energies.values(),...searchRows.values()]) {
      if (directSeparation(edge,lock,row)<declared) {
        reasons.push('direct-minimum-bound-conflict');
        break;
      }
    }
  }
  return reasons;
}

function inspectMaterial(item,observation,lock,splitReasons,points,wrongCommitment) {
  const reasons=[...splitReasons], vectors=new Map(), issues=new Map();
  if (wrongCommitment) reasons.push('freeze-digest-mismatch');
  if (!lock) reasons.push('missing-review-lock');
  if (!observation) reasons.push('missing-record');
  if (observation?.structureId!==item.structureId) reasons.push('unmatched-structure');
  if (observation?.functional!=='optB88-vdW') reasons.push('functional-mismatch');
  if (observation?.rightsStatus!=='verified') reasons.push('unverified-rights');
  if (observation?.transformStatus!=='verified') reasons.push('unverified-coordinate-map');
  if (lock && observation) {
    const states=observation.states;
    if (!exact(states,'bandOrderSHA256,energyReferenceId,energyUnit,fileSHA256,firstBand,lastBand,methodSHA256,sourceCellSHA256,spin,spinOrbit')) {
      reasons.push('missing-state-axis-declaration');
    } else {
      if (states.energyUnit!=='eV') reasons.push('energy-unit-mismatch');
      for (const field of Object.keys(states)) {
        if (field!=='energyUnit' && states[field]!==lock[field]) reasons.push(field+'-mismatch');
      }
    }
    if (observation.lockSHA256!==item.lockSHA256) reasons.push('method-state-or-reference-binding-mismatch');
    if (pin({pointEnergies:observation.pointEnergies,edgeEvidence:observation.edgeEvidence})!==lock.payloadSHA256)
      reasons.push('reference-payload-mismatch');
  }

  for (const record of observation?.pointEnergies ?? []) {
    if (!exact(record,'bandEnergiesEV,fractionalReciprocal') || !coordinate(record.fractionalReciprocal)) {
      reasons.push('invalid-point-coordinate-or-fields');
      continue;
    }
    const k=lock ? mapPoint(lock.axes,record.fractionalReciprocal) : record.fractionalReciprocal;
    const requestId=key(item.materialId,k);
    if (!item.requestIds.includes(requestId)) {
      reasons.push('outside-request-set');
      continue;
    }
    if (issues.has(requestId)) {
      issues.set(requestId,['duplicate-source-point']);
      vectors.delete(requestId);
      continue;
    }
    const labels=[];
    const values=record.bandEnergiesEV;
    if (!Array.isArray(values) || !values.length || !values.every(Number.isFinite))
      labels.push('invalid-state-values');
    else if (lock && values.length!==lock.lastBand-lock.firstBand+1) labels.push('band-window-size-mismatch');
    if (!labels.length) vectors.set(requestId,values);
    issues.set(requestId,labels);
  }
  if (lock && observation) reasons.push(...edgeReasons(observation.edgeEvidence,lock,vectors,item.materialId));
  else reasons.push('unverified-extrema');
  const rows=points.map(({fractionalReciprocal},i)=>{
    const requestId=item.requestIds[i], values=vectors.get(requestId);
    const local=issues.get(requestId) ?? [observation?.scalarGapEV!=null?'scalar-only':'missing-point-array'];
    const exclusions=[...new Set([...reasons,...local])];
    return { requestId, fractionalReciprocal:[...fractionalReciprocal], observedStateCount:values?.length??0,
      exclusions, status:exclusions.length?'withheld':'supplied-for-review' };
  });
  const reviewable=rows.filter(r=>!r.exclusions.length).length;
  return { ...item, requested:rows.length, observedPoints:vectors.size, reviewable, withheld:rows.length-reviewable,
    reasons:[...new Set(reasons)], status:reviewable===rows.length?'supplied-for-review':'withheld',rows };
}

// Both wire formats use the same row schema. Changing just the envelope
// cannot separate a fitted energy table from the study that consumes it.
function matchesEnergyTable(files, rows) {
  return files.has(pin(rows)) || files.has(pin({pointEnergies:rows})) || files.has(pin({points:rows}));
}

/** Verify the same frozen point and state identities before a separate future evaluator can see them. */
export function preflightBandReference(input,signal) {
  stop(signal);
  inspectJson(input,{...limits,maxDepth:16});
  if (!exact(input,'expectedFreezeSHA256,observations,protocol') || !hashOK(input.expectedFreezeSHA256) ||
      !Array.isArray(input.observations) || input.observations.length>4) fail();
  const { snapshot, manifest, locks, freezeSHA256 }=prepare(input.protocol,signal);
  const found=new Map();
  for (const record of input.observations) {
    const materialId=normalizePeriodicReferenceId(record?.materialId);
    if ((!snapshot.materials.some(m=>m.materialId===materialId) && materialId!==comparator) || found.has(materialId) ||
        !exact(record,record.lockSHA256===undefined?'edgeEvidence,functional,materialId,pointEnergies,rightsStatus,scalarGapEV,structureId,transformStatus':
          'edgeEvidence,functional,lockSHA256,materialId,pointEnergies,rightsStatus,scalarGapEV,states,structureId,transformStatus') ||
        !Array.isArray(record.pointEnergies) || record.pointEnergies.length>128 ||
        (record.scalarGapEV!==null && !Number.isFinite(record.scalarGapEV))) fail();
    found.set(materialId,record);
  }
  // A lock pins the combined payload. Check standalone energy tables only
  // after that payload is available and matches the original commitment.
  const splitReasons=[...snapshot.splitReasons];
  const trainingFiles=new Set(input.protocol.split?.records.map(record=>record.fileSHA256));
  for (const [id,lock] of locks) {
    const observation=found.get(id);
    if (!trainingFiles.size || !observation?.pointEnergies.length) continue;
    const {pointEnergies,edgeEvidence}=observation;
    if (pin({pointEnergies,edgeEvidence})!==lock.payloadSHA256) continue;
    if (matchesEnergyTable(trainingFiles,pointEnergies)) {
      splitReasons.push('held-out-energy-table-leak');
      break;
    }
    if (!pointEnergies.every(row=>exact(row,'bandEnergiesEV,fractionalReciprocal') &&
        coordinate(row.fractionalReciprocal))) continue;
    const retained=pointEnergies.map(row=>({...row,
      fractionalReciprocal:mapPoint(lock.axes,row.fractionalReciprocal)}));
    if (matchesEnergyTable(trainingFiles,retained)) {
      splitReasons.push('held-out-energy-table-leak');
      break;
    }
  }
  const wrongCommitment=input.expectedFreezeSHA256!==freezeSHA256;
  const points=manifest.sampling.fractionalPoints;
  const materials=snapshot.materials.map(item=>{
    stop(signal);
    return inspectMaterial(item,found.get(item.materialId),locks.get(item.materialId),splitReasons,points,wrongCommitment);
  });
  const companion=found.get(comparator);
  return { schema:'band-reference-preflight@1',freezeSHA256,expectedFreezeSHA256:input.expectedFreezeSHA256,
    commitmentMatches:!wrongCommitment,materials,requested:39,
    observedPoints:materials.reduce((n,m)=>n+m.observedPoints,0),
    reviewable:materials.reduce((n,m)=>n+m.reviewable,0),
    withheld:materials.reduce((n,m)=>n+m.withheld,0),
    comparisonEligible:false,
    comparisonEligibilityReasons:['prediction-records-not-submitted','independent-search-provenance-unverified'],
    comparator:{materialId:comparator,received:Boolean(companion),requested:13,includedInStudy:false,
      rows:snapshot.companionOnly.map((requestId,i)=>({requestId,fractionalReciprocal:points[i].fractionalReciprocal,
        status:'withheld',exclusions:['different-record-outside-frozen-study']}))},
    scoreComputed:false,modelAdmissionCount:0,sourceVerified:false,alignmentFit:false,independentValidation:false };
}

// Predictions are expressed in the retained reciprocal frame. Only the
// reference file needs its preregistered signed axis permutation applied.
function errorSummary(errors) {
  if (!errors.length) return null;
  const scale=errors.reduce((largest,e)=>Math.max(largest,Math.abs(e)),0);
  if (!scale) return {states:errors.length,signedMeanEV:0,maeEV:0,rmseEV:0,maxAbsoluteEV:0};
  let sum=0,absolute=0,squares=0;
  for (const error of errors) {
    const ratio=error/scale;
    sum+=ratio;
    absolute+=Math.abs(ratio);
    squares+=ratio*ratio;
  }
  return {states:errors.length,signedMeanEV:scale*(sum/errors.length),maeEV:scale*(absolute/errors.length),
    rmseEV:scale*Math.sqrt(squares/errors.length),maxAbsoluteEV:scale};
}

const residualLimitMetrics=Object.freeze([
  ['absoluteSignedMeanEV','signedMeanEV',value=>Math.abs(value)],
  ['maeEV','maeEV',value=>value],
  ['rmseEV','rmseEV',value=>value],
  ['maxAbsoluteEV','maxAbsoluteEV',value=>value]
]);
const frozenResidualLimits=lock=>lock ? Object.fromEntries(residualLimitMetrics.map(([limit])=>
  [limit,lock.tolerances[limit]])) : null;
function withinFrozenResidualLimits(statistics,lock,paired,requested) {
  if (!statistics || !lock || paired!==13 || requested!==13) return null;
  return residualLimitMetrics.map(([limit,metric,normalize])=>
    normalize(statistics[metric])<=lock.tolerances[limit]);
}

// Only the reference uses the signed source axes. Search vectors from a
// prediction already use the retained reciprocal frame, like its point rows.
function compareDeclaredEdges(candidate,source,lock,predicted,complete) {
  const supplied=candidate.edgeEvidence;
  const reasons=edgeReasons(supplied,{...lock,axes:[1,2,3]},predicted,candidate.materialId);
  if (!complete) reasons.push('incomplete-point-pairing');
  const withheld=()=>({status:'withheld',reasons:[...new Set(reasons)]});
  if (reasons.length) return withheld();

  const reference=source.edgeEvidence;
  const locations={};
  function compareLocation(actual,proposed) {
    const target=mapPoint(lock.axes,actual);
    const offsets=target.map((x,i)=>{
      const delta=Math.abs(x-proposed[i]);
      return Math.min(delta,1-delta);
    });
    const maximum=Math.max(...offsets);
    return {absoluteFractionalOffsets:offsets,maximumOffset:maximum,
      withinFrozenLimit:maximum<=lock.tolerances.edgeLocationFractional};
  }
  for (const name of ['valenceMaximum','conductionMinimum']) {
    const actual=reference[name], proposed=supplied[name];
    if (proposed.bandIndex!==actual.bandIndex) {
      reasons.push('different-edge-state-'+name);
      continue;
    }
    locations[name]={bandIndex:actual.bandIndex,
      ...compareLocation(actual.fractionalReciprocal,proposed.fractionalReciprocal)};
  }
  if (reasons.length) return withheld();
  function compareGap(gap,limitEV) {
    const referenceEV=gap(reference), candidateEV=gap(supplied), errorEV=candidateEV-referenceEV;
    if (![referenceEV,candidateEV,errorEV].every(Number.isFinite)) fail();
    return {referenceEV,candidateEV,errorEV,limitEV,withinFrozenLimit:Math.abs(errorEV)<=limitEV};
  }
  let directGap;
  if (reference.directMinimum && supplied.directMinimum) {
    const gap=edge=>{
      const row=edge.searchEvidence.find(sample=>sample.fractionalReciprocal.every((x,i)=>x===edge.directMinimum[i]));
      return directSeparation(edge,lock,row.bandEnergiesEV);
    };
    directGap=compareGap(gap,lock.tolerances.directGapEV);
    locations.directMinimum=compareLocation(reference.directMinimum,supplied.directMinimum);
  } else if (reference.directMinimum || supplied.directMinimum) {
    directGap={status:'withheld',reason:reference.directMinimum?'missing-candidate-direct-minimum':'missing-reference-direct-minimum'};
  }
  return {status:'declared-only',locations,locationLimitFractional:lock.tolerances.edgeLocationFractional,
    indirectGap:compareGap(edge=>edge.conductionMinimum.energyEV-edge.valenceMaximum.energyEV,
      lock.tolerances.indirectGapEV),
    ...(directGap ? {directGap} : {}),
    independentSearchVerified:false};
}

/** Descriptive residuals for submitted records, without scientific admission. */
export function compareBandDeclarations(input,signal) {
  stop(signal);
  inspectJson(input,{...limits,maxDepth:18});
  if (!exact(input,'expectedPredictionsSHA256,predictions,reference,runSHA256') || !hashOK(input.runSHA256) ||
      !hashOK(input.expectedPredictionsSHA256) ||
      !Array.isArray(input.predictions) || input.predictions.length>3) fail();
  const {reference,runSHA256}=input;
  const report=preflightBandReference(reference,signal);
  if (!report.commitmentMatches) fail('MANIFEST_MISMATCH');
  const predictionsSHA256=pin(input.predictions);
  if (predictionsSHA256!==input.expectedPredictionsSHA256) fail('MANIFEST_MISMATCH');
  const predictions=new Map();
  const files=new Set(reference.protocol.locks.flatMap(lock=>[lock.fileSHA256,lock.payloadSHA256]));
  for (const row of reference.protocol.split?.records ?? []) files.add(row.fileSHA256);
  if (input.predictions.length && files.has(predictionsSHA256)) fail();
  for (const record of input.predictions) {
    const fields=Object.hasOwn(record??{},'edgeEvidence')
      ? 'edgeEvidence,fileSHA256,lockSHA256,materialId,points,runSHA256,states'
      : 'fileSHA256,lockSHA256,materialId,points,runSHA256,states';
    if (!exact(record,fields) ||
        !hashOK(record.fileSHA256) || files.has(record.fileSHA256) ||
        record.runSHA256!==runSHA256 ||
        !Array.isArray(record.points) || predictions.has(record.materialId) ||
        !report.materials.some(m=>m.materialId===record.materialId && m.lockSHA256 && m.lockSHA256===record.lockSHA256))
      fail();
    if (files.has(pin(record)) || matchesEnergyTable(files,record.points)) fail();
    files.add(record.fileSHA256);
    predictions.set(record.materialId,record);
  }
  const all=[];
  const materials=report.materials.map(item=>{
    stop(signal);
    const candidate=predictions.get(item.materialId);
    const lock=reference.protocol.locks.find(l=>normalizePeriodicReferenceId(l.materialId)===item.materialId);
    const source=reference.observations.find(o=>normalizePeriodicReferenceId(o.materialId)===item.materialId);
    const actual=new Map(), predicted=new Map(), errors=[];
    const bands=lock ? Array.from({length:lock.lastBand-lock.firstBand+1},()=>[]) : [];
    if (candidate) {
      const states={geometrySHA256:item.geometrySHA256,bandOrderSHA256:lock.bandOrderSHA256,
        functional:lock.functional,orderedSitesSHA256:lock.orderedSitesSHA256,alignment:lock.alignment,
        energyReferenceId:lock.energyReferenceId,energyUnit:'eV',spin:lock.spin,spinOrbit:lock.spinOrbit,
        firstBand:lock.firstBand,lastBand:lock.lastBand,coordinateConvention:'retained-fractional-includes-2pi'};
      if (pin(candidate.states)!==pin(states)) fail();
      for (const point of candidate.points) {
        if (!exact(point,'bandEnergiesEV,fractionalReciprocal') || !coordinate(point.fractionalReciprocal) ||
            !Array.isArray(point.bandEnergiesEV) || point.bandEnergiesEV.length!==lock.lastBand-lock.firstBand+1 ||
            !point.bandEnergiesEV.every(Number.isFinite)) fail();
        const id=key(item.materialId,point.fractionalReciprocal);
        if (!item.requestIds.includes(id) || predicted.has(id)) fail();
        predicted.set(id,point.bandEnergiesEV);
      }
      if (item.reviewable) {
        for (const point of source.pointEnergies)
          actual.set(key(item.materialId,mapPoint(lock.axes,point.fractionalReciprocal)),point.bandEnergiesEV);
      }
    }
    const rows=item.rows.map(row=>{
      const values=predicted.get(row.requestId);
      const exclusions=[...row.exclusions];
      if (!values) exclusions.push('missing-prediction');
      if (exclusions.length) return {...row,exclusions,status:'withheld',errorsEV:null};
      const referenceValues=actual.get(row.requestId);
      const errorsEV=values.map((v,i)=>v-referenceValues[i]);
      if (!errorsEV.every(Number.isFinite)) fail();
      errorsEV.forEach((error,i)=>bands[i].push(error));
      errors.push(...errorsEV);
      all.push(...errorsEV);
      return {...row,status:'paired-declarations',errorsEV};
    });
    const paired=rows.filter(r=>r.errorsEV!==null).length;
    const statistics=errorSummary(errors);
    const complete=paired===rows.length && rows.length===13;
    return {materialId:item.materialId,lockSHA256:item.lockSHA256,fileSHA256:candidate?.fileSHA256 ?? null,
      spin:lock?.spin ?? null,spinOrbit:lock?.spinOrbit ?? null,sourceFunctional:lock?.functional ?? null,
      requested:rows.length,paired,withheld:rows.length-paired,
      pairing:{requested:rows.length,paired,withheld:rows.length-paired,complete},
      statistics,
      ...(candidate && Object.hasOwn(candidate,'edgeEvidence')
        ? {edgeComparison:compareDeclaredEdges(candidate,source,lock,predicted,complete)} : {}),
      frozenResidualLimitsEV:frozenResidualLimits(lock),
      descriptiveWithinFrozenLimits:withinFrozenResidualLimits(statistics,lock,paired,rows.length),
      byBand:bands.map((values,i)=>{
        const bandStatistics=errorSummary(values), bandPaired=values.length;
        return {bandIndex:lock.firstBand+i,
          pairing:{requested:rows.length,paired:bandPaired,withheld:rows.length-bandPaired,
            complete:bandPaired===rows.length && rows.length===13},
          statistics:bandStatistics,
          descriptiveWithinFrozenLimits:withinFrozenResidualLimits(bandStatistics,lock,bandPaired,rows.length)};
      }),rows};
  });
  const paired=materials.reduce((n,item)=>n+item.paired,0);
  const channels=new Set(materials.filter(m=>m.paired).map(m=>pin([m.spin,m.spinOrbit,m.sourceFunctional])));
  return {schema:'band-declaration-residuals@1',freezeSHA256:report.freezeSHA256,runSHA256,
    predictionsSHA256,requested:report.requested,paired,withheld:report.requested-paired,
    residualMetricOrder:residualLimitMetrics.map(([limit])=>limit),materials,
    pooledByState:channels.size===1 ? errorSummary(all) : null,
    poolingGap:channels.size>1?'incompatible-spin-or-method':channels.size===0?'no-paired-states':null,
    comparisonEligible:false,modelAdmissionCount:0,
    independentValidation:false,sourceVerified:false,methodVerified:false,qualificationVerified:false,alignmentFit:false,
    scope:'Declared values only. Run provenance, independent search and physical comparability remain unverified.'};
}

export async function dispatchPeriodicBandReferenceAgent(text,signal) {
  let requestId='invalid-request';
  try {
    stop(signal);
    if (typeof text!=='string' || new TextEncoder().encode(text).length>limits.maxBytes) fail('RESOURCE_LIMIT');
    const command=JSON.parse(text);
    inspectJson(command,{...limits,maxDepth:18,maxNodes:50020});
    if (!exact(command,'arguments,method,protocolVersion,requestId') || command.protocolVersion!==1 ||
        command.method!==method || !label(command.requestId) || !Array.isArray(command.arguments) ||
        command.arguments.length!==1) fail();
    requestId=command.requestId;
    const arg=command.arguments[0];
    const value=arg?.operation==='freeze' && exact(arg,'operation,protocol') ?
      freezeBandReferenceProtocol(arg.protocol,signal) :
      arg?.operation==='preflight' && exact(arg,'operation,request') ? preflightBandReference(arg.request,signal) :
      arg?.operation==='compare-declarations' && exact(arg,'operation,request') ? compareBandDeclarations(arg.request,signal) :
      arg?.operation==='select' && exact(arg,'manifestText,operation,selection') ?
        selectPeriodicBandReferencePoints({manifestText:arg.manifestText,selection:arg.selection},signal) :
      arg?.operation==='select-archive' && exact(arg,'manifestText,operation,structureText') ?
        selectArchivedBandStudy({manifestText:arg.manifestText,structureText:arg.structureText},signal) :
      arg?.operation==='select-retained' && exact(arg,'expectedStructureSHA256,manifestText,materialId,operation') ?
        await selectRetainedPeriodicBandReferencePoints({manifestText:arg.manifestText,materialId:arg.materialId,
          expectedStructureSHA256:arg.expectedStructureSHA256},signal) : fail();
    const response=JSON.stringify({protocolVersion:1,requestId,method,ok:true,value});
    if (new TextEncoder().encode(response).length>131072) fail('RESOURCE_LIMIT');
    return response;
  } catch (err) {
    const code=['RESOURCE_LIMIT','CANCELLED','MANIFEST_MISMATCH','INVALID_LOCK','REUSED_REFERENCE_FILE'].includes(err?.code) ?
      err.code : 'VALIDATION_FAILED';
    return JSON.stringify({protocolVersion:1,requestId,method,ok:false,
      error:{code,message:'Reference preflight unavailable.',diagnostics:[]}});
  }
}
