import { inspectMaterialsProjectBands } from './materials-project-bands.mjs';
import { parseJSON } from '../../imports/src/json.ts';
import { inspectJson } from '../../contracts/src/json.ts';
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

// Records are opaque exact UTF-8 text. Their contents and locations are never returned.
export async function inspectMaterialsProjectBandsWithCustody(request,signal) {
  if(signal?.aborted) fail('CANCELLED');
  const input=snapshot(request,['expected','selection','sourceText','sourceRecordText','methodRecordText','rightsRecordText']);
  const expected=snapshot(input.expected,['materialId','taskId','structureSHA256','exportSHA256','sourceSHA256','methodSHA256','rightsSHA256','sourcePoint','sourceChecks','projectorDefinition']);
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
  // The bounded reader has already checked the labels, values and dimensions.
  // On a square table a transpose can preserve both independent witnesses.
  if (fullRaw) {
    const { siteIds, orbitals, projections } = parseJSON(sourceText);
    if (siteIds.length === orbitals.length) {
      const { spin, bandIndex, kIndex } = inspected.selection;
      const table = projections[spin === 'down' ? '-1' : '1'][bandIndex][kIndex];
      const distinguishesAxes = inspected.matchedSourceChecks.some(
        row => table[row.siteIndex][row.orbitalIndex] !== row.rawValue
      );
      if (!distinguishesAxes) fail();
    }
  }
  return Object.freeze({schema:'mp-band-custody-receipt@1',status:fullRaw?'full-raw-control':'energy-only',
    identity:Object.freeze({materialId:inspected.identity.materialId,taskId:inspected.identity.taskId,
      structureSHA256:inspected.identity.structureSHA256}),selection:Object.freeze({...inspected.selection}),
    exportSHA256:inspected.exportSHA256,inspectionSHA256:inspected.inspectionSHA256,
    originalPoint:inspected.matchedSourcePoint?'matched':'unavailable-not-supplied',
    sourceVerified:false,rightsVerified:false,modelAdmissionCount:0,
    custody:Object.freeze(pins),projection:fullRaw?'verified-two-mapped-entries-and-definition':'unavailable-not-supplied'});
}
