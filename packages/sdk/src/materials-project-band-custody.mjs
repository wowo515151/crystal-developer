import { inspectMaterialsProjectBands } from './materials-project-bands.mjs';
import { reviewProjectionOrder, compareMappedProjections, selectedTable } from './materials-project-projection-order.mjs';
import { inspectJson } from '../../contracts/src/json.ts';
import { object, parseJSON } from '../../imports/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';

const limits={maxBytes:1048576,maxDepth:14,maxNodes:50000,maxArrayLength:1024,maxProperties:64};
const fail=(code='VALIDATION_FAILED')=>{throw Object.assign(Error('Offline band custody rejected.'),{code});};
function snapshot(value,keys) {
  inspectJson(value,limits);
  if(!value||typeof value!=='object'||Array.isArray(value)) fail();
  const allowed=new Set(keys), descriptors=Object.getOwnPropertyDescriptors(value);
  if(Object.keys(descriptors).some(key=>!allowed.has(key))) fail();
  return JSON.parse(JSON.stringify(value));
}
function text(value) { if(typeof value!=='string') fail(); if(new TextEncoder().encode(value).byteLength>1048576) fail('RESOURCE_LIMIT'); if(!value.trim()) fail(); return value; }
const errorCode=error=>['CANCELLED','RESOURCE_LIMIT','STALE_SELECTION','UNSUPPORTED_SPIN'].includes(error?.code)
  ? error.code:'VALIDATION_FAILED';

// Records are opaque exact UTF-8 text. Their contents and locations are never returned.
export async function inspectMaterialsProjectBandsWithCustody(request,signal) {
  return (await inspectWithPoint(request,signal)).receipt;
}

// The cropped projection tensor cannot exclude an omitted third band. Compare
// every retained energy at this occurrence to the independently pinned column.
function reviewBandColumn(input,reading,declared) {
  const column=object(input,['bandCount','energiesEV','energyZero']);
  if(!Number.isSafeInteger(column.bandCount) || column.bandCount<2 || column.bandCount>1024 ||
    !Array.isArray(column.energiesEV) || column.energiesEV.length!==column.bandCount ||
    !column.energiesEV.every(Number.isFinite)) fail();
  const slice=parseJSON(reading.sourceText);
  const point=slice.sourceIndices.kpoints.indexOf(declared.kIndex);
  const channel=declared.spin==='down'?'-1':'1';
  if(column.energyZero!==reading.point.energyZero || point<0 ||
    slice.sourceIndices.bands.some((id,i)=>column.energiesEV[id]!==slice.bands[channel][i][point]))
    fail('STALE_SELECTION');
  const members=new Set();
  for(const member of declared.members) {
    if(column.energiesEV[member.bandIndex]!==member.energyEV) fail('STALE_SELECTION');
    members.add(member.bandIndex);
  }
  const {intervalEV:[minEV,maxEV],toleranceEV}=reading.groupReview;
  const nearby=column.energiesEV.filter((energy,index)=>!members.has(index) &&
    energy>=minEV-toleranceEV && energy<=maxEV+toleranceEV).length;
  return {checked:column.bandCount,nearby};
}

function compareTaskGroup(record,reading) {
  const {declared,groupReview}=reading;
  if(record===undefined) return declared ? {status:'missing-independent-record'} : undefined;
  const group=object(record,['spin','kIndex','siteIndex','orbitalIndex','members','bandColumn'],['bandColumn']);
  const stale=()=>{throw Object.assign(Error(),{code:'STALE_SELECTION'});};
  if(!declared || ['spin','kIndex','siteIndex','orbitalIndex'].some(key=>group[key]!==declared[key])) stale();
  if(!Array.isArray(group.members) || group.members.length!==declared.multiplicity) stale();
  const remaining=new Map(declared.members.map(member=>[member.bandIndex,member]));
  for(const entry of group.members) {
    const member=object(entry,['bandIndex','energyEV','rawValue']);
    const expected=remaining.get(member.bandIndex);
    if(!expected || expected.energyEV!==member.energyEV || expected.rawValue!==member.rawValue) stale();
    remaining.delete(member.bandIndex);
  }
  if(remaining.size) stale();
  const column=group.bandColumn===undefined ? null : reviewBandColumn(group.bandColumn,reading,declared);
  const matched=groupReview.status==='declared-group-only' && !column?.nearby;
  return {status:matched?'matched-declaration':'withheld',compared:group.members.length,
    ...(column ? {column} : {})};
}

// Compare a saved electronic-structure response independently of the slice.
// Only the top-level band task is in scope. Never substitute the DOS task.
export async function compareElectronicStructureProperty(request,digest,routeText,signal) {
  const {reading,evidence}=await readPinnedProperty(request,digest,routeText,signal);
  const page=object(evidence,['data','meta'],['meta']);
  if(!Array.isArray(page.data)||page.data.length!==1) fail();
  if(page.meta!==undefined) {
    if(!page.meta || typeof page.meta!=='object' || Array.isArray(page.meta)) fail();
    if(Object.hasOwn(page.meta,'total_doc') && page.meta.total_doc!==1) fail();
  }
  const property=object(page.data[0],['material_id','task_id']);
  const result=compareRow(reading);
  if(property.material_id!==result.receipt.identity.materialId ||
    property.task_id!==result.receipt.identity.taskId) fail('STALE_SELECTION');
  return {...result,taskRoute:{status:'matched-identifiers',sha256:digest}};
}

async function readPinnedProperty(request,digest,routeText,signal) {
  if(signal?.aborted) fail('CANCELLED');
  if(typeof digest!=='string'||!/^[a-f0-9]{64}$/.test(digest)) fail();
  const [pinned,reading]=await Promise.all([
    sha256Text(text(routeText)),inspectWithPoint(request,signal)
  ]);
  if(pinned!==digest) fail('STALE_SELECTION');
  if(signal?.aborted) fail('CANCELLED');
  return {reading,evidence:parseJSON(routeText)};
}

export async function compareMaterialsProjectTaskRoute(request,digest,routeText,signal) {
  const {reading,evidence:record}=await readPinnedProperty(request,digest,routeText,signal);
  const stale=()=>fail('STALE_SELECTION');
  const evidence=object(record,['schema','release','collection','sampling','bandProperty','sourceGroup'],['sourceGroup']);
  if(evidence.schema!=='mp-band-task-route@1') fail();
  const property=object(evidence.bandProperty,['material_id','task_id']);
  const result=compareRow(reading);
  const row=parseJSON(reading.sourceRecordText);
  if(property.material_id!==row.materialId || property.task_id!==row.taskId ||
    evidence.sampling!==row.point.sampling || evidence.collection!==row.collection ||
    evidence.release!==row.release) stale();
  const group=compareTaskGroup(evidence.sourceGroup,reading);
  return {...result,taskRoute:{status:'matched',sha256:digest,sampling:evidence.sampling,
    ...(group ? {group} : {})}};
}

export async function compareMaterialsProjectSourceRow(request,signal) {
  return compareRow(await inspectWithPoint(request,signal));
}

// Index the original table directly, without reconstructing it from slice labels.
function compareRow(reading) {
  const {receipt,point,checks,definition,sourceRecordText,sourceText}=reading;
  if(!point) fail('STALE_SELECTION');
  const row=object(parseJSON(sourceRecordText),['schema','release','collection','materialId','taskId',
    'structureSHA256','methodSHA256','coordinateConvention','energyUnit','point','projection']);
  if(row.schema!=='mp-calculation-row@1' || !['release','collection'].every(key=>
    typeof row[key]==='string' && row[key].trim() && row[key].length<=160) ||
    row.coordinateConvention!=='fractional-reciprocal-includes-2pi' || row.energyUnit!=='eV') fail();
  const original=object(row.point,['spin','sampling','bandIndex','kIndex','kFractional','energyEV','energyZero']);
  if(['materialId','taskId','structureSHA256'].some(key=>row[key]!==receipt.identity[key]) ||
    row.methodSHA256!==receipt.custody.methodSHA256 ||
    ['spin','sampling','bandIndex','kIndex','energyEV','energyZero'].some(key=>original[key]!==point[key]) ||
    !Array.isArray(original.kFractional) || original.kFractional.length!==3 ||
    original.kFractional.some((value,i)=>value!==point.kFractional[i])) fail('STALE_SELECTION');

  let compared=0, mappedWeights=0;
  if(row.projection!==null) {
    const {siteIds,orbitals,weights,projectorDefinition}=object(row.projection,
      ['siteIds','orbitals','weights','projectorDefinition']);
    const axis=(items,max)=>Array.isArray(items) && items.length>0 && items.length<=max &&
      new Set(items).size===items.length && items.every(item=>typeof item==='string' && item.trim() && item.length<=160);
    if(!axis(siteIds,1024) || !axis(orbitals,32) || !Array.isArray(weights) ||
      weights.length!==orbitals.length || !weights.every(values=>Array.isArray(values) &&
        values.length===siteIds.length && values.every(Number.isFinite)) ||
      typeof projectorDefinition!=='string' || !projectorDefinition.trim() || projectorDefinition.length>512) fail();
    // Check the whole exported axis even when both witnesses use one orbital.
    // Use the pinned snapshot, never a second read of the caller's request.
    const slice=parseJSON(sourceText);
    if(slice.siteIds.some((id,i)=>siteIds[slice.sourceIndices.sites[i]]!==id) ||
      slice.orbitals?.some((name,i)=>orbitals[slice.sourceIndices.orbitals[i]]!==name))
      fail('STALE_SELECTION');
    if(checks) {
      if(projectorDefinition!==definition) fail('STALE_SELECTION');
      // A witness can distinguish axis order without covering every orbital.
      // Compare only this spin, band and path occurrence against the retained row.
      const table=selectedTable(slice,receipt.selection);
      for(const [o,orbital] of slice.sourceIndices.orbitals.entries()) {
        for(const [s,site] of slice.sourceIndices.sites.entries()) {
          if(table[o][s]!==weights[orbital][site]) fail('STALE_SELECTION');
          mappedWeights++;
        }
      }
      for(const check of checks) {
        const {sourceSiteIndex:site,sourceOrbitalIndex:orbital}=check;
        if(siteIds[site]!==check.siteId || orbitals[orbital]!==check.orbital ||
          weights[orbital][site]!==check.rawValue) fail('STALE_SELECTION');
        compared++;
      }
    }
  } else if(checks) fail('STALE_SELECTION');
  const projection=compared?'matched':row.projection===null?'absent-in-record':'omitted-from-slice';
  return Object.freeze({receipt,sourceRow:Object.freeze({point:'matched',projection,compared,mappedWeights})});
}

async function inspectWithPoint(request,signal) {
  if(signal?.aborted) fail('CANCELLED');
  const input=snapshot(request,['expected','selection','sourceText','sourceRecordText','methodRecordText','rightsRecordText']);
  const expected=snapshot(input.expected,['materialId','taskId','structureSHA256','exportSHA256','sourceSHA256','methodSHA256','rightsSHA256','sourcePoint','sourceChecks','sourceGroup','projectorDefinition','inspectionSHA256']);
  const sourceText=text(input.sourceText), sourceRecordText=text(input.sourceRecordText),
    methodRecordText=text(input.methodRecordText), rightsRecordText=text(input.rightsRecordText);
  const pins={sourceSHA256:await sha256Text(sourceRecordText),methodSHA256:await sha256Text(methodRecordText),rightsSHA256:await sha256Text(rightsRecordText)};
  if(signal?.aborted) fail('CANCELLED');
  for(const key of Object.keys(pins)) if(expected[key]!==pins[key]) fail('STALE_SELECTION');
  const inspected=await inspectMaterialsProjectBands({expected,selection:snapshot(input.selection,['spin','bandIndex','kIndex','siteId','orbital']),sourceText},signal);
  if(signal?.aborted) fail('CANCELLED');
  const fullRaw=inspected.projection!==null;
  if(fullRaw && (!inspected.sourcePosition || !inspected.matchedSourcePoint || inspected.matchedSourceChecks?.length!==2 ||
      inspected.matchedProjectorDefinition!==true)) fail('STALE_SELECTION');
  if (fullRaw && reviewProjectionOrder(inspected, sourceText) === 'ambiguous-square') fail();
  const receipt=Object.freeze({schema:'mp-band-custody-receipt@1',status:fullRaw?'full-raw-control':'energy-only',
    identity:Object.freeze({materialId:inspected.identity.materialId,taskId:inspected.identity.taskId,
      structureSHA256:inspected.identity.structureSHA256}),selection:Object.freeze({...inspected.selection}),
    sourcePosition:inspected.sourcePosition?Object.freeze({spin:inspected.sourcePosition.spin,
      bandIndex:inspected.sourcePosition.bandIndex,kIndex:inspected.sourcePosition.kIndex}):null,
    exportSHA256:inspected.exportSHA256,inspectionSHA256:inspected.inspectionSHA256,
    originalPoint:inspected.matchedSourcePoint?'matched':'unavailable-not-supplied',
    ...(inspected.sourceGroup ? { groupReview:inspected.sourceGroup.status } : {}),
    sourceVerified:false,rightsVerified:false,modelAdmissionCount:0,
    custody:Object.freeze(pins),projection:fullRaw?'verified-two-mapped-entries-and-definition':'unavailable-not-supplied'});
  return {receipt,sourceRecordText,sourceText,declared:expected.sourceGroup,groupReview:inspected.sourceGroup,
    point:inspected.matchedSourcePoint,checks:inspected.matchedSourceChecks,
    definition:inspected.identity.projectorDefinition};
}

function compareProjectionClaims([a,b]) {
  if(!a.checks || !b.checks) return null;
  if(a.receipt.custody.methodSHA256!==b.receipt.custody.methodSHA256)
    return {status:'different-method',compared:0,conflicts:0};
  if(a.definition!==b.definition) return {status:'different-projector',compared:0,conflicts:0};
  return compareMappedProjections(
    {sourceText:a.sourceText,selection:a.receipt.selection},
    {sourceText:b.sourceText,selection:b.receipt.selection}
  );
}

function comparePointClaims([a,b]) {
  const conflicts=['sampling','energyZero','energyEV'].filter(key=>a[key]!==b[key]);
  if(a.kFractional.some((value,index)=>value!==b.kFractional[index])) conflicts.push('kFractional');
  return {status:conflicts.length?'conflict':'consistent',conflicts};
}

function sameMappedOccurrence(a,b) {
  if(a.originalPoint!=='matched'||b.originalPoint!=='matched'||!a.sourcePosition||!b.sourcePosition) return null;
  return a.custody.sourceSHA256===b.custody.sourceSHA256&&
    a.identity.materialId===b.identity.materialId&&a.identity.taskId===b.identity.taskId&&
    a.identity.structureSHA256===b.identity.structureSHA256&&
    a.sourcePosition.spin===b.sourcePosition.spin&&
    a.sourcePosition.bandIndex===b.sourcePosition.bandIndex&&
    a.sourcePosition.kIndex===b.sourcePosition.kIndex;
}

function reuseFor(phases) {
  const reuse={source:null,structure:null,sameInspection:null,sameSelection:null,sameMappedOccurrence:null};
  const [a,b]=phases;
  if(a.status!=='inspected'||b.status!=='inspected') return reuse;
  reuse.source=a.value.custody.sourceSHA256===b.value.custody.sourceSHA256;
  reuse.structure=a.value.identity.structureSHA256===b.value.identity.structureSHA256;
  reuse.sameInspection=a.value.inspectionSHA256===b.value.inspectionSHA256;
  reuse.sameSelection=['spin','bandIndex','kIndex','siteId','orbital'].every(
    key=>a.value.selection[key]===b.value.selection[key]);
  reuse.sameMappedOccurrence=sameMappedOccurrence(a.value,b.value);
  return reuse;
}

// Snapshot both raw requests before either asynchronous digest. This API accepts
// inputs, never caller-created custody receipts, and is shared by SDK and CLI.
export async function inspectMaterialsProjectBandCustodyPair(requests,signal) {
  if(!Array.isArray(requests)||requests.length!==2) fail();
  const pending=[];
  for(let index=0;index<2;index++) {
    if(signal?.aborted) { pending.push({cancelled:true}); continue; }
    try {
      const phase=Object.getOwnPropertyDescriptor(requests,String(index));
      if(!phase||!('value' in phase)) fail();
      const value=phase.value;
      if(value&&typeof value==='object'&&!Array.isArray(value)) {
        const failure=Object.getOwnPropertyDescriptor(value,'readFailure');
        if(failure) {
          if(!('value' in failure)||Reflect.ownKeys(value).length!==1) fail();
          pending.push({error:errorCode({code:failure.value})});
          continue;
        }
      }
      pending.push({request:snapshot(value,['expected','selection','sourceText','sourceRecordText','methodRecordText','rightsRecordText'])});
    } catch(error) { pending.push({error:errorCode(error)}); }
  }
  const phases=[], readings=[];
  for(const phase of pending) {
    if(signal?.aborted||phase.cancelled) { phases.push({status:'unavailable',code:'CANCELLED'}); continue; }
    if(phase.error) { phases.push({status:'unavailable',code:phase.error}); continue; }
    try {
      const reading=await inspectWithPoint(phase.request,signal);
      phases.push({status:'inspected',value:reading.receipt});
      readings.push(reading);
    }
    catch(error) { phases.push({status:'unavailable',code:signal?.aborted?'CANCELLED':errorCode(error)}); }
  }
  const reuse=reuseFor(phases);
  const pointAgreement=reuse.sameMappedOccurrence===true ? comparePointClaims(readings.map(row=>row.point)) : null;
  const projectionAgreement=pointAgreement?.status==='consistent' ? compareProjectionClaims(readings) : null;
  return {phases,reuse,pointAgreement,projectionAgreement};
}
