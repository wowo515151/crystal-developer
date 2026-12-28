import { inspectJson } from '../../contracts/src/json.ts';
import { assessThermalSubstrate } from '../../applications/src/thermal-substrate.ts';
import { ownedCatalogueContracts } from '../../projects/src/owned-project-contracts.ts';
import { canonical } from '../../imports/src/json.ts';
import { sha256Text } from './sha256.ts';
import type { PropertyConditions } from '../../core/src/properties.ts';
/** Evaluate caller-declared records under the existing applicability contract. No model output is promoted to specimen evidence. */
export function screenDeclaredThermalSubstrate(request:unknown, signal?:AbortSignal) {
  const active = () => { if (signal?.aborted) throw Object.assign(Error('Screen cancelled.'),{code:'CANCELLED'}); };
  active(); const result = assessThermalSubstrate(request,ownedCatalogueContracts); active(); return result;
}

const reviewableConditions = Object.freeze(['temperature','pressure','frequency','carrierConcentration','strain',
  'direction','tensorConvention','doping','carrierType','form','measurementMethod','contribution','electricalBoundary'] as const);
const freeze = <T>(value:T):T => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string,unknown>)) freeze(child);
    Object.freeze(value);
  }
  return value;
};
function reject(code:string):never { throw Object.assign(Error('Thermal substrate condition review unavailable.'),{code}); }

/** Re-evaluate one retained declared selection at a changed context; never transfer its value. */
export async function reassessDeclaredThermalSubstrateConditions(retainedResult:unknown, changes:unknown, signal?:AbortSignal) {
  const active=()=>{if(signal?.aborted)reject('CANCELLED');};
  active();
  inspectJson(retainedResult,{maxBytes:524288,maxDepth:32,maxNodes:16000,maxArrayLength:2048,maxProperties:96});
  inspectJson(changes,{maxBytes:8192,maxDepth:8,maxNodes:64,maxArrayLength:32,maxProperties:16});
  const retained=JSON.parse(JSON.stringify(retainedResult));
  const patch=JSON.parse(JSON.stringify(changes)) as Record<string,unknown>;
  if (!retained || typeof retained!=='object' || Array.isArray(retained) ||
      retained.schemaVersion!==1 || retained.method!=='declared-thermal-substrate-screen-v1' ||
      !Object.hasOwn(retained,'input')) reject('STALE_SELECTION');
  const prior=assessThermalSubstrate(retained.input,ownedCatalogueContracts);
  if (canonical(prior)!==canonical(retained)) reject('STALE_SELECTION');
  const keys=Object.keys(patch);
  if (!keys.length || keys.some(key=>!reviewableConditions.includes(key as any))) reject('VALIDATION_FAILED');
  const previous=prior.input.conditions;
  const nextCommon={...previous,...patch} as PropertyConditions;
  const changed=keys.filter(key=>canonical((previous as any)[key]??null)!==canonical(patch[key]));
  if (!changed.length) reject('NO_CONDITION_CHANGE');
  const nextInput={...prior.input,conditions:nextCommon,
    thermal:{...prior.input.thermal,conditions:{...prior.input.thermal.conditions,...patch}},
    insulation:{...prior.input.insulation,conditions:{...prior.input.insulation.conditions,...patch}}};
  const screen=assessThermalSubstrate(nextInput,ownedCatalogueContracts);
  active();
  const selected={subject:prior.input.subject,thermalEvidence:prior.input.thermal.evidence,
    thermalMinimum:prior.input.thermal.minimum,insulationEvidence:prior.input.insulation.evidence,
    insulationMaximum:prior.input.insulation.maximum,uncertaintyPolicy:prior.input.uncertaintyPolicy,
    additionalRequiredGates:prior.input.additionalRequiredGates,geometry:prior.input.geometry};
  const [selectionSHA256,sourceScreenSHA256]=await Promise.all([
    sha256Text(canonical(selected)),sha256Text(canonical(prior))
  ]);
  active();
  const changedConditions=changed.map(key=>({key,before:(previous as any)[key]??null,after:patch[key]}));
  return freeze({schemaVersion:1,method:'declared-thermal-substrate-condition-review-v1',
    sourceScreenSHA256,selectionSHA256,subject:prior.input.subject,changedConditions,
    requestedConditions:screen.input.conditions,screen,status:screen.status,
    evidence:'conditional-declared-inputs-unverified',scientificAdmission:false,authority:'none',executed:false,
    limitations:['The same retained property records were rechecked under changed declared conditions.',
      'Mismatched conditions remain unknown; this review does not interpolate, transfer, or qualify values.',
      'A new condition-matched observation requires a separately retained declared record.']});
}
