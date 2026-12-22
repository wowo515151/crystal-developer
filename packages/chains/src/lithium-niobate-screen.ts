import { inspectJson } from '../../contracts/src/json.ts';
import { freeze, fail } from '../../imports/src/json.ts';
import { evaluateLithiumNiobateAxial } from './lithium-niobate-service.ts';
interface Window { readonly min:number; readonly max:number }
interface Request { readonly schemaVersion:1; readonly temperatureC:number; readonly strain3:number; readonly field3VPerM:number;
  readonly frequencyHz:number|null; readonly boundary:'axis3-other-strains-fields-zero'|'stress-free'|'unspecified';
  readonly windows:{readonly e33Cm2:Window|null;readonly epsilon33FPerM:Window|null;readonly displacementCm2:Window|null;readonly reportedTanDelta:Window|null};
  readonly required:readonly ('full-tensor'|'breakdown'|'durability'|'frequency-response')[];
  readonly uncertaintyPolicy:'nominal-source-fit'|'require-bounds' }
/** Conditional screening of the published axial fit. No frequency-resolved or full-tensor response is inferred. */
export async function screenLithiumNiobateAxial(source:string,raw:unknown,signal?:AbortSignal) {
  const active=()=>{if(signal?.aborted)throw Object.assign(Error('Screen cancelled.'),{code:'CANCELLED'});};
  const fields=(value:unknown,keys:readonly string[])=>{
    if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==keys.length||!keys.every(k=>Object.hasOwn(value,k)))fail('lithiumScreen.fields');
  };
  active();inspectJson(raw,{maxBytes:4096,maxDepth:5,maxNodes:64,maxArrayLength:8,maxProperties:10});
  fields(raw,['schemaVersion','temperatureC','strain3','field3VPerM','frequencyHz','boundary','windows','required','uncertaintyPolicy']);
  const input=freeze(JSON.parse(JSON.stringify(raw))) as Request;
  if(input.schemaVersion!==1||!['axis3-other-strains-fields-zero','stress-free','unspecified'].includes(input.boundary)||
    !['nominal-source-fit','require-bounds'].includes(input.uncertaintyPolicy))fail('lithiumScreen.context');
  if(input.frequencyHz!==null&&(!Number.isFinite(input.frequencyHz)||input.frequencyHz<=0))fail('lithiumScreen.frequency');
  fields(input.windows,['e33Cm2','epsilon33FPerM','displacementCm2','reportedTanDelta']);
  const keys=Object.keys(input.windows) as (keyof Request['windows'])[];
  if(!Array.isArray(input.required)||input.required.length>4||new Set(input.required).size!==input.required.length||
    input.required.some(k=>!['full-tensor','breakdown','durability','frequency-response'].includes(k))||
    !keys.some(k=>input.windows[k]!==null)&&!input.required.length)fail('lithiumScreen.required');
  for(const key of keys){
    const w=input.windows[key];if(w===null)continue;fields(w,['min','max']);
    if(!Number.isFinite(w.min)||!Number.isFinite(w.max)||w.min>w.max||
      (key==='epsilon33FPerM'||key==='reportedTanDelta')&&w.min<0)fail('lithiumScreen.window');
  }
  const evaluated=await evaluateLithiumNiobateAxial(source,{temperatureC:input.temperatureC,strain3:input.strain3,field3VPerM:input.field3VPerM},signal);
  active();
  const compatible=input.boundary==='axis3-other-strains-fields-zero'&&input.frequencyHz===null;
  const values={e33Cm2:evaluated.coefficients.e33Cm2,epsilon33FPerM:evaluated.coefficients.epsilon33FPerM,
    displacementCm2:evaluated.displacement.totalCm2,reportedTanDelta:evaluated.coefficients.tanDelta33};
  const gates=keys.flatMap(key=>{
    const window=input.windows[key];if(!window)return [];
    const reason=!compatible?'CONTEXT_NOT_MODELED':input.uncertaintyPolicy==='require-bounds'?'UNCERTAINTY_BOUNDS_MISSING':null;
    const value=reason?null:values[key];
    return [{key,status:reason?'unknown' as const:value!>=window.min&&value!<=window.max?'pass' as const:'fail' as const,value,reason}];
  });
  const required=input.required.map(kind=>({kind,status:'unknown' as const,reason:'NO_SUPPORTED_EVIDENCE_PATH'}));
  const statuses=[...gates,...required].map(g=>g.status);
  return freeze({schemaVersion:1,method:'source-bound-lithium-niobate-axial-screen',input,
    status:statuses.includes('fail')?'fail':statuses.includes('unknown')?'unknown':'pass',
    gates,required,context:compatible?'source-fit-axial-only':'requested-context-not-modeled',
    sourceFit:{source:evaluated.source,sourceId:evaluated.sourceId,sourceVersion:evaluated.sourceVersion,
      sourceSHA256:evaluated.sourceSHA256,coefficients:evaluated.coefficients,boundary:evaluated.boundary},
    displacement:compatible?evaluated.displacement:null,uncertainty:'unknown',qualification:false,
    limitations:['The reported loss tangent is a source-fit value, not a frequency-resolved complex response.',
      'Other tensor components, stress-free response, breakdown and durability are not modeled.',
      'Field and strain bounds are numerical limits, not validated material operating limits.']});
}
