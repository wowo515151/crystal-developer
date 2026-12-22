import { inspectJson, JsonWireError } from '../../contracts/src/json.ts';
import { isContractResourceLimit } from '../../contracts/src/validation-fault.ts';
import type { BridgeRequest, BridgeResponse, JsonValue, ProtocolError } from '../../contracts/generated/dtos.js';

export type StandaloneValidator = ((value: unknown) => boolean) & { errors?: readonly unknown[] | null };
export interface BridgeMethod {
  name: string; surface: string; execution: string; availability: string;
  requestSchema: string; responseSchema: string;
}

/** Trusted guest bootstrap. User objects are inspected/encoded INSIDE the VM. */
export const guestSdkFactorySource = String.raw`(function(random, inputsJSON, methodsJSON, invoke) {
  "use strict";
  const parse=JSON.parse, quote=JSON.stringify, keys=Reflect.ownKeys, descriptor=Object.getOwnPropertyDescriptor;
  const proto=Object.getPrototypeOf, isArray=Array.isArray, isFiniteNumber=Number.isFinite;
  const objectProto=Object.prototype, arrayProto=Array.prototype, freezeObject=Object.freeze, ErrorCtor=Error;
  const freeze=value=>{
    if(value&&typeof value==="object"){for(const key of keys(value))freeze(value[key]);freezeObject(value);}
    return value;
  };
  class WireProblem extends ErrorCtor { constructor(code,message){super(message);this.code=code;} }
  const encode=value=>{
    let bytes=0,nodes=0;const active=new Set();
    const add=count=>{bytes+=count;if(bytes>1046528)throw new WireProblem("RESOURCE_LIMIT","Guest RPC byte quota exceeded.");};
    const string=value=>{
      add(2);
      for(let i=0;i<value.length;i++){
        const code=value.charCodeAt(i);
        if(code>=0xd800&&code<=0xdbff){const next=value.charCodeAt(++i);if(!(next>=0xdc00&&next<=0xdfff))throw new WireProblem("SERIALIZATION_INVALID","Invalid Unicode.");add(4);}
        else if(code>=0xdc00&&code<=0xdfff)throw new WireProblem("SERIALIZATION_INVALID","Invalid Unicode.");
        else if(code===34||code===92)add(2);
        else if(code<32)add(code===8||code===9||code===10||code===12||code===13?2:6);
        else add(code<128?1:code<2048?2:3);
      }
      return quote(value);
    };
    const visit=(value,depth)=>{
      if(++nodes>25000||depth>32)throw new WireProblem("RESOURCE_LIMIT","Guest RPC shape quota exceeded.");
      if(value===null){add(4);return "null";}
      if(typeof value==="string")return string(value);
      if(typeof value==="boolean"){add(value?4:5);return value?"true":"false";}
      if(typeof value==="number"){if(!isFiniteNumber(value))throw new WireProblem("SERIALIZATION_INVALID","Non-finite number.");const text=String(value);add(text.length);return text;}
      if(typeof value!=="object"||active.has(value))throw new WireProblem("SERIALIZATION_INVALID","Expected acyclic JSON data.");
      active.add(value);let result="";
      if(isArray(value)){
        if(proto(value)!==arrayProto)throw new WireProblem("SERIALIZATION_INVALID","Non-ordinary array.");
        const length=descriptor(value,"length").value;
        if(length>10000)throw new WireProblem("RESOURCE_LIMIT","Array quota exceeded.");
        if(keys(value).length!==length+1)throw new WireProblem("SERIALIZATION_INVALID","Sparse/extended array.");
        add(2+Math.max(0,length-1));result="[";
        for(let i=0;i<length;i++){const item=descriptor(value,String(i));if(!item||!("value" in item))throw new WireProblem("SERIALIZATION_INVALID","Array accessor.");if(i)result+=",";result+=visit(item.value,depth+1);}
        result+="]";
      }else{
        if(proto(value)!==objectProto&&proto(value)!==null)throw new WireProblem("SERIALIZATION_INVALID","Non-plain object.");
        const names=keys(value);if(names.length>1024)throw new WireProblem("RESOURCE_LIMIT","Property quota exceeded.");
        add(2+Math.max(0,names.length-1));result="{";let index=0;
        for(const key of names){
          if(typeof key!=="string"||key==="__proto__"||key==="prototype"||key==="constructor")throw new WireProblem("SERIALIZATION_INVALID","Forbidden JSON property.");
          const item=descriptor(value,key);
          if(!item||!("value" in item)||!item.enumerable)throw new WireProblem("SERIALIZATION_INVALID","Object accessor/hidden data.");
          if(index++)result+=",";result+=string(key);add(1);result+=":"+visit(item.value,depth+1);
        }
        result+="}";
      }
      active.delete(value);return result;
    };
    return visit(value,0);
  };
  const sdk=Object.create(null);sdk.random=freezeObject(random);sdk.inputsSnapshot=freeze(parse(inputsJSON));
  const names=parse(methodsJSON);
  for(let index=0;index<names.length;index++){
    const path=names[index],parts=path.split(".");let parent=sdk;
    for(const key of parts.slice(0,-1))parent=parent[key]||=(Object.create(null));
    if(typeof invoke!=="function"){
      parent[parts[parts.length-1]]=async function unavailable(){const error=new ErrorCtor(path+" is unavailable in this runtime foundation.");error.name="CapabilityUnavailableError";error.code="UNAVAILABLE";throw error;};
    }else{
      parent[parts[parts.length-1]]=async function capability(...args){
        let payload,invalid=false;
        try{payload=encode(args);}catch(error){invalid=true;const code=error instanceof WireProblem?error.code:"SERIALIZATION_INVALID";payload='{"code":'+quote(code)+',"message":"Guest arguments are not bounded JSON data."}';}
        const response=parse(await invoke(index,payload,invalid));
        if(!response.ok){const error=new ErrorCtor(response.error.message);error.name="CapabilityError";error.code=response.error.code;error.details=response.error.details;throw error;}
        return freeze(response.value);
      };
    }
  }
  return freeze(sdk);
})`;
export interface BridgeContracts {
  registry: { protocolVersion: number; methods: readonly BridgeMethod[] };
  validators: Readonly<Record<string, StandaloneValidator>>;
}
export interface BridgeLimits { maxPending: number; maxCalls: number; maxMessageBytes: number }
export interface BridgeOutcome {
  requestId: string; method: string; state: 'fulfilled' | 'rejected' | 'cancelled';
  error?: { code: ProtocolError['code']; message: string };
}
export interface BridgeReport {
  issued: number; pending: number; ignoredResponses: number; closed: boolean;
  outcomes: BridgeOutcome[]; truncated: boolean;
}
export const defaultBridgeLimits: Readonly<BridgeLimits> = Object.freeze({ maxPending: 32, maxCalls: 2000, maxMessageBytes: 1048576 });
export class BridgeFault extends Error {
  readonly code: ProtocolError['code'];
  constructor(code: ProtocolError['code'], message: string) { super(message); this.name = 'BridgeFault'; this.code = code; }
}
export function protocolError(error: unknown): ProtocolError {
  return { code: error instanceof BridgeFault ? error.code : error instanceof JsonWireError ? error.code : 'INTERNAL_ERROR',
    message: (error instanceof Error ? error.message : 'Capability failed.').slice(0,4096) || 'Capability failed.', diagnostics: [] };
}
export function capabilityToken(): string {
  const bytes = new Uint8Array(32); globalThis.crypto.getRandomValues(bytes);
  return [...bytes].map(value => value.toString(16).padStart(2,'0')).join('');
}
function limits(input?: Partial<BridgeLimits>): BridgeLimits {
  const value = { ...defaultBridgeLimits, ...input };
  for (const key of Object.keys(value) as (keyof BridgeLimits)[])
    if (!Object.hasOwn(defaultBridgeLimits,key) || !Number.isSafeInteger(value[key]) || value[key] < 1 || value[key] > defaultBridgeLimits[key])
      throw new BridgeFault('INVALID_REQUEST','Invalid bridge limit.');
  return value;
}
function wire(value: unknown, maxBytes: number): void {
  inspectJson(value,{maxBytes,maxDepth:32,maxNodes:25000,maxArrayLength:10000,maxProperties:1024});
}
function validate(contracts: BridgeContracts, name: string, value: unknown): void {
  const validator = contracts.validators['validate' + name.split(':').at(-1)];
  if (typeof validator !== 'function') throw new BridgeFault('INTERNAL_ERROR','Standalone contract validator unavailable.');
  if (!validator(value)) {
    if (isContractResourceLimit(validator)) throw new BridgeFault('RESOURCE_LIMIT', 'Native contract validation exceeded its work or wire budget.');
    throw new BridgeFault('VALIDATION_FAILED','Capability payload does not match ' + name.split(':').at(-1) + '.');
  }
}
function methods(contracts: BridgeContracts): Map<string,BridgeMethod> {
  if (contracts.registry.protocolVersion !== 1) throw new BridgeFault('INTERNAL_ERROR','Unsupported registry protocol.');
  const result = new Map<string,BridgeMethod>();
  for (const method of contracts.registry.methods) {
    if (method.surface !== 'sdk' || method.execution !== 'async' || method.name === 'random') continue;
    if (!/^[A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*){0,3}$/.test(method.name) || method.name.length > 128 || result.has(method.name))
      throw new BridgeFault('INTERNAL_ERROR','Invalid fixed capability registry.');
    result.set(method.name,{...method});
  }
  if (result.size > 128) throw new BridgeFault('INTERNAL_ERROR','Capability registry exceeds limit.');
  return result;
}
function failed(runId: string, requestId: string, error: unknown): BridgeResponse {
  return {protocolVersion:1,runId,requestId,ok:false,error:protocolError(error)};
}
function dataString(value: unknown, key: string): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value,key);
  return descriptor && 'value' in descriptor && typeof descriptor.value === 'string' ? descriptor.value : undefined;
}
function canonicalJSON(value:unknown):string {
  if(value===null||typeof value!=='object'){
    const text=JSON.stringify(value);if(text===undefined)throw new BridgeFault('SERIALIZATION_INVALID','Expected JSON reference metadata.');return text;
  }
  if(Array.isArray(value))return '['+value.map(canonicalJSON).join(',')+']';
  const object=value as Record<string,unknown>;
  return '{'+Object.keys(object).sort().map(key=>JSON.stringify(key)+':'+canonicalJSON(object[key])).join(',')+'}';
}
function schemaName(schema:string):string {
  if(!/^urn:crystal:v1:[A-Za-z][A-Za-z0-9]*$/.test(schema))throw new BridgeFault('INTERNAL_ERROR','Unknown ownership schema namespace.');
  return schema.split(':').at(-1)!;
}
/** Select only explicit typed reference positions AFTER the generated wire validator. */
function argumentReferences(schema:string,args:unknown,contracts:BridgeContracts):unknown[] {
  const tuple=args as Record<string,unknown>[];
  switch(schemaName(schema)){
    case 'SharedStudyReadArguments':case 'SharedStudyCostReadArguments':case 'NistSeebeckComparisonReadArguments':
    case 'LiuDetectorResponseReadArguments':case 'ChainEFixtureArguments':case 'ChainEProjectInspectArguments':
    case 'ChainAGraphArguments':case 'ChainAGraphProjectInspectArguments':
    case 'SyntheticCeramicArguments':case 'SyntheticCeramicProjectInspectArguments':
    case 'SyntheticThermalArguments':case 'SyntheticThermalProjectInspectArguments':
    case 'SyntheticSLMEArguments':case 'SyntheticSLMEProjectInspectArguments':
    case 'SyntheticZTArguments':case 'SyntheticZTProjectInspectArguments':
    case 'StartAcquiredChainACampaignSessionArguments':case 'ResumeAcquiredChainACampaignSessionArguments':case 'GetAcquiredChainACampaignSessionArguments':case 'CloseAcquiredChainACampaignSessionArguments':return [];
    case 'AcquiredChainACampaignArguments':case 'AcquiredChainACampaignProjectInspectArguments':case 'PublicChainEArguments':case 'PublicChainEProjectInspectArguments':return [];
    case 'AcquiredChainDArguments':case 'AcquiredChainDProjectInspectArguments':case 'ChainFComparisonArguments':case 'ChainFComparisonInspectArguments':return [];
    case 'ChainAArguments':case 'ChainAProjectInspectArguments':case 'ChainFArguments':case 'ChainFProjectInspectArguments':case 'ChainDFixtureArguments':case 'ChainDProjectInspectArguments':return[];
    case 'CatalogDescribeArguments':case 'ResultsPageArguments':return[tuple[0]];
    case 'MaterialsGetArguments':return tuple[0].catalog===undefined?[]:[tuple[0].catalog];
    case 'MaterialsSearchArguments':case 'PropertiesDeriveArguments':return[tuple[0].catalog];
    case 'PropertiesSelectArguments':case 'PropertiesSelectConditionedArguments':case 'RecipesFindArguments':return[tuple[0].catalog,tuple[0].subjects??tuple[0].targets];
    case 'SynthesisPlanArguments':case 'SynthesisPlanThermoelectricLegArguments':return[tuple[0].catalog,tuple[0].targets,tuple[0].scenario];
    case 'SynthesisValidateArguments':case 'CostEvaluateArguments':case 'CostSensitivityArguments':return[tuple[0].routes,tuple[0].scenario];
    case 'RankParetoArguments':case 'RankScoreArguments':return[tuple[0].rows];
    case 'ResultsSelectArguments':return[tuple[0].data];
    // Full chemistry records, input IDs and immutable prior artifact IDs are data.
    // Native handlers resolve their source/rights/bindings; nested id/runId JSON is not a handle.
    case 'ChemistryBalanceArguments':case 'ChemistryValidateReactionArguments':case 'ResultsOpenArtifactArguments':return[];
    case 'ViewScatterArguments':case 'ViewLineArguments':return[tuple[0].data,...(tuple[0].highlight===undefined?[]:[tuple[0].highlight])];
    case 'ViewTableArguments':case 'OutputTableArguments':{
      // TableData is a validated oneOf(CollectionRef,InlineTable). Inline rows
      // are ordinary JsonRecord data, even when they contain id/runId keys.
      const validator=contracts.validators.validateCollectionRef;
      if(typeof validator!=='function')throw new BridgeFault('INTERNAL_ERROR','Collection reference validator unavailable.');
      return validator(tuple[0].data)?[tuple[0].data]:[];
    }
    case 'CatalogOpenArguments':case 'InputsCostScenarioArguments':case 'ViewCrystalArguments':case 'ViewRoutesArguments':case 'ViewCostsArguments':case 'OutputJsonArguments':case 'LogArguments':return[];
    default:throw new BridgeFault('INTERNAL_ERROR','Typed ownership policy is not defined for '+schemaName(schema)+'.');
  }
}
/** Explicit native registration is authority; a copied/guessed ID is not. */
export class RunHandleRegistry {
  readonly runId: string;
  #handles = new Map<string,string>();
  constructor(runId: string) { this.runId=runId; }
  register(ref: JsonValue): void {
    wire(ref,1048576);
    if (!ref || Array.isArray(ref) || typeof ref !== 'object' || typeof ref.id !== 'string' || ref.runId !== this.runId) throw new BridgeFault('HANDLE_INVALID','Invalid run handle registration.');
    const canonical=canonicalJSON(ref), prior=this.#handles.get(ref.id);
    if (prior && prior !== canonical) throw new BridgeFault('HANDLE_INVALID','Handle identity was rebound.');
    this.#handles.set(ref.id,canonical);
  }
  validateReference(value:unknown):void {
    wire(value,1048576);
    if(!value||typeof value!=='object'||Array.isArray(value))throw new BridgeFault('HANDLE_INVALID','Expected a typed run reference.');
    const ref=value as Record<string,unknown>;
    if(ref.runId!==this.runId||typeof ref.id!=='string'||this.#handles.get(ref.id)!==canonicalJSON(ref))
      throw new BridgeFault('HANDLE_INVALID','Handle is unknown, stale or belongs to another run.');
  }
  validateArguments(schema:string,value:unknown,contracts:BridgeContracts):void {
    for(const ref of argumentReferences(schema,value,contracts))this.validateReference(ref);
  }
  validateReturned(schema:string,value:unknown,register=false):void {
    switch(schemaName(schema)){
      case 'CatalogRef':case 'ScenarioRef':case 'CollectionRef':case 'ArtifactSummary':
      case 'MaterialCollectionRef':case 'PropertyCollectionRef':case 'RecipeCollectionRef':case 'RouteCollectionRef':
      case 'TargetRouteOutcomeCollectionRef':case 'EvaluationCollectionRef':case 'CostCollectionRef':case 'GenericCollectionRef':
        if(register)this.register(value as JsonValue);else this.validateReference(value);return;
      case 'SearchResult':case 'RecipeSearchResult':case 'ResultSelectionResult':{
        const result=value as Record<string,unknown>;
        for(const ref of [result.matches,result.unknown])if(register)this.register(ref as JsonValue);else this.validateReference(ref);return;
      }
      case 'PropertySelectionResult':{
        const result=value as Record<string,unknown>;
        for(const ref of [result.selected,result.unknown])if(register)this.register(ref as JsonValue);else this.validateReference(ref);return;
      }
      case 'RouteSearchResult':{
        const result=value as Record<string,unknown>;
        for(const ref of [result.routes,result.targets])if(register)this.register(ref as JsonValue);else this.validateReference(ref);return;
      }
      case 'RankingResult':{
        const result=value as Record<string,unknown>;
        for(const ref of [result.frontier,result.dominated,result.unknown])if(register)this.register(ref as JsonValue);else this.validateReference(ref);return;
      }
      case 'RouteValidationResult':{
        const result=value as Record<string,unknown>;
        for(const ref of [result.valid,result.failed,result.unknown])if(register)this.register(ref as JsonValue);else this.validateReference(ref);return;
      }
      case 'SensitivityResult':{
        const ref=(value as Record<string,unknown>).rows;if(register)this.register(ref as JsonValue);else this.validateReference(ref);return;
      }
      case 'ScoreResult':{
        const result=value as Record<string,unknown>;
        for(const ref of [result.ranked,result.unknown])if(register)this.register(ref as JsonValue);else this.validateReference(ref);return;
      }
      case 'RunEvent':
        if((value as Record<string,unknown>).runId!==this.runId)throw new BridgeFault('INVALID_REQUEST','Returned event belongs to another run.');return;
      // Comparison wire values contain portable evidence, never native handles.
      case 'AcquiredChainACampaignSessionResult':case 'AcquiredChainACampaignSessionStatus':case 'AcquiredChainACampaignWire':case 'PublicChainEWire':case 'ChainFComparisonWire':case 'JsonRecord':case 'MaterialRecord':case 'ResultPage':case 'ViewAck':
      case 'PropertyDerivationResult':case 'ReactionValidationResult':case 'ReactionBalanceResult':return;
      default:throw new BridgeFault('INTERNAL_ERROR','Typed result ownership policy is not defined for '+schemaName(schema)+'.');
    }
  }
  clear(): void { this.#handles.clear(); }
}
export interface CapabilityContext {
  readonly runId: string; readonly requestId: string; readonly signal: AbortSignal; readonly handles: RunHandleRegistry;
}
export type CapabilityHandler = (args: readonly JsonValue[], context: CapabilityContext)=>JsonValue|Promise<JsonValue>;
export interface BrokerConfig {
  runId: string; capabilityToken: string; contracts: BridgeContracts;
  handlers: ReadonlyMap<string,CapabilityHandler>; handles?: RunHandleRegistry; limits?: Partial<BridgeLimits>;
}
export class CapabilityBroker {
  #runId: string; #token: string; #contracts: BridgeContracts; #methods: Map<string,BridgeMethod>;
  #handlers: ReadonlyMap<string,CapabilityHandler>; #handles: RunHandleRegistry; #limits: BridgeLimits;
  #active = new Map<string,AbortController>(); #seen = new Set<string>(); #live=true; #epoch=0;
  #issued=0; #ignored=0;
  constructor(config: BrokerConfig) {
    if (!/^[0-9a-f]{64}$/.test(config.capabilityToken)) throw new BridgeFault('INVALID_REQUEST','A cryptographic 32-byte run token is required.');
    this.#runId=config.runId;this.#token=config.capabilityToken;this.#contracts=config.contracts;this.#methods=methods(config.contracts);
    this.#handlers=config.handlers;this.#handles=config.handles??new RunHandleRegistry(config.runId);this.#limits=limits(config.limits);
  }
  async dispatch(input: unknown): Promise<BridgeResponse> {
    const requestId=dataString(input,'requestId')??'request:invalid';
    let controller:AbortController|undefined;
    const epoch=this.#epoch;
    try {
      if (!this.#live) throw new BridgeFault('CANCELLED','Capability run is closed.');
      wire(input,this.#limits.maxMessageBytes);validate(this.#contracts,'BridgeRequest',input);
      const request=input as BridgeRequest;
      if (request.runId!==this.#runId || request.capabilityToken!==this.#token) throw new BridgeFault('INVALID_REQUEST','Invalid run capability authorization.');
      if (this.#seen.has(request.requestId)) throw new BridgeFault('IDEMPOTENCY_CONFLICT','Duplicate capability request.');
      const method=this.#methods.get(request.method);
      if (!method) throw new BridgeFault('UNSUPPORTED','Method is not an asynchronous SDK capability.');
      if (method.availability!=='implemented' || !this.#handlers.has(method.name)) throw new BridgeFault('UNAVAILABLE','Capability is unavailable.');
      validate(this.#contracts,method.requestSchema,request.arguments);this.#handles.validateArguments(method.requestSchema,request.arguments,this.#contracts);
      if (this.#active.size>=this.#limits.maxPending || this.#issued>=this.#limits.maxCalls) throw new BridgeFault('RESOURCE_LIMIT','Capability request quota exceeded.');
      this.#seen.add(request.requestId);this.#issued++;controller=new AbortController();this.#active.set(request.requestId,controller);
      const value=await this.#handlers.get(method.name)!(request.arguments,{runId:this.#runId,requestId:request.requestId,signal:controller.signal,handles:this.#handles});
      if (!this.#live || epoch!==this.#epoch || controller.signal.aborted) { this.#ignored++; throw new BridgeFault('CANCELLED','Late capability completion discarded.'); }
      wire(value,this.#limits.maxMessageBytes);validate(this.#contracts,method.responseSchema,value);this.#handles.validateReturned(method.responseSchema,value);
      const response:BridgeResponse={protocolVersion:1,runId:this.#runId,requestId:request.requestId,ok:true,value};
      wire(response,this.#limits.maxMessageBytes);validate(this.#contracts,'BridgeResponse',response);
      return response;
    } catch(error) { return failed(this.#runId,requestId,error); }
    finally { if (controller && this.#active.get(requestId)===controller) this.#active.delete(requestId); }
  }
  cancel(requestId: string): void { this.#active.get(requestId)?.abort(); }
  close(): void {
    if (!this.#live) return;this.#live=false;this.#epoch++;
    for (const controller of this.#active.values()) controller.abort();
    this.#active.clear();this.#seen.clear();this.#handles.clear();
  }
  safeSnapshot(): {issued:number;pending:number;ignored:number;closed:boolean} { return {issued:this.#issued,pending:this.#active.size,ignored:this.#ignored,closed:!this.#live}; }
}
export interface GuestBridgeConfig {
  contracts: BridgeContracts; capabilityToken: string; limits?: Partial<BridgeLimits>;
  send(request: BridgeRequest, complete: (response: unknown)=>void, signal: AbortSignal): void;
  onSession?(session: BridgeSession): void;
  onDrop?(reason: string): void;
}
interface Pending {
  method: BridgeMethod; controller: AbortController; resolve(response:BridgeResponse):void;
}
export class BridgeSession {
  readonly runId:string; readonly methodNames:readonly string[];
  #token:string;#config:GuestBridgeConfig;#methods:Map<string,BridgeMethod>;#limits:BridgeLimits;
  #pending=new Map<string,Pending>();#handles:RunHandleRegistry;#live=true;#epoch=0;#issued=0;#ignored=0;
  #outcomes:BridgeOutcome[]=[];#outcomeBytes=0;#truncated=false;
  constructor(runId:string,config:GuestBridgeConfig) {
    if (!/^[0-9a-f]{64}$/.test(config.capabilityToken)) throw new BridgeFault('INVALID_REQUEST','A cryptographic 32-byte run token is required.');
    this.runId=runId;this.#token=config.capabilityToken;this.#config=config;this.#methods=methods(config.contracts);
    this.methodNames=[...this.#methods.keys()];this.#limits=limits(config.limits);this.#handles=new RunHandleRegistry(runId);
  }
  get pendingCount():number{return this.#pending.size;}
  get live():boolean{return this.#live;}
  get callQuotaExceeded():boolean{return this.#issued>this.#limits.maxCalls;}
  #record(requestId:string,method:string,response:BridgeResponse):void {
    const outcome:BridgeOutcome={requestId,method,state:response.ok?'fulfilled':response.error.code==='CANCELLED'?'cancelled':'rejected',
      ...(!response.ok?{error:{code:response.error.code,message:response.error.message.slice(0,128)}}:{})};
    const bytes=new TextEncoder().encode(JSON.stringify(outcome)).length;
    if(this.#outcomes.length>=2048||this.#outcomeBytes+bytes>1048576){this.#truncated=true;return;}
    this.#outcomeBytes+=bytes;this.#outcomes.push(outcome);
  }
  rejectAttempt(method:string,error:unknown):{requestId:string;promise:Promise<BridgeResponse>;immediate?:BridgeResponse}{
    const requestId='request:'+ ++this.#issued;
    const response=failed(this.runId,requestId,error);this.#record(requestId,method,response);
    return {requestId,promise:Promise.resolve(response),immediate:response};
  }
  start(methodName:string,args:unknown):{requestId:string;promise:Promise<BridgeResponse>;immediate?:BridgeResponse}{
    const method=this.#methods.get(methodName);
    try {
      if(!this.#live)throw new BridgeFault('CANCELLED','Capability run is closed.');
      if(!method)throw new BridgeFault('UNSUPPORTED','Unknown asynchronous SDK method.');
      if(method.availability!=='implemented')throw new BridgeFault('UNAVAILABLE','Capability is unavailable.');
      if(this.#pending.size>=this.#limits.maxPending||this.#issued>=this.#limits.maxCalls)throw new BridgeFault('RESOURCE_LIMIT','Capability request quota exceeded.');
      wire(args,this.#limits.maxMessageBytes);validate(this.#config.contracts,method.requestSchema,args);this.#handles.validateArguments(method.requestSchema,args,this.#config.contracts);
    }catch(error){return this.rejectAttempt(methodName,error);}
    const requestId='request:'+ ++this.#issued;
    const request:BridgeRequest={protocolVersion:1,runId:this.runId,requestId,method:methodName as BridgeRequest['method'],arguments:args as BridgeRequest['arguments'],capabilityToken:this.#token};
    try {wire(request,this.#limits.maxMessageBytes);validate(this.#config.contracts,'BridgeRequest',request);}
    catch(error){const response=failed(this.runId,requestId,error);this.#record(requestId,methodName,response);return{requestId,promise:Promise.resolve(response),immediate:response};}
    const controller=new AbortController();
    const promise=new Promise<BridgeResponse>(resolve=>this.#pending.set(requestId,{method:method!,controller,resolve}));
    const epoch=this.#epoch;
    void Promise.resolve().then(()=>{
      if(!this.#live||epoch!==this.#epoch||!this.#pending.has(requestId))return;
      try {this.#config.send(request,response=>this.complete(response),controller.signal);}
      catch(error){this.complete(failed(this.runId,requestId,error));}
    });
    return{requestId,promise};
  }
  complete(input:unknown):boolean{
    if(!this.#live){this.#ignored++;this.#config.onDrop?.('closed');return false;}
    if(dataString(input,'runId')!==this.runId){this.#ignored++;this.#config.onDrop?.('wrong-run');return false;}
    const requestId=dataString(input,'requestId'), pending=requestId?this.#pending.get(requestId):undefined;
    if(!requestId||!pending){this.#ignored++;this.#config.onDrop?.('unknown-or-duplicate');return false;}
    let response:BridgeResponse;
    try{
      wire(input,this.#limits.maxMessageBytes);validate(this.#config.contracts,'BridgeResponse',input);response=input as BridgeResponse;
      if(response.ok){validate(this.#config.contracts,pending.method.responseSchema,response.value);this.#handles.validateReturned(pending.method.responseSchema,response.value,true);}
    }catch(error){response=failed(this.runId,requestId,error);}
    this.#pending.delete(requestId);this.#record(requestId,pending.method.name,response);pending.resolve(response);return true;
  }
  close(reason:ProtocolError=protocolError(new BridgeFault('CANCELLED','Capability run closed.'))):void{
    if(!this.#live)return;this.#live=false;this.#epoch++;
    for(const [requestId,pending] of this.#pending){
      pending.controller.abort();
      const response:BridgeResponse={protocolVersion:1,runId:this.runId,requestId,ok:false,error:reason};
      this.#record(requestId,pending.method.name,response);pending.resolve(response);
    }
    this.#pending.clear();this.#handles.clear();
  }
  safeSnapshot():BridgeReport{return{issued:this.#issued,pending:this.#pending.size,ignoredResponses:this.#ignored,closed:!this.#live,outcomes:this.#outcomes.map(item=>({...item,...(item.error?{error:{...item.error}}:{})})),truncated:this.#truncated};}
}
