import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import { validateProductSpec } from '../packages/core/src/process.ts';
import { validatePropertyRecord, validatePropertyConditions, assessPropertyApplicability } from '../packages/core/src/properties.ts';

const path = name=>new URL('../packages/'+name,import.meta.url);
const source = name=>readFileSync(path(name),'utf8').replaceAll('\r\n','\n');
const pin = (name,expected)=>{
  const body=source(name);
  assert.equal(createHash('sha256').update(body).digest('hex'),expected,name);
  return body;
};
const validators={validateProvenance:p=>p.origin==='synthetic_fixture' && p.phaseMatch==='exact'};
const conditions={temperature:{value:300,unit:'K'},pressure:{value:1,unit:'Pa'},direction:'xx',
  tensorConvention:'declared',form:'powder',measurementMethod:'fixture'};
function sample(propertyId,unit,value){
  return {id:'control',subject:{id:'sample-a',kind:'specimen'},propertyId,unit,conditions,
    method:{id:'fixture',version:'v1'},value:{kind:'scalar',value:{status:'known',value}},
    uncertainty:{kind:'unknown',reasons:['no uncertainty study']},
    provenance:{sources:[],methodId:'fixture',methodVersion:'v1',origin:'synthetic_fixture',phaseMatch:'exact'},
    applicability:{requiredConditions:[],limitations:[]}};
}

test('signed expansion remains independent of absolute temperature and nonnegative strength and porosity',()=>{
  pin('core/src/properties.ts','33e9dbb06b630d3ac8854fbc887f6358dc1feb812bd31494b0c3620955f20f91');
  const signed=sample('linear_thermal_expansion','1/K',-1);
  assert.equal(validatePropertyRecord(signed,validators).value.value.value,-1);
  for(const key of ['direction','tensorConvention','measurementMethod']){
    const query={subject:signed.subject,propertyId:signed.propertyId,unit:signed.unit,
      conditions:{...conditions,[key]:'another'}};
    assert(assessPropertyApplicability(signed,query,validators).reasons.some(r=>r.field==='conditions.'+key));
  }
  for(const [name,unit] of [['flexural_strength','Pa'],['total_porosity','1']]){
    assert.throws(()=>validatePropertyRecord(sample(name,unit,-1),validators));
    const positive=sample(name,unit,1);
    const {subject,propertyId}=positive;
    const check=(context,who=subject)=>assessPropertyApplicability(positive,
      {subject:who,propertyId,unit,conditions:context},validators);
    assert.equal(check(conditions).status,'applicable');
    const {pressure,...partial}=conditions;
    const missing=check(partial);
    assert.equal(missing.status,'unknown');
    assert(missing.reasons.some(r=>r.field==='conditions.pressure'));
    assert.notEqual(check({...conditions,measurementMethod:'different'}).status,'applicable');
    assert.notEqual(check(conditions,{...subject,id:'sample-b'}).status,'applicable');
  }
  assert.throws(()=>validatePropertyRecord({...signed,unit:'K'},validators));
  assert.throws(()=>validatePropertyConditions({temperature:{value:1,unit:'1/K'}}));
});

test('process and property declarations preserve omitted and explicit electrical boundaries',()=>{
  const body=pin('core/src/process.ts','77716da5791184ba42579aec8742203e3cb9330d0bcdca098b5da52d411e4c36');
  // These two output-assessment branches are inspected as text only.
  assert(body.includes("actual === undefined) add('conditions', 'unknown', 'PROPERTY_CONTEXT_MISSING'"));
  assert(body.includes("requested !== actual) add('conditions', 'unknown', 'PROPERTY_CONTEXT_MISMATCH'"));
  const absent={status:'unknown',reasons:['synthetic gap']};
  const base={id:'control',target:{compositionId:'c',phaseId:'p',phaseMatchPolicy:'exact'},
    form:absent,grade:absent,dimensions:[],minimumPurity:'1',acceptedQuantity:absent};
  for(const ctx of [{},{electricalBoundary:'open-circuit'},{electricalBoundary:'closed-circuit'},
    {electricalBoundary:'unknown'}]){
    validatePropertyConditions(ctx);
    assert.deepEqual(validateProductSpec({...base,propertyConditions:ctx}).propertyConditions,ctx);
  }
  for(const ctx of [{electricalBoundary:''},{electricalBoundary:null},{electricalBoundary:1},{electricalBound:'open-circuit'}]){
    assert.throws(()=>validatePropertyConditions(ctx));
    assert.throws(()=>validateProductSpec({...base,propertyConditions:ctx}));
  }
  const zt=sample('zt','1',1);
  zt.conditions={...conditions,contribution:'total',electricalBoundary:'open-circuit',doping:'undoped',
    carrierType:'n-type',carrierConcentration:{value:1,unit:'1/m3'}};
  const compare=ctx=>assessPropertyApplicability(zt,{subject:zt.subject,propertyId:'zt',unit:'1',
    conditions:ctx},validators);
  assert.equal(compare(zt.conditions).status,'applicable');
  const unresolved={...zt,conditions:{...zt.conditions,electricalBoundary:'unknown'}};
  const sameUnknown=assessPropertyApplicability(unresolved,{subject:zt.subject,propertyId:'zt',unit:'1',
    conditions:unresolved.conditions},validators);
  assert.equal(sameUnknown.status,'unknown');
  assert(sameUnknown.reasons.some(r=>r.field==='conditions.electricalBoundary'));
  const {electricalBoundary,...thermal}=zt.conditions;
  assert.throws(()=>validateProductSpec({...base,propertyConditions:{...thermal,thermalBoundary:electricalBoundary}}));
  const {electricalBoundary:omitted,...partial}=zt.conditions;
  assert.equal(compare(partial).status,'unknown');
  assert(compare(partial).reasons.some(r=>r.field==='conditions.electricalBoundary'));
  assert.equal(compare({...zt.conditions,contribution:'lattice'}).status,'unknown');
  for(const electricalBoundary of ['closed-circuit','unknown']){
    const result=compare({...zt.conditions,electricalBoundary});
    assert.equal(result.status,'unknown');
    assert(result.reasons.some(r=>r.field==='conditions.electricalBoundary'));
  }
});

test('static only: elastic source and density exclusions retain separate identities',()=>{
  const body=pin('ceramics/src/elastic.ts','70949c9f8252d0e95d573dea567921f4b1a8195784faf2a3ad2b61ade90c9b4d');
  for(const label of ['UNSPECIFIED_TEMPERATURE_REQUIRES_COMMON_SOURCE','UNSPECIFIED_TEMPERATURE_DENSITY_JOIN_UNSUPPORTED',
    'EXPLICIT_EQUILIBRIUM_VOLUME_REQUIRED','BULK_AND_SHEAR_REQUIRED','DECLARED_CONTEXT_MISMATCH']){
    assert(body.includes("'"+label+"'"),label);
  }
  assert(body.includes('terms.some(term => term.sourceIdentity !== terms[0].sourceIdentity)'));
  assert(body.includes('Object.keys(data).some(key => !fields.includes(key))'));
  assert(body.includes("object(thermodynamic, ['kind'])"));
  assert(body.includes("static-electronic-calculation-no-temperature-model"));
  assert(body.includes("if (context.thermodynamic?.kind === 'temperature-unspecified'"));
});

test('static only: catalogue guards keep order, uniqueness and last-operation cost identity',()=>{
  const body=pin('data/src/catalogue.ts','464e298d010c83e040c60311ea91d83bf8c9e69f43c686ea80dd4d4c2b203779');
  for(const clause of [
    '![1, 2].includes(binding.allowedProducerIds.length)',
    'new Set(binding.allowedProducerIds).size !== binding.allowedProducerIds.length',
    'binding.outputSpecimenId !== record.specimenId',
    'binding.processingHistoryIds.length !== binding.allowedProducerIds.length',
    'canonicalPackJson(catalogue.scope.allowedProducerIds) !== canonicalPackJson(binding.allowedProducerIds)',
    'flow.operations.length !== binding.allowedProducerIds.length',
    'flow.operations.at(-1)?.id !== binding.stableCostOperationId',
    'flow.operations.at(-1)?.recipe.id !== record.recipeId',
    'matches.length !== 1','operation.recipe.id !== (binding.processingHistoryIds as unknown[])[index]',
    'canonicalPackJson(operation.recipe) !== canonicalPackJson(matches[0].recipe)',
    'canonicalPackJson(operation.reaction ?? null) !== canonicalPackJson(matches[0].reaction ?? null)'
  ]) assert(body.includes(clause),clause);
  for(const [kind,record] of Object.entries({compositions:'Composition',phases:'Phase',structures:'Structure',specimens:'Specimen',properties:'PropertyRecord'}))
    assert(body.includes("get(kind: '"+kind+"', id: string): "+record+";"));
});
