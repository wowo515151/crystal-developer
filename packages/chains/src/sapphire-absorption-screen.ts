import { inspectJson } from '../../contracts/src/json.ts';
import { freeze, fail } from '../../imports/src/json.ts';
import { assessPropertyApplicability, convertQuantity, knownConditionText, validatePropertyRecord,
  type PropertyRecord, type Quantity } from '../../core/src/properties.ts';
import { ownedCatalogueContracts } from '../../projects/src/owned-project-contracts.ts';
import { assessSapphireOpticalWindows } from './sapphire-optical-window-screen.ts';
interface Window { readonly min:number; readonly max:number }
interface Absorption { readonly convention:'napierian-intensity'|'decadic-intensity'|'unspecified'; readonly record:PropertyRecord }
interface Sample { readonly wavelengthNm:number; readonly ordinary:Absorption|null; readonly extraordinary:Absorption|null }
interface Request { readonly schemaVersion:1; readonly temperatureC:number; readonly geometry:'propagation-perpendicular-to-c'|'unspecified';
  readonly samples:readonly Sample[]; readonly windows:{readonly ordinary:Window;readonly extraordinary:Window;readonly birefringence:Window};
  readonly maxAbsorption:{readonly ordinary:Quantity;readonly extraordinary:Quantity};
  readonly uncertaintyPolicy:'nominal'|'require-bounds'; readonly required:readonly ('damage'|'continuous-band')[] }
const phase=Object.freeze({kind:'phase' as const,id:'phase:synthetic-alpha-Al2O3'});
const convention='principal-electric; propagation-perpendicular-to-c';
/** Discrete principal-index and declared intensity-absorption screen. Phase-level compatibility is caller asserted. */
export async function screenSapphireAbsorption(source:string,raw:unknown,signal?:AbortSignal){
  const active=()=>{if(signal?.aborted)throw Object.assign(Error('Screen cancelled.'),{code:'CANCELLED'});};
  const fields=(v:unknown,keys:readonly string[])=>{
    if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==keys.length||!keys.every(k=>Object.hasOwn(v,k)))fail('sapphireAbsorption.fields');
  };
  active();inspectJson(raw,{maxBytes:128*1024,maxDepth:24,maxNodes:4096,maxArrayLength:128,maxProperties:64});
  fields(raw,['schemaVersion','temperatureC','geometry','samples','windows','maxAbsorption','uncertaintyPolicy','required']);
  const input=freeze(JSON.parse(JSON.stringify(raw))) as Request;
  if(input.schemaVersion!==1||!['propagation-perpendicular-to-c','unspecified'].includes(input.geometry)||
    !['nominal','require-bounds'].includes(input.uncertaintyPolicy)||!Array.isArray(input.samples)||!input.samples.length||input.samples.length>8||
    !Array.isArray(input.required)||input.required.length>2||new Set(input.required).size!==input.required.length||
    input.required.some(k=>!['damage','continuous-band'].includes(k)))fail('sapphireAbsorption.context');
  fields(input.maxAbsorption,['ordinary','extraordinary']);
  const limits={ordinary:0,extraordinary:0};
  for(const mode of ['ordinary','extraordinary'] as const){
    const q=input.maxAbsorption[mode];fields(q,['value','unit']);
    if(!Number.isFinite(q.value)||q.value<0||!['1/m','1/cm'].includes(q.unit))fail('sapphireAbsorption.limit');
    limits[mode]=convertQuantity(q,'1/m').value;
  }
  let prior=0;
  for(const s of input.samples){
    fields(s,['wavelengthNm','ordinary','extraordinary']);
    if(!Number.isFinite(s.wavelengthNm)||s.wavelengthNm<=prior)fail('sapphireAbsorption.wavelength');
    prior=s.wavelengthNm;
    for(const mode of ['ordinary','extraordinary'] as const){
      const e=s[mode];if(e!==null){fields(e,['convention','record']);
        if(!['napierian-intensity','decadic-intensity','unspecified'].includes(e.convention))fail('sapphireAbsorption.convention');}
    }
  }
  const indices=await assessSapphireOpticalWindows(source,{schemaVersion:1,temperatureC:input.temperatureC,
    wavelengthsNm:input.samples.map(s=>s.wavelengthNm),windows:input.windows,uncertaintyPolicy:'nominal-only'},signal);
  active();
  const unknown=(...reasons:string[])=>({status:'unknown' as const,reasons,nominalPerM:null as number|null,boundsPerM:null as readonly [number,number]|null});
  const absorption=(e:Absorption|null,mode:'ordinary'|'extraordinary',frequencyHz:number)=>{
    if(input.geometry!=='propagation-perpendicular-to-c')return unknown('GEOMETRY_UNSUPPORTED');
    if(!e)return unknown('EVIDENCE_MISSING');
    if(e.convention!=='napierian-intensity')return unknown('ABSORPTION_CONVENTION_UNSUPPORTED');
    const record=validatePropertyRecord(e.record,ownedCatalogueContracts);
    if(!record.provenance.sources.length||!knownConditionText(record.conditions.measurementMethod))return unknown('SOURCE_OR_METHOD_REQUIRED');
    const decision=assessPropertyApplicability(record,{subject:phase,propertyId:'optical_absorption_coefficient',unit:'1/m',
      conditions:{temperature:{value:input.temperatureC,unit:'degC'},frequency:{value:frequencyHz,unit:'Hz'},
        direction:mode==='ordinary'?'electric-perpendicular-to-c':'electric-parallel-to-c',
        tensorConvention:convention,form:'synthetic-sapphire',measurementMethod:record.conditions.measurementMethod},
      evidence:{origins:['experimental','first_principles','fitted_model','synthetic_fixture'],
        reviews:['reviewed_source','independently_tested','validated_schema'],phaseMatch:'exact'}},ownedCatalogueContracts);
    if(decision.status!=='applicable')return unknown(...decision.reasons.map(r=>r.field+': '+r.message));
    if(record.provenance.review==='validated_schema'&&record.provenance.origin!=='synthetic_fixture')return unknown('SOURCE_REVIEW_REQUIRED');
    if(record.value.kind!=='scalar'||record.value.value.status!=='known'||record.basis)return unknown('SCALAR_COEFFICIENT_REQUIRED');
    const nominal=convertQuantity({value:record.value.value.value,unit:record.unit},'1/m').value;
    const u=record.uncertainty;let bounds:readonly [number,number]|null=null;
    if(u.kind==='reported'){
      const center=convertQuantity({value:nominal,unit:'1/m'},u.unit).value;
      bounds=[convertQuantity({value:center-u.minus,unit:u.unit},'1/m').value,convertQuantity({value:center+u.plus,unit:u.unit},'1/m').value];
    }else if(u.kind==='model_interval')bounds=[convertQuantity({value:u.lower,unit:u.unit},'1/m').value,
      convertQuantity({value:u.upper,unit:u.unit},'1/m').value];
    if(!Number.isFinite(nominal)||nominal<0||bounds&&bounds.some(v=>!Number.isFinite(v)||v<0))return unknown('COEFFICIENT_OUTSIDE_DOMAIN');
    if(input.uncertaintyPolicy==='require-bounds'&&!bounds)return {...unknown('UNCERTAINTY_BOUNDS_MISSING'),nominalPerM:nominal};
    const [low,high]=input.uncertaintyPolicy==='require-bounds'?bounds!:[nominal,nominal];
    const status=high<=limits[mode]?'pass' as const:low>limits[mode]?'fail' as const:'unknown' as const;
    return {status,reasons:status==='unknown'?['BOUNDS_CROSS_LIMIT']:[],nominalPerM:nominal,boundsPerM:bounds};
  };
  const samples=input.samples.map((s,i)=>{
    // NIST SI: c = 299792458 m/s exactly; wavelength coordinate is interpreted as vacuum wavelength.
    const frequencyHz=299792458/(s.wavelengthNm*1e-9);
    const index=indices.samples[i];
    const indexStatus=input.geometry!=='propagation-perpendicular-to-c'||input.uncertaintyPolicy==='require-bounds'?'unknown' as const:
      [index.ordinary,index.extraordinary,index.birefringence].some(g=>g.status==='fail')?'fail' as const:'pass' as const;
    return {wavelengthNm:s.wavelengthNm,frequencyHz,index,indexStatus,
      absorption:{ordinary:absorption(s.ordinary,'ordinary',frequencyHz),extraordinary:absorption(s.extraordinary,'extraordinary',frequencyHz)}};
  });
  active();
  const required=input.required.map(kind=>({kind,status:'unknown' as const,reason:'NO_SUPPORTED_EVIDENCE_PATH'}));
  const statuses=[...samples.flatMap(s=>[s.indexStatus,s.absorption.ordinary.status,s.absorption.extraordinary.status]),...required.map(r=>r.status)];
  return freeze({schemaVersion:1,method:'source-bound-sapphire-discrete-absorption-screen',input,phase,samples,required,
    status:statuses.includes('fail')?'fail' as const:statuses.includes('unknown')?'unknown' as const:'pass' as const,
    source:indices.source,sourceId:indices.sourceId,sourceVersion:indices.sourceVersion,sourceSHA256:indices.sourceSHA256,
    evidence:'source-fit-indices-and-caller-declared-phase-absorption',qualification:false,
    limitations:['Absorption is supplied by the caller and is not present in the index source.',
      'Phase-level matching does not establish a common specimen or independent validation.',
      'Only discrete vacuum wavelengths and principal polarization geometry are screened.',
      'No scattering, surface loss, damage, continuous-band or device qualification is inferred.']});
}
