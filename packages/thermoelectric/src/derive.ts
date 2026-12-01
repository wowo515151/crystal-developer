import { inspectJson } from '../../contracts/src/json.ts';
import { canonical,freeze } from '../../imports/src/json.ts';
import { convertQuantity,type Quantity } from '../../core/src/properties.ts';
import { fail,NativeThermoelectricAuthority,object } from './curves.ts';
import type { CanonicalTransportCurve,TransportCurveToken } from './types.ts';
const unknown=(reason:string)=>({status:'unknown' as const,reason,value:null});
function same(a:unknown,b:unknown){return canonical(a)===canonical(b);}
function contextIssue(curve:CanonicalTransportCurve):string|null{const c=curve.context;return c.direction===null||c.tensorConvention===null||c.carrierType===null||c.form===null||c.measurementBasis===null||c.carrierConcentration===null&&c.dopingModel===null?'CONTEXT_UNKNOWN':null;}
function relaxationIssue(curve:CanonicalTransportCurve):string|null{return curve.relaxation.kind==='unknown'||['conductivity','kappa-electronic'].includes(curve.quantity)&&curve.relaxation.kind==='not-applicable'?'RELAXATION_TREATMENT_UNKNOWN':null;}
function compatible(a:CanonicalTransportCurve,b:CanonicalTransportCurve):string|null{return !same(a.identity,b.identity)?'SPECIMEN_SOURCE_MISMATCH':contextIssue(a)||contextIssue(b)||(!same(a.context,b.context)?'CONTEXT_MISMATCH':null);}
function checked(value:number,positiveInputs:boolean):number|null{return !Number.isFinite(value)||value<0||value>1e150||positiveInputs&&value===0?null:value;}
/** Exact-knot scalar arithmetic only. This never issues a measured/eligible property. */
export function calculateMatchedThermoelectric(authority:NativeThermoelectricAuthority,tokens:readonly TransportCurveToken[],request:{temperature:Quantity}){
  inspectJson(tokens,{maxBytes:2048,maxDepth:3,maxNodes:32,maxArrayLength:5,maxProperties:1});
  if(!Array.isArray(tokens)||tokens.length<2||tokens.length>5)fail('selectedCurves','RESOURCE_LIMIT');
  inspectJson(request,{maxBytes:1024,maxDepth:3,maxNodes:10,maxProperties:2});object(request,['temperature']);
  object(request.temperature,['value','unit']);
  const temperature=convertQuantity(request.temperature,'K');if(!(temperature.value>0&&temperature.value<=10000))fail('temperature');
  const curves=tokens.map(token=>NativeThermoelectricAuthority.prototype.curve.call(authority,token));
  const metadata={method:{id:'matched-scalar-thermoelectric-exact-knot',version:'1'},temperatureK:temperature.value,
    inputs:curves.map(c=>({id:c.id,identity:c.identity,quantity:c.quantity,curveSHA256:c.normalization.curveSHA256,approvalScope:c.normalization.approvalScope,method:c.method,relaxation:c.relaxation,uncertainty:c.uncertainty})),
    uncertainty:{kind:'unknown',reason:'NO_UNCERTAINTY_CORRELATION_OR_PROPAGATION_MODEL'},measurementStatus:'not-a-measured-derived-property',scientificAdmission:false,publicAvailability:'unavailable'};
  const roles=new Map<string,CanonicalTransportCurve>();let duplicate=false;for(const c of curves){if(roles.has(c.quantity))duplicate=true;roles.set(c.quantity,c);}
  if(duplicate||new Set(curves.map(c=>c.id)).size!==curves.length)return freeze({...metadata,powerFactor:unknown('AMBIGUOUS_INPUT_ROLE'),zt:unknown('AMBIGUOUS_INPUT_ROLE')});
  const s=roles.get('seebeck'),sigma=roles.get('conductivity');
  if(!s||!sigma)return freeze({...metadata,powerFactor:unknown('REQUIRED_INPUT_MISSING'),zt:unknown('REQUIRED_INPUT_MISSING')});
  const sample=(curve:CanonicalTransportCurve)=>{let lo=0,hi=curve.samples.length-1;while(lo<=hi){const m=(lo+hi)>>>1,p=curve.samples[m];if(p.temperatureK===temperature.value)return p.value;if(p.temperatureK<temperature.value)lo=m+1;else hi=m-1;}return null;};
  const tauMismatch=s.relaxation.kind==='assumed-tau'&&(sigma.relaxation.kind!=='assumed-tau'||!same(s.relaxation,sigma.relaxation));
  const problem=compatible(s,sigma)||relaxationIssue(s)||relaxationIssue(sigma)||(tauMismatch?'RELAXATION_MODEL_MISMATCH':null),sv=sample(s),sigmav=sample(sigma);
  if(problem||sv===null||sigmav===null)return freeze({...metadata,powerFactor:unknown(problem??'EXACT_TEMPERATURE_OR_VALUE_MISSING'),zt:unknown(problem??'EXACT_TEMPERATURE_OR_VALUE_MISSING')});
  const square=checked(sv*sv,sv!==0),pf=square===null?null:checked(square*sigmav,square!==0&&sigmav!==0);
  if(pf===null)return freeze({...metadata,powerFactor:unknown('NUMERICAL_RANGE'),zt:unknown('NUMERICAL_RANGE')});
  const conditional=s.relaxation.kind==='assumed-tau'||sigma.relaxation.kind==='assumed-tau'||s.context.carrierConcentration===null;
  const powerFactor={status:'known' as const,value:pf,unit:'W/(m*K^2)',conditional,seebeckVPerK:sv,conductivitySPerM:sigmav,inputIds:[s.id,sigma.id]};
  const total=roles.get('kappa-total'),electronic=roles.get('kappa-electronic'),lattice=roles.get('kappa-lattice');
  const unavailable=(reason:string)=>freeze({...metadata,powerFactor,zt:unknown(reason)});
  if(total&&(electronic||lattice))return unavailable('AMBIGUOUS_TOTAL_AND_COMPONENTS');
  if(!total&&(!electronic||!lattice))return unavailable('TOTAL_OR_BOTH_KAPPA_COMPONENTS_REQUIRED');
  const thermal=total?[total]:[electronic!,lattice!];let kappa=0,ztConditional=conditional;
  for(const curve of thermal){const issue=compatible(s,curve)||relaxationIssue(curve);if(issue)return unavailable(issue);
    if(curve.electricalBoundary==='zero-field'||curve.quantity!=='kappa-lattice'&&curve.electricalBoundary!=='open-circuit')return unavailable('OPEN_CIRCUIT_KAPPA_REQUIRED');
    if(curve.relaxation.kind==='assumed-tau'){
      if(sigma.relaxation.kind!=='assumed-tau'||curve.relaxation.tauSeconds!==sigma.relaxation.tauSeconds||curve.relaxation.modelId!==sigma.relaxation.modelId)return unavailable('RELAXATION_MODEL_MISMATCH');ztConditional=true;
    }else if(curve.quantity==='kappa-electronic'&&sigma.relaxation.kind==='assumed-tau')return unavailable('RELAXATION_MODEL_MISMATCH');
    const value=sample(curve);if(value===null)return unavailable('EXACT_TEMPERATURE_OR_VALUE_MISSING');kappa+=value;
  }
  if(!Number.isFinite(kappa)||kappa<=0)return unavailable('POSITIVE_TOTAL_KAPPA_REQUIRED');
  const numerator=checked(pf*temperature.value,pf!==0),zt=numerator===null?null:checked(numerator/kappa,numerator!==0);
  if(zt===null)return unavailable('NUMERICAL_RANGE');
  return freeze({...metadata,powerFactor,zt:{status:'known' as const,value:zt,unit:'1',conditional:ztConditional,totalKappaWPerMK:kappa,kappaInput:total?'explicit-total':'electronic-plus-lattice',inputIds:[s.id,sigma.id,...thermal.map(c=>c.id)]}});
}
