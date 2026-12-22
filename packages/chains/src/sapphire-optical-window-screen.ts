import { inspectJson } from '../../contracts/src/json.ts';
import { freeze, fail } from '../../imports/src/json.ts';
import { evaluateSapphireIndices } from './sapphire-dispersion-service.ts';
interface Window { min:number; max:number }
interface Request { schemaVersion:1; temperatureC:number; wavelengthsNm:number[];
  windows:{ ordinary:Window; extraordinary:Window; birefringence:Window }; uncertaintyPolicy:'nominal-only' }
/** Discrete nominal principal-index screening. No absorption, damage or continuous-band inference. */
export async function assessSapphireOpticalWindows(source:string, raw:unknown, signal?:AbortSignal) {
  const active = () => { if (signal?.aborted) throw Object.assign(Error('Screen cancelled.'), {code:'CANCELLED'}); };
  const fields = (value:unknown, keys:string[]) => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length ||
      !keys.every(k => Object.hasOwn(value,k))) fail('sapphireScreen.fields');
  };
  active();
  inspectJson(raw,{maxBytes:2048,maxDepth:5,maxNodes:64,maxArrayLength:16,maxProperties:6});
  fields(raw,['schemaVersion','temperatureC','wavelengthsNm','windows','uncertaintyPolicy']);
  const request = freeze(JSON.parse(JSON.stringify(raw))) as Request;
  if (request.schemaVersion !== 1 || request.uncertaintyPolicy !== 'nominal-only') fail('sapphireScreen.version','UNSUPPORTED_CAPABILITY');
  if (!Number.isFinite(request.temperatureC) || !Array.isArray(request.wavelengthsNm) || !request.wavelengthsNm.length ||
      request.wavelengthsNm.length > 16 || request.wavelengthsNm.some((v,i,a) => !Number.isFinite(v) || i > 0 && v <= a[i-1]))
    fail('sapphireScreen.wavelengths');
  fields(request.windows,['ordinary','extraordinary','birefringence']);
  for (const w of Object.values(request.windows)) {
    fields(w,['min','max']);
    if (![w.min,w.max].every(v => Number.isFinite(v) && v >= 0 && v <= 10) || w.min > w.max) fail('sapphireScreen.window');
  }
  const gate = (value:number, window:Window) => ({value, status:value >= window.min && value <= window.max ? 'pass' as const : 'fail' as const});
  const samples = [];
  for (const wavelengthNm of request.wavelengthsNm) {
    active(); const value = await evaluateSapphireIndices(source,{wavelengthNm,temperatureC:request.temperatureC},signal); active();
    samples.push({wavelengthNm, ordinary:gate(value.ordinary,request.windows.ordinary),
      extraordinary:gate(value.extraordinary,request.windows.extraordinary),
      birefringence:gate(value.birefringenceOrdinaryMinusExtraordinary,request.windows.birefringence)});
  }
  const identity = await evaluateSapphireIndices(source,{wavelengthNm:request.wavelengthsNm[0],temperatureC:request.temperatureC},signal); active();
  const status = samples.every(s => [s.ordinary,s.extraordinary,s.birefringence].every(g => g.status === 'pass')) ? 'pass' : 'fail';
  return freeze({schemaVersion:1,method:'source-bound-sapphire-discrete-optical-window-screen',input:request,status,samples,
    source:identity.source,sourceId:identity.sourceId,sourceVersion:identity.sourceVersion,sourceSHA256:identity.sourceSHA256,
    scope:'nominal-principal-indices-at-requested-wavelengths-only',uncertainty:'unknown',extinction:'not-evaluated',
    damageThreshold:'not-evaluated',specimenIdentity:'unknown',scientificAdmission:false,deviceQualification:false});
}
