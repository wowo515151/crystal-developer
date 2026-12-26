import { sha256Text } from '../../chains/src/sha256.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { inspectDeclaredSpinorProjection } from '../../data/src/retained-cell-correspondence.ts';

const method = 'catalogue.periodic-subspace-review';
const limits = { maxBytes:524288, maxDepth:15, maxNodes:48000, maxArrayLength:512 };
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const label = value => typeof value === 'string' && value.trim() === value && value.length > 0 &&
  value.length <= 160 && !/[\x00-\x1f\x7f]/.test(value) && !/^(unknown|unspecified)$/i.test(value);
const exact = (record, fields) => record && typeof record === 'object' && !Array.isArray(record) &&
  Object.keys(record).sort().join(',') === fields;
const fingerprint = data => sha256Text(JSON.stringify(data));
function fail(code='VALIDATION_FAILED') { throw Object.assign(Error('Invalid subspace review.'),{code}); }
function stop(signal) { if (signal?.aborted) fail('CANCELLED'); }
const toleranceEV = 1e-6;

// Canonicalize the addition order of the supplied values only. Member labels never enter the sum.
function groupWeights(checked) {
  const members = checked.entries.filter(entry=>entry.degeneracyGroup);
  const fractions = checked.basis.ordered.map((_,i)=>members.map(row=>row.fractions[i])
    .sort((a,b)=>a-b).reduce((sum,value)=>sum+value,0));
  const total = fractions.reduce((sum,value)=>sum+value,0);
  const omitted = checked.groups[0].multiplicity - total;
  return { fractions, total, omitted };
}

async function readRecord(selection, row, index, signal) {
  stop(signal);
  const reasons = [];
  const data = row ?? {};
  const { projection, externalCell, assignments, evidence } = data;
  if (!exact(row,'assignments,evidence,externalCell,projection')) reasons.push('invalid-record-envelope');
  if (!exact(evidence,'basisSHA256,calculationId,fileSHA256,frameSHA256,groupId,methodId,phaseId,subspaceEvidenceSHA256'))
    reasons.push('incomplete-subspace-evidence');
  for (const key of ['basisSHA256','frameSHA256','methodId','phaseId','subspaceEvidenceSHA256'])
    if (selection[key] !== evidence?.[key]) reasons.push(key+'-mismatch');
  if (!label(evidence?.calculationId) || !digest(evidence?.fileSHA256) ||
      evidence.calculationId !== projection?.sourceEvidence?.calculationId ||
      evidence.fileSHA256 !== projection?.sourceEvidence?.fileSHA256) reasons.push('electronic-source-mismatch');
  if (!label(evidence?.groupId)) reasons.push('group-id-required');
  if (projection?.energyZero !== selection.energyZero) reasons.push('energy-reference-mismatch');
  if (projection?.energyUnit !== 'eV') reasons.push('electronvolts-required');
  if (projection?.wavevectorConvention !== 'fractional-reciprocal-3d') reasons.push('reciprocal-frame-unsupported');
  if (projection?.spinRepresentation !== 'total-spinor-no-axis') reasons.push('unsupported-spin-representation');

  let checked;
  try {
    checked = inspectDeclaredSpinorProjection(selection.structure,selection,externalCell,assignments,projection,signal);
    if (checked.status !== 'supplied-unverified') reasons.push(checked.reason ?? 'unsupported-projection');
  } catch (err) {
    stop(signal);
    reasons.push(err?.code === 'STALE_SELECTION' ? 'stale-cell-or-orbital-order' :
      err?.code === 'RESOURCE_LIMIT' ? 'projection-limit' : 'invalid-projection-or-incomplete-group');
  }
  const group = checked?.groups?.[0];
  let interval = null;
  if (!group || checked.groups.length !== 1) reasons.push('one-complete-group-required');
  else {
    if (group.id !== evidence?.groupId) reasons.push('group-reference-mismatch');
    if (group.multiplicity !== selection.multiplicity) reasons.push('multiplicity-mismatch');
    const key = JSON.stringify(selection.k);
    if (JSON.stringify(group.k) !== key) reasons.push('reciprocal-point-mismatch');
    const members = checked.entries.filter(e=>e.degeneracyGroup?.id === group.id);
    const energies = members.map(e=>e.energy);
    interval = [Math.min(...energies),Math.max(...energies)];
    // A first-row comparison alone can accept a group spanning twice the tolerance.
    if (interval[1] - interval[0] > toleranceEV) reasons.push('group-energy-span-too-wide');
    if (checked.entries.some(e=>!e.degeneracyGroup && JSON.stringify(e.k) === key &&
        e.energy >= interval[0] - toleranceEV && e.energy <= interval[1] + toleranceEV))
      reasons.push('nearby-state-outside-declared-group');
  }
  const summary = { index, recordSHA256:await fingerprint(row), reasons:[...new Set(reasons)],
    calculationId:label(evidence?.calculationId) ? evidence.calculationId : null,
    fileSHA256:digest(evidence?.fileSHA256) ? evidence.fileSHA256 : null,
    groupId:label(evidence?.groupId) ? evidence.groupId : null, energyIntervalEV:interval };
  const weights = group ? groupWeights(checked) : null;
  if (weights && weights.omitted < 0) summary.reasons.push('group-weight-overflow');
  return { summary, checked, weights };
}

/** Compare declared total spinor weights only after both full multiplets have passed the shared v2 reader. */
export async function inspectPeriodicSubspaceReview(input, signal) {
  stop(signal);
  inspectJson(input,limits);
  if (!exact(input,'records,selection') || !Array.isArray(input.records) || input.records.length !== 2) fail();
  const { selection:s, records } = input;
  if (!exact(s,'basisSHA256,energyZero,frameSHA256,k,methodId,multiplicity,pack,phaseId,structure,structureSHA256,subspaceEvidenceSHA256') ||
      ![s.structureSHA256,s.basisSHA256,s.frameSHA256,s.subspaceEvidenceSHA256,s.pack?.manifestSHA256].every(digest) ||
      ![s.structure?.id,s.pack?.id,s.pack?.version,s.phaseId,s.methodId,s.energyZero].every(label) ||
      !Array.isArray(s.structure.periodic) || s.structure.periodic.length !== 3 || !s.structure.periodic.every(x=>x===true) ||
      !Number.isSafeInteger(s.multiplicity) || s.multiplicity<2 || s.multiplicity>128 ||
      !Array.isArray(s.k) || s.k.length!==3 || !s.k.every(x=>Number.isFinite(x) && x>=-0.5 && x<0.5)) fail();
  const inspected = await Promise.all(records.map((r,i)=>readRecord(s,r,i,signal)));
  stop(signal);
  const rows = inspected.map(e=>e.summary);
  const reasons = [...new Set(rows.flatMap(row=>row.reasons))];
  const [left,right] = inspected;
  if (rows[0].calculationId && rows[0].calculationId === rows[1].calculationId)
    reasons.push('repeated-calculation');
  if (rows[0].fileSHA256 && rows[0].fileSHA256 === rows[1].fileSHA256)
    reasons.push('repeated-electronic-file');
  if (left.checked?.binding && right.checked?.binding && left.checked.binding !== right.checked.binding)
    reasons.push('ordered-cell-or-site-basis-mismatch');
  if (rows.every(row=>row.energyIntervalEV)) {
    const values = rows.flatMap(row=>row.energyIntervalEV);
    if (Math.max(...values)-Math.min(...values)>toleranceEV) reasons.push('incompatible-energy-windows');
  }
  stop(signal);
  let comparison = null;
  if (!reasons.length) {
    // Aggregate before differencing. No attempt to assign a correspondence to individual states.
    const pair = (a,b) => ({ left:a, right:b, rightMinusLeft:b-a });
    comparison = { bindingSHA256:await fingerprint(left.checked.binding),
      orbitals:left.checked.basis.ordered.map(({orbitalIndex,siteId,label},i)=>({
        orbitalIndex, siteId, label, ...pair(left.weights.fractions[i],right.weights.fractions[i]) })),
      included:pair(left.weights.total,right.weights.total),
      omitted:pair(left.weights.omitted,right.weights.omitted) };
  }
  return { schema:'periodic-subspace-review@1', status:comparison?'review-only':'withheld', rows, reasons, comparison,
    structureId:s.structure.id, structureSHA256:s.structureSHA256, pack:{id:s.pack.id,version:s.pack.version,manifestSHA256:s.pack.manifestSHA256},
    phaseId:s.phaseId, methodId:s.methodId, frameSHA256:s.frameSHA256, basisSHA256:s.basisSHA256,
    subspaceEvidenceSHA256:s.subspaceEvidenceSHA256, k:[...s.k], multiplicity:s.multiplicity,
    energyUnit:'eV', energyZero:s.energyZero, toleranceEV, perBandMatching:false, inputRescaled:false,
    completenessIndependentlyVerified:false, physicalQualification:false, modelAdmissionCount:0 };
}

export async function dispatchPeriodicSubspaceReviewAgent(text,signal) {
  let requestId = 'invalid-request';
  try {
    stop(signal);
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > limits.maxBytes) fail('RESOURCE_LIMIT');
    const command = JSON.parse(text);
    inspectJson(command,{...limits,maxDepth:17,maxNodes:48010});
    if (!exact(command,'arguments,method,protocolVersion,requestId') || command.protocolVersion!==1 ||
        command.method!==method || !label(command.requestId) || !Array.isArray(command.arguments) ||
        command.arguments.length!==1) fail();
    requestId=command.requestId;
    const value=await inspectPeriodicSubspaceReview(command.arguments[0],signal);
    const response=JSON.stringify({protocolVersion:1,requestId,method,ok:true,value});
    if (new TextEncoder().encode(response).length>131072) fail('RESOURCE_LIMIT');
    return response;
  } catch (err) {
    const code=['CANCELLED','RESOURCE_LIMIT'].includes(err?.code)?err.code:'VALIDATION_FAILED';
    return JSON.stringify({protocolVersion:1,requestId,method,ok:false,
      error:{code,message:'Subspace comparison unavailable.',diagnostics:[]}});
  }
}
