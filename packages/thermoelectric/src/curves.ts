import { inspectJson } from '../../contracts/src/json.ts';
import { convertQuantity,type Quantity } from '../../core/src/properties.ts';
import { freeze,parseJSON } from '../../imports/src/json.ts';
import type { CanonicalTransportCurve,TransportApproval,TransportCurveInput,TransportCurveToken,TransportQuantity,TransportUncertainty } from './types.ts';
export const thermoelectricLimits=Object.freeze({curveBytes:1048576,samples:4096,approvals:64,selectedCurves:5,temperatureK:10000,value:1e100});
export class ThermoelectricError extends Error {
  readonly code:'VALIDATION_FAILED'|'RESOURCE_LIMIT'|'REFERENCE_NOT_ADMITTED'|'UNSUPPORTED_CAPABILITY';readonly field:string;
  constructor(field:string,code:ThermoelectricError['code']='VALIDATION_FAILED'){super('Native thermoelectric input rejected');this.name='ThermoelectricError';this.field=field;this.code=code;}
}
export function fail(field:string,code:ThermoelectricError['code']='VALIDATION_FAILED'):never{throw new ThermoelectricError(field,code);}
export function object(raw:unknown,keys:readonly string[]):Record<string,unknown>{if(!raw||typeof raw!=='object'||Array.isArray(raw))fail('object');const r=raw as Record<string,unknown>;if(Object.keys(r).length!==keys.length||keys.some(k=>!Object.hasOwn(r,k)))fail('fields');return r;}
function text(value:unknown):asserts value is string{if(typeof value!=='string'||!value.trim()||value.length>160||['unknown','unspecified','unresolved','missing'].includes(value.trim().toLowerCase()))fail('text');}
function number(value:unknown,min:number,max:number):asserts value is number{if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max)fail('number');}
function hash(value:unknown):asserts value is string{if(typeof value!=='string'||!/^[a-f0-9]{64}$/.test(value))fail('hash');}
const units:Readonly<Record<TransportQuantity,string>>=Object.freeze({seebeck:'V/K',conductivity:'S/m',resistivity:'ohm*m','kappa-total':'W/(m*K)','kappa-electronic':'W/(m*K)','kappa-lattice':'W/(m*K)'});
/** Native-owned exact pins grant structural/source association only, never scientific truth. */
export class NativeThermoelectricAuthority {
  #approvals=new Map<string,TransportApproval['scope']>();#issued=new WeakMap<object,Readonly<CanonicalTransportCurve>>();#hash:(text:string)=>Promise<string>;
  constructor(approvals:readonly TransportApproval[],hashText:(text:string)=>Promise<string>){
    inspectJson(approvals,{maxBytes:16384,maxDepth:3,maxNodes:256,maxArrayLength:64,maxProperties:2});if(!Array.isArray(approvals)||approvals.length>64||typeof hashText!=='function')fail('approvals');this.#hash=hashText;
    for(const raw of approvals){const a=object(raw,['curveSHA256','scope']);hash(a.curveSHA256);if(!['synthetic-fixture','source-reference'].includes(a.scope as string)||this.#approvals.has(a.curveSHA256))fail('approvals');this.#approvals.set(a.curveSHA256,a.scope as TransportApproval['scope']);}
  }
  async admit(textInput:string):Promise<TransportCurveToken>{
    if(typeof textInput!=='string'||textInput.length>thermoelectricLimits.curveBytes)fail('text','RESOURCE_LIMIT');
    let bytes=0;for(let i=0;i<textInput.length;i++){const c=textInput.charCodeAt(i);if(c<128)bytes++;else if(c<2048)bytes+=2;else if(c>=0xd800&&c<=0xdbff){const d=textInput.charCodeAt(++i);if(!(d>=0xdc00&&d<=0xdfff))fail('unicode');bytes+=4;}else{if(c>=0xdc00&&c<=0xdfff)fail('unicode');bytes+=3;}if(bytes>thermoelectricLimits.curveBytes)fail('text','RESOURCE_LIMIT');}
    const value=parseJSON(textInput);inspectJson(value,{maxBytes:thermoelectricLimits.curveBytes,maxDepth:12,maxNodes:40000,maxArrayLength:4096,maxProperties:32});
    const digest=await this.#hash(textInput);hash(digest);const scope=this.#approvals.get(digest);if(!scope)fail('approval','REFERENCE_NOT_ADMITTED');
    const data=object(value,['schemaVersion','id','quantity','unit','temperatureUnit','identity','context','method','relaxation','electricalBoundary','interpolation','uncertainty','samples']);
    if(data.schemaVersion!==1||typeof data.quantity!=='string'||!Object.hasOwn(units,data.quantity))fail('quantity','UNSUPPORTED_CAPABILITY');text(data.id);text(data.unit);text(data.temperatureUnit);
    if(data.interpolation!=='none')fail('interpolation','UNSUPPORTED_CAPABILITY');const target=units[data.quantity as TransportQuantity];
    const identity=object(data.identity,['source','paperId','specimenId']),source=object(identity.source,['id','version','sha256','origin']);
    text(identity.paperId);text(identity.specimenId);text(source.id);text(source.version);hash(source.sha256);
    if(source.origin!==(scope==='synthetic-fixture'?'synthetic-fixture':'declared-source'))fail('scope');
    const context=object(data.context,['direction','tensorConvention','carrierType','carrierConcentration','dopingModel','form','measurementBasis']);
    for(const field of ['direction','tensorConvention','dopingModel','form','measurementBasis'])if(context[field]!==null)text(context[field]);
    if(![null,'n','p','intrinsic','mixed'].includes(context.carrierType as string|null))fail('carrierType');
    let concentration:Quantity|null=null;
    if(context.carrierConcentration!==null){const cc=object(context.carrierConcentration,['value','unit']);number(cc.value,Number.MIN_VALUE,1e100);text(cc.unit);concentration=convertQuantity({value:cc.value,unit:cc.unit},'1/m3');number(concentration.value,Number.MIN_VALUE,1e100);}
    const method=object(data.method,['id','version']);text(method.id);text(method.version);
    const relaxation=object(data.relaxation,['kind','tauSeconds','modelId']);
    if(!['measured','assumed-tau','not-applicable','unknown'].includes(relaxation.kind as string))fail('relaxation');
    if(relaxation.kind==='assumed-tau'){number(relaxation.tauSeconds,1e-30,1);text(relaxation.modelId);}
    else{if(relaxation.tauSeconds!==null)fail('relaxation');if(relaxation.modelId!==null)text(relaxation.modelId);if(['measured','unknown'].includes(relaxation.kind as string)&&relaxation.modelId!==null)fail('relaxation');}
    if(data.quantity==='kappa-lattice'&&relaxation.kind==='assumed-tau')fail('latticeElectronicTau','UNSUPPORTED_CAPABILITY');
    if(![null,'open-circuit','zero-field'].includes(data.electricalBoundary as string|null))fail('electricalBoundary');
    if(['seebeck','conductivity','resistivity'].includes(data.quantity as string)&&data.electricalBoundary!==null)fail('nonthermalElectricalBoundary','UNSUPPORTED_CAPABILITY');
    const u=data.uncertainty;if(!u||typeof u!=='object')fail('uncertainty');let uncertainty:TransportUncertainty;
    if('kind'in u&&u.kind==='unknown'){object(u,['kind']);uncertainty={kind:'unknown' as const};}
    else{const r=object(u,['kind','minus','plus','unit']);if(r.kind!=='reported')fail('uncertainty');number(r.minus,0,1e100);number(r.plus,0,1e100);text(r.unit);
      const minus=convertQuantity({value:r.minus,unit:r.unit},target).value,plus=convertQuantity({value:r.plus,unit:r.unit},target).value;
      uncertainty=data.quantity==='resistivity'?{kind:'reported' as const,minus:r.minus as number,plus:r.plus as number,unit:r.unit as string}:{kind:'reported' as const,minus,plus,unit:target};}
    if(uncertainty.kind==='reported'){number(uncertainty.minus,0,1e100);number(uncertainty.plus,0,1e100);}
    if(!Array.isArray(data.samples)||data.samples.length<1||data.samples.length>4096)fail('samples','RESOURCE_LIMIT');
    const temperatures=new Set<number>();const samples=data.samples.map((raw,sourceIndex)=>{const p=object(raw,['temperature','value']);number(p.temperature,-273.15,thermoelectricLimits.temperatureK);
      const temperatureK=convertQuantity({value:p.temperature,unit:data.temperatureUnit as string},'K').value;number(temperatureK,Number.MIN_VALUE,thermoelectricLimits.temperatureK);
      if(temperatures.has(temperatureK))fail('duplicateTemperature');temperatures.add(temperatureK);let value:number|null=null;
      if(p.value!==null){number(p.value,data.quantity==='seebeck'?-1e100:data.quantity==='resistivity'?Number.MIN_VALUE:0,1e100);value=convertQuantity({value:p.value,unit:data.unit as string},target).value;number(value,data.quantity==='seebeck'?-1e100:data.quantity==='resistivity'?Number.MIN_VALUE:0,1e100);
        if(data.quantity==='resistivity'){const reciprocal=1/value;if(!Number.isFinite(reciprocal)||reciprocal===0||reciprocal>1e100)fail('resistivityReciprocalRange','UNSUPPORTED_CAPABILITY');}}
      else convertQuantity({value:0,unit:data.unit as string},target);
      return {temperatureK,value,inputValue:p.value as number|null,sourceIndex};}).sort((a,b)=>a.temperatureK-b.temperatureK);
    const result=freeze({...JSON.parse(JSON.stringify(value)) as TransportCurveInput,unit:target,temperatureUnit:'K' as const,context:{...context,carrierConcentration:concentration} as CanonicalTransportCurve['context'],samples,uncertainty,
      normalization:{inputQuantity:data.quantity as TransportQuantity,inputUnit:data.unit as string,inputTemperatureUnit:data.temperatureUnit as string,curveSHA256:digest,approvalScope:scope}});
    const token=Object.freeze({kind:'native-thermoelectric-curve' as const});this.#issued.set(token,result);return token;
  }
  curve(token:TransportCurveToken):Readonly<CanonicalTransportCurve>{const value=token&&this.#issued.get(token);if(!value)fail('token','REFERENCE_NOT_ADMITTED');return value;}
}
