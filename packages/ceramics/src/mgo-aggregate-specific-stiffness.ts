import { inspectJson } from '../../contracts/src/json.ts';
import { parseJSON, freeze, fail } from '../../imports/src/json.ts';
import { deriveIsotropicElasticity, type CeramicContext, type HashText } from './elastic.ts';
export const mgoAggregateSHA256 = 'babb0014c19dd0eeee7424519da4aacdd755d08c9ad7d119f97960c746ca2191';
export const mgoAggregateBytes = 2184;
interface Run { run:string; temperatureK:number; temperatureUncertaintyK:number|null; densityGPerCm3:number;
  c11GPa:number; c12GPa:number; c44GPa:number; reportedBulkSGPa:number; reportedShearVRHGPa:number }
interface Reference { id:string; version:string; source:Record<string,unknown>; runs:Run[] }
/** Adiabatic cubic stiffness to ideal random-aggregate VRH, then E and E/rho.
 * Density is the same study's temperature-corrected value. No pressure or temperature interpolation.
 */
export async function evaluateMgoAggregateSpecificStiffness(text:string, request:unknown, hash:HashText) {
  inspectJson(request,{maxBytes:128,maxDepth:2,maxNodes:3,maxProperties:1});
  if (!request || typeof request !== 'object' || Array.isArray(request) || Object.keys(request).length !== 1 || !Object.hasOwn(request,'temperatureK')) fail('mgoAggregate.request');
  const temperatureK = (request as {temperatureK:number}).temperatureK;
  if (!Number.isFinite(temperatureK)) fail('mgoAggregate.temperature','UNSUPPORTED_CAPABILITY');
  if (typeof text !== 'string' || new TextEncoder().encode(text).length !== mgoAggregateBytes || await hash(text) !== mgoAggregateSHA256) fail('mgoAggregate.sourceIdentity');
  const ref = parseJSON(text) as Reference, row = ref.runs.find(r => r.temperatureK === temperatureK);
  if (!row) fail('mgoAggregate.temperature','UNSUPPORTED_CAPABILITY');
  const mu1 = (row.c11GPa-row.c12GPa)/2, mu2 = row.c44GPa, bulk = (row.c11GPa+2*row.c12GPa)/3;
  if (![mu1,mu2,bulk,row.densityGPerCm3].every(v => Number.isFinite(v) && v > 0)) fail('mgoAggregate.stability');
  const voigt = (2*mu1+3*mu2)/5, reuss = 5/(2/mu1+3/mu2), hill = (voigt+reuss)/2;
  const context:CeramicContext = { subject:{kind:'structure',id:'sinogeikin-mgo:'+row.run},
    method:{id:'cubic-adiabatic-vrh',version:'1'}, thermodynamic:{kind:'temperature-dependent',temperatureK},
    form:'ideal-random-orientation-aggregate',averaging:'hill' };
  const provenance = {origin:'declared-model',sourceId:ref.id,sourceVersion:ref.version,sourceSHA256:mgoAggregateSHA256};
  const term = (id:string,value:number,unit:string,c:CeramicContext) => ({id,version:'1',status:'known',value,unit,context:c,provenance,uncertainty:{kind:'unknown'}});
  const derived = await deriveIsotropicElasticity({schemaVersion:1,bulk:term('bulk',bulk*1e9,'Pa',context),
    shear:term('shear',hill*1e9,'Pa',context),density:term('density',row.densityGPerCm3*1000,'kg/m3',{...context,averaging:'not-applicable'})},hash);
  return freeze({kind:'source-bound-mgo-aggregate-specific-stiffness',temperatureK,run:row.run,reference:row,
    estimatesGPa:{bulk,voigt,reuss,hill},derived,source:ref.source,sourceId:ref.id,sourceVersion:ref.version,
    sourceSHA256:mgoAggregateSHA256,scope:'adiabatic-ideal-random-aggregate-at-exact-source-run',
    densityBasis:'source-thermal-expansion-corrected-single-crystal',uncertainty:'derived-covariance-unknown',
    specimenIdentity:'unknown',strength:'not-predicted',productDensity:'not-predicted',scientificAdmission:false,experimentalValidation:false});
}
