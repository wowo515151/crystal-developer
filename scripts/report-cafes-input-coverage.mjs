// Offline comparison of stored inputs only. No browser, external service or field evaluator.
import { createHash } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { listNativeCafesCatalogue, listNativeCafesOrbitalLevels,
  inspectNativeCafesCatalogue } from '../packages/sdk/src/cafes-catalogue-native.mjs';
import { dispatchCafesCatalogueAgent } from '../packages/sdk/src/cafes-catalogue-agent.mjs';
import { CAFES_CATALOGUE_SHA256, CAFES_SHARD_SHA256 } from '../packages/data/src/cafes-catalogue-selection.mjs';
import { buildCafesSpatialPayload } from './cafes-spatial-payload.mjs';
import { planMolecularCompatibility, retainedMolecularSample } from '../packages/sdk/src/molecular-compatibility.mjs';

const base = new URL('../electronic-pipeline/fixtures/cafes-qm9/catalogue/', import.meta.url);
const reportSHA256 = '0b12fdd27ba24c6a47d046a487e77c351fbba393d63a8e4b15ea36fad83b3a9e';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const pin = value => digest(JSON.stringify(value));
const requireEvidence = (condition,code) => {
  if (!condition) throw Object.assign(Error('Stored molecular evidence rejected.'),{code});
};

async function readPinned(path,sha256,size) {
  const url = new URL(path,base);
  const info = await lstat(url);
  requireEvidence(info.isFile() && !info.isSymbolicLink() && info.size===size && size<=6291456 &&
    await realpath(url)===fileURLToPath(url),'FILE_SIZE');
  const bytes = await readFile(url);
  requireEvidence(bytes.length===size && digest(bytes)===sha256,'FILE_DIGEST');
  return bytes;
}

async function record(path,compressedHash,compressedSize,rawHash,rawSize) {
  const bytes=await readPinned(path,compressedHash,compressedSize);
  const raw=gunzipSync(bytes,{maxOutputLength:6291456});
  requireEvidence(raw.length===rawSize && digest(raw)===rawHash,'RECORD_DIGEST');
  return JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(raw));
}

async function parity(method,argument,expected) {
  const result=JSON.parse(await dispatchCafesCatalogueAgent(JSON.stringify({
    protocolVersion:1,requestId:'stored-evidence',method,arguments:[argument]
  })));
  requireEvidence(result.ok && result.method===method && result.requestId==='stored-evidence' &&
    pin(result.value)===pin(expected),'AGENT_MISMATCH');
}

export function inspectCafesPhysicalIntegrity(record,payload) {
  const fail = code => { throw Object.assign(Error('Stored CAFES integrity check failed.'),{code}); };
  const metadata=JSON.parse(record?.basis_metadata?.raw_basis_metadata_json ?? 'null');
  const ccsd=metadata?.ccsd;
  if (!ccsd || !Array.isArray(record.atomic_numbers) || !Array.isArray(record.coordinates_angstrom)) fail('SOURCE_METADATA');
  const charge=ccsd.charge, electrons=ccsd.electron_count, nuclearCharge=record.atomic_numbers.reduce((sum,value)=>sum+value,0);
  if (!Number.isSafeInteger(charge) || !Number.isSafeInteger(electrons) || nuclearCharge-charge!==electrons) fail('ELECTRON_COUNT_ATOM_CHARGE');
  const nao=record.nao, nmo=record.nmo, occupations=record.mo_occ_source_values;
  if (!Number.isSafeInteger(nao) || nao<1 || nmo!==nao || !Array.isArray(occupations) || occupations.length!==nmo) fail('BASIS_DIMENSIONS');
  if (occupations.some(value=>value!==0 && value!==2)) fail('RHF_OCCUPATION_UNSUPPORTED');
  const occupiedElectrons=occupations.reduce((sum,value)=>sum+value,0);
  if (occupiedElectrons!==electrons) fail('RHF_OCCUPATION_ELECTRON_COUNT');
  const square=(matrix,n)=>Array.isArray(matrix) && matrix.length===n && matrix.every(row=>Array.isArray(row) && row.length===n && row.every(Number.isFinite));
  const coeff=record.C_HF_AO_rows_MO_columns, overlap=record.S_overlap, density=record.D_CCSD_spin_summed_unrelaxed;
  if (!square(coeff,nao) || !square(overlap,nao) || !square(density,nao) || payload?.basisFunctions!==nao || payload?.molecularOrbitals?.length!==nmo || payload?.densityMatrixCCSD?.length!==nao) fail('BASIS_DIMENSIONS');
  if (ccsd.basis_name!==payload.basisName || pin(ccsd.resolved_basis_definition)!==pin(payload.basisDefinition) ||
      pin(ccsd.ao_labels)!==pin(payload.aoLabels)) fail('BASIS_IDENTITY');
  const sourceAtoms=record.atomic_numbers.map((atomicNumber,index)=>({atomicNumber,positionAngstrom:record.coordinates_angstrom[index]}));
  if (sourceAtoms.some((row,index)=>!Array.isArray(record.coordinates_angstrom[index]) || record.coordinates_angstrom[index].length!==3) ||
      pin(sourceAtoms)!==pin(payload.atoms)) fail('ATOM_ORDER_IDENTITY');
  // Form SC, then C^T(SC), without a third-party linear-algebra runtime.
  const sc=new Float64Array(nao*nao);
  for (let i=0;i<nao;i++) for (let p=0;p<nmo;p++) {
    let value=0; for (let j=0;j<nao;j++) value+=overlap[i][j]*coeff[j][p];
    sc[i*nao+p]=value;
  }
  let orthogonalityResidual=0;
  for (let p=0;p<nmo;p++) for (let q=0;q<nmo;q++) {
    let value=0; for (let i=0;i<nao;i++) value+=coeff[i][p]*sc[i*nao+q];
    orthogonalityResidual=Math.max(orthogonalityResidual,Math.abs(value-(p===q?1:0)));
  }
  if (!Number.isFinite(orthogonalityResidual) || orthogonalityResidual>1e-8) fail('RHF_OVERLAP_ORTHONORMALITY');
  let densityTrace=0;
  for (let i=0;i<nao;i++) for (let j=0;j<nao;j++) densityTrace+=density[i][j]*overlap[j][i];
  if (!Number.isFinite(densityTrace) || Math.abs(densityTrace-electrons)>1e-6) fail('CCSD_TRACE_ELECTRON_COUNT');
  const reportedMO=record.integrity_metrics?.max_abs_CtSC_minus_identity;
  const reportedDensity=record.integrity_metrics?.trace_D_CCSD_S;
  if (!Number.isFinite(reportedMO) || !Number.isFinite(reportedDensity) || Math.abs(reportedMO-orthogonalityResidual)>1e-8 || Math.abs(reportedDensity-densityTrace)>1e-6) fail('SOURCE_INTEGRITY_METRIC_MISMATCH');
  return {status:'stored-input-integrity-consistent',charge,electronCount:electrons,nuclearCharge,
    occupation:{allowedValues:[0,2],occupiedElectrons,occupiedOrbitals:occupations.filter(value=>value===2).length,emptyOrbitals:occupations.filter(value=>value===0).length},
    atomOrderSHA256:pin(sourceAtoms),basis:{name:ccsd.basis_name,basisDefinitionSHA256:pin(ccsd.resolved_basis_definition),aoLabelsSHA256:pin(ccsd.ao_labels),nao,nmo,sharedAOFrame:true},
    rhfOverlapOrthonormality:{independentMaxAbsResidual:orthogonalityResidual,sourceReportedMaxAbsResidual:reportedMO,tolerance:1e-8},
    ccsdDensityTrace:{independentTraceOverlap:densityTrace,sourceReportedTraceOverlap:reportedDensity,electronCount:electrons,tolerance:1e-6},
    scope:'Stored-data integrity and cross-input coherence only; no energy, orbital-field, density-field, basis accuracy, chemical-state or solver qualification.'};
}

export const CAFES_C2H6O_PARITY_SAMPLE_IDS = Object.freeze([
  'qm9_000014:frame-000270', 'qm9_000015:frame-000254'
]);

/** Reduce the stored-input report to the two exact same-formula frames and a
 * 100-frame count projection. This deliberately excludes all sampled field
 * values, geometry, paths, provider records and non-pair frame identifiers. */
export function projectCafesInputCoverage(report) {
  const stored=report?.schema==='reviewed-molecular-inputs@4' ? report.stored : report;
  requireEvidence(stored?.schema==='cafes-input-coverage@1' && Array.isArray(stored.rows) &&
    stored.frames===100 && stored.rows.length===100,'PROJECTION_INVENTORY');
  const roles=['occupied','empty','density'];
  const byRole=new Map(roles.map(role=>[role,{role,requested:100,matched:0,withheld:0}]));
  for (const row of stored.rows) {
    requireEvidence(Array.isArray(row.fields) && row.fields.length===roles.length,'PROJECTION_FIELD_SET');
    for (const role of roles) {
      const matches=row.fields.filter(field=>field?.role===role);
      requireEvidence(matches.length===1 && ['stored-input-matched','withheld'].includes(matches[0].status),
        'PROJECTION_FIELD_STATUS');
      byRole.get(role)[matches[0].status==='stored-input-matched'?'matched':'withheld']++;
    }
  }
  const pairRows=CAFES_C2H6O_PARITY_SAMPLE_IDS.map(sampleId=>
    stored.rows.find(row=>row.sampleId===sampleId));
  requireEvidence(pairRows.every((row,index)=>row && row.sampleId===CAFES_C2H6O_PARITY_SAMPLE_IDS[index] &&
    row.formula==='C2H6O' && stored.rows.filter(candidate=>candidate.sampleId===CAFES_C2H6O_PARITY_SAMPLE_IDS[index]).length===1),
    'PAIR_FRAME_IDENTITY');
  const hash=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value) ? value : null;
  const frames=pairRows.map(row=>{
    const inputIdentity={sourceRecordSHA256:hash(row.sourceRecordSHA256),
      geometryFrameSHA256:hash(row.geometryFrameSHA256),atomOrderSHA256:hash(row.atomOrderSHA256),
      viewerSHA256:hash(row.viewerSHA256),basisSHA256:hash(row.basisSHA256),
      aoOrderAndPhaseSHA256:hash(row.aoOrderAndPhaseSHA256)};
    const fields=roles.map(role=>{
      const item=row.fields.find(candidate=>candidate.role===role), source=item.field ?? {};
      const indices=Array.isArray(item.groupIndices) && item.groupIndices.every(index=>Number.isSafeInteger(index)&&index>0)
        ? [...item.groupIndices] : [];
      const sourceIndex=role==='density' ? null : Number.isSafeInteger(source.index)&&source.index>0 ? source.index : null;
      const matrixSHA256=item.status==='stored-input-matched'?hash(item.matrixSHA256):null;
      const selectedSHA256=item.status==='stored-input-matched'?hash(item.selectedSHA256):null;
      if (item.status==='stored-input-matched') requireEvidence(
        Object.values(inputIdentity).every(Boolean) && matrixSHA256 && selectedSHA256 &&
        (role==='density' || row.phaseConvention==='as-stored-source-column') &&
        (role==='density' ? source.index===null && source.quantity==='electron-density' :
          sourceIndex!==null && indices.includes(sourceIndex) && source.occupation===(role==='occupied'?2:0)),
        'PAIR_INPUT_BINDING');
      return {role,fieldInputStatus:item.status,sourceOrbitalIndex1Based:sourceIndex,
        originalGroupIndices1Based:indices,matrixSHA256,selectedSHA256,
        phaseConvention:role==='density'?'not-applicable-spin-summed-source':
          row.phaseConvention==='as-stored-source-column' ? row.phaseConvention : 'unavailable'};
    });
    return {frame:row.sampleId,inputAgreement:{status:Object.values(inputIdentity).every(Boolean)?'bound':'incomplete',...inputIdentity},fields};
  });
  return {schema:'cafes-input-coverage-projection@1',pairFrames:frames,
    aggregate:{frameCount:stored.rows.length,fields:roles.map(role=>byRole.get(role))},
    evaluatedFieldOutput:{status:'not-included',browserNativeParity:'not-run',scientificQualification:false},
    privacy:{otherFrameIdentifiersIncluded:false,rawGeometryIncluded:false,rawOrbitalsIncluded:false,
      rawDensityIncluded:false,sampledValuesIncluded:false,sourcePathsIncluded:false,
      providerRecordsIncluded:false,rightsAssertionsIncluded:false}};
}

async function inspectFrame(sample,asset,raw) {
  const {sampleId,moleculeId,formula}=sample;
  const levels=await listNativeCafesOrbitalLevels(sampleId);
  await parity('cafes.catalogue.levels',sampleId,levels);
  const source=await record(raw.artifact,raw.gzip_sha256,raw.gzip_bytes,raw.raw_json_sha256,raw.raw_json_bytes);
  const payload=await record(asset.artifact,asset.gzipSHA256,asset.gzipBytes,asset.rawSHA256,asset.rawBytes);
  // The extraction digest was added at the viewer conversion boundary, after
  // the original record was encoded. It cannot be part of its own preimage.
  const generated=buildCafesSpatialPayload({...source,source:{...source.source,raw_json_sha256:raw.raw_json_sha256}});
  requireEvidence(pin(generated.payload)===asset.rawSHA256 && generated.geometryFrameSHA256===asset.geometryFrameSHA256 &&
    payload.source.sampleId===sampleId && payload.source.moleculeId===moleculeId && payload.formula===formula &&
    payload.sourceIntegrity.sourceSampleRawSHA256===raw.raw_json_sha256 && levels.sourceRecordSHA256===raw.raw_json_sha256,
    'FRAME_MISMATCH');
  const physicalIntegrity=inspectCafesPhysicalIntegrity(source,payload);
  requireEvidence(payload.source.license==='CC BY 4.0' && payload.source.doi===levels.rights.doi &&
    payload.source.shardSHA256===CAFES_SHARD_SHA256 && levels.catalogueSHA256===CAFES_CATALOGUE_SHA256,
    'UNREVIEWED_SOURCE');
  const groups=levels.frontierGroups;
  const fields=[];
  // Select an original column per tied group, retaining all ties. Do not mix
  // the two methods or infer phase from any coefficient's sign.
  for (const role of ['occupied','empty','density']) {
    const indices=role==='density' ? [] : groups[role]?.indices ?? [];
    if (role!=='density' && !indices.length) {
      fields.push({role,status:'withheld',reasons:groups.reasons});
      continue;
    }
    const field=role==='density' ? {kind:'ccsd-density'} : {kind:'rhf-mo',index:indices[0]};
    const request={sampleId,field};
    const observed=await inspectNativeCafesCatalogue(request);
    await parity('cafes.catalogue.inspect',request,observed);
    requireEvidence(observed.sourceRecordSHA256===levels.sourceRecordSHA256 &&
      observed.compressedSHA256===raw.gzip_sha256 && observed.rights.doi===levels.rights.doi &&
      observed.rights.license===levels.rights.license,'RECORD_MISMATCH');
    const column=role==='density' ? null : payload.molecularOrbitals[field.index-1];
    if (column) {
      requireEvidence(observed.matrixSHA256===levels.matrixSHA256 && column.sourceIndex===field.index &&
        column.sourceOccupation===observed.field.occupation && column.sourceOccupation===(role==='occupied'?2:0) &&
        column.energyHartree===observed.field.energyHartree &&
        pin(column.coefficients)===pin(source.C_HF_AO_rows_MO_columns.map(row=>row[field.index-1])),
        'COLUMN_MISMATCH');
    } else requireEvidence(role==='density' && observed.matrixSHA256===pin(payload.densityMatrixCCSD) &&
      observed.field.quantity==='electron-density' && observed.field.index===null,'DENSITY_MISMATCH');
    fields.push({role,status:'stored-input-matched',field:observed.field,groupIndices:indices,
      matrixSHA256:observed.matrixSHA256,selectedSHA256:column ? pin(column.coefficients) : observed.matrixSHA256});
  }
  return {sampleId,moleculeId,formula,sourceRecordSHA256:raw.raw_json_sha256,viewerSHA256:asset.rawSHA256,
    geometryFrameSHA256:asset.geometryFrameSHA256,atomOrderSHA256:pin(payload.atoms),
    basis:payload.basisName,basisSHA256:pin(payload.basisDefinition),aoConvention:payload.aoConvention,
    aoOrderAndPhaseSHA256:pin([payload.aoLabels,payload.aoSourceIndices,payload.aoPhaseSigns]),
    charge:payload.source.charge,sourceSpin:payload.source.sourceSpin,physicalIntegrity,
    chargeClass:payload.source.charge===0?'neutral':'ion',phaseConvention:'as-stored-source-column',
    stereochemistry:'unassessed',connectivity:'unassessed',fields};
}

export async function reportCafesInputCoverage() {
  const inventory=await listNativeCafesCatalogue();
  const loadIndex=async (name,expected)=>{
    const url=new URL(name,base);
    const info=await lstat(url);
    requireEvidence(info.size<=1000000,'INDEX_LIMIT');
    return JSON.parse((await readPinned(name,expected,info.size)).toString('utf8'));
  };
  const source=await loadIndex('catalogue.json',CAFES_CATALOGUE_SHA256);
  const stage=await loadIndex('stage-report.json',reportSHA256);
  const samples=new Map(source.samples.map(row=>[row.sample_id,row]));
  const assets=new Map(stage.payloads.map(row=>[row.sampleId,row]));
  requireEvidence(inventory.count===100 && samples.size===100 && assets.size===100 &&
    inventory.samples.length===100 && stage.payloads.length===100 && stage.doi===inventory.rights.doi &&
    stage.license===inventory.rights.license && stage.shardSHA256===CAFES_SHARD_SHA256,'INVENTORY_MISMATCH');
  const rows=[];
  for (const sample of inventory.samples) {
    const asset=assets.get(sample.sampleId),raw=samples.get(sample.sampleId);
    const stem=sample.sampleId.replace(':','__')+'.json.gz';
    requireEvidence(asset?.artifact==='payloads/'+stem && raw?.artifact==='samples/'+stem,'FILE_IDENTITY');
    try { rows.push(await inspectFrame(sample,asset,raw)); }
    catch (error) {
      const reason=error?.code==='ENOENT' ? 'SOURCE_UNAVAILABLE' : error?.code;
      if (!reason || !/^[A-Z_]{3,64}$/.test(reason)) throw error;
      rows.push({...sample,fields:['occupied','empty','density'].map(role=>({role,status:'withheld',reasons:[reason]}))});
    }
  }
  const byField=['occupied','empty','density'].map(role=>{
    const matched=rows.filter(row=>row.fields.some(field=>field.role===role && field.status==='stored-input-matched')).length;
    return {role,requested:rows.length,matched,withheld:rows.length-matched};
  });
  return {schema:'cafes-input-coverage@1',rights:inventory.rights,catalogueSHA256:CAFES_CATALOGUE_SHA256,
    reportSHA256,frames:rows.length,formulas:new Set(rows.map(row=>row.formula)).size,byField,rows,
    scope:'First-party SDK and agent metadata versus retained viewer inputs. No field evaluation, provider request, solver, physical admission or browser run.'};
}

// Separate, fixed reviews. The legacy receipt cannot acquire a right from the
// staged collection, even for identical formulas or an apparent CID match.
export function classifyRetainedMolecularRecord(row) {
  const charge = Number.isSafeInteger(row?.charge) ? row.charge : null;
  const chargeClass = charge === null ? 'unassessed' : charge === 0 ? 'neutral' : 'ion';
  return {
    ion: { status: charge === null ? 'unassessed' : charge === 0 ? 'not-observed' : 'observed',
      class: chargeClass, evidence: charge === null ? 'SOURCE_CHARGE_MISSING' : 'SOURCE_CHARGE_RECORDED', charge },
    openShell: { status: 'unassessed', class: 'unknown', evidence: 'SOURCE_SPIN_CONVENTION_AND_PER_ORBITAL_SPIN_LABELS_UNAVAILABLE',
      sourceSpin: row?.sourceSpin ?? null },
    stereoisomer: { status: 'unassessed', class: 'unknown', evidence: 'ITEM_ISOMERIC_SMILES_OR_STEREO_LABEL_ABSENT' },
    fragment: { status: 'unassessed', class: 'unknown', evidence: 'ITEM_BOND_GRAPH_AND_FRAGMENT_MEMBERSHIP_ABSENT' }
  };
}

export async function reviewMolecularInputs(receiptText) {
  const methods=['pair-distance-histogram@1','openchemlib-mmff94'];
  const original=await planMolecularCompatibility(receiptText,{direction:'method-first',
    requests:methods.map((methodId,index)=>({requestId:'historical-'+index,methodId}))});
  const receipt=JSON.parse(receiptText);
  const originalRecordFirst=await planMolecularCompatibility(receiptText,{direction:'record-first',
    requests:receipt.cohort.records.map((record,index)=>({requestId:'historical-record-'+index,recordCid:record.cid}))});
  const stored=await reportCafesInputCoverage();
  const decisions=[];
  for (const row of stored.rows) {
    const identity={sampleId:row.sampleId,sourceRecordSHA256:row.sourceRecordSHA256 ?? null,
      geometryFrameSHA256:row.geometryFrameSHA256 ?? null,rights:{status:row.sourceRecordSHA256 ? 'item-license-recorded' : 'unassessed',
        license:row.sourceRecordSHA256 ? stored.rights.license : null,doi:row.sourceRecordSHA256 ? stored.rights.doi : null,
        sourceRecordSHA256:row.sourceRecordSHA256 ?? null}};
    const checks=row.fields.map(field=>({
      method:field.role==='density'?'read-source-ccsd-density@1':'read-source-rhf-'+field.role+'@1',
      operation:'read-stored-input-only',
      disposition:field.status==='stored-input-matched' ? 'stored-input-matched' : 'excluded',
      firstFailure:field.status==='stored-input-matched' ? null : field.reasons[0] ?? 'MISSING_EVIDENCE'
    }));
    checks.push({method:'pair-distance-histogram@1',operation:'method-compatibility-only',disposition:'excluded',
      firstFailure:'RETAINED_SDF_BODY_ABSENT'});
    checks.push({method:'openchemlib-mmff94',operation:'method-compatibility-only',disposition:'excluded',firstFailure:row.sourceRecordSHA256 ?
      'RETAINED_ISOMERIC_SMILES_ABSENT':'MISSING_EVIDENCE'});
    decisions.push({...identity,classes:classifyRetainedMolecularRecord(row),checks});
  }
  const methodFirst=decisions[0].checks.map(({method,operation},index)=>{
    const records=decisions.map(({sampleId,rights,classes,checks})=>({sampleId,rights,classes,...checks[index]}));
    return {method,operation,records,matched:records.filter(row=>row.firstFailure===null).length,
      excluded:records.filter(row=>row.disposition==='excluded').length};
  });
  return {schema:'reviewed-molecular-inputs@4',execution:'not-run',authority:'none',scientificAdmissions:0,
    retainedPubChem:{receiptSHA256:retainedMolecularSample.sha256,records:original.evidence.distinctSourceRecords,
      recordFirst:originalRecordFirst.rows.map(row=>({recordCid:row.recordCid,pairs:row.methods.map(pair=>({method:pair.methodId,firstFailure:pair.firstFailure}))})),
      methodFirst:original.rows.map(row=>({method:row.methodId,records:row.records.map(pair=>({recordCid:pair.recordCid,firstFailure:pair.firstFailure}))})),
      pairs:original.rows.flatMap(row=>row.records.map(pair=>({method:row.methodId,firstFailure:pair.firstFailure})))},
    stored,recordFirst:decisions,methodFirst};
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  try {
    if (process.argv.length!==2) throw Error();
    const text=await readFile(new URL('../../'+retainedMolecularSample.path,import.meta.url),'utf8');
    const report=await reviewMolecularInputs(text);
    const {frames,formulas,byField,rights,catalogueSHA256,scope}=report.stored;
    console.log(JSON.stringify({schema:report.schema,frames,formulas,rights,catalogueSHA256,byField,
      methods:report.methodFirst.map(({method,matched,records})=>({method,matched,total:records.length})),
      historicalPairs:report.retainedPubChem.pairs.length,
      historicalRightsUnassessed:report.retainedPubChem.pairs.filter(pair=>pair.firstFailure==='SOURCE_RIGHTS_UNASSESSED').length,
      scope},null,2));
    if (byField.some(row=>row.withheld)) process.exitCode=1;
  } catch {
    console.error('The pinned evidence could not be checked. Review the retained files and receipt.');
    process.exitCode=1;
  }
}
