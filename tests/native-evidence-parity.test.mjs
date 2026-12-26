import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

// Static imports only. Discovery data is never evaluated as a module or function.
import { inspectPeriodicOrbitalCoverage, dispatchPeriodicOrbitalCoverageAgent } from '../packages/sdk/src/periodic-orbital-coverage.mjs';
import { inspectPeriodicSubspaceReview, dispatchPeriodicSubspaceReviewAgent } from '../packages/sdk/src/periodic-subspace-review.mjs';
import { inspectPeriodicTransportReview, dispatchPeriodicTransportReviewAgent } from '../packages/sdk/src/periodic-transport-review.mjs';
import { freezeBandReferenceProtocol, preflightBandReference, dispatchPeriodicBandReferenceAgent } from '../packages/sdk/src/periodic-reference-freeze.mjs';
import { inspectDFTBParameterCoverage, dispatchDFTBParameterCoverageAgent } from '../packages/sdk/src/dftb-parameter-preflight.mjs';
import { inspectMaterialsCloudProducts, dispatchMaterialsCloudProductsAgent } from '../packages/sdk/src/materials-cloud-product-inventory.mjs';
import { inspectMolecularLevels } from '../packages/sdk/src/molecular-levels-native.mjs';
import { dispatchMolecularLevelsAgent } from '../packages/sdk/src/molecular-levels-agent.mjs';
import { createAbsorberStudy } from '../packages/sdk/src/absorber-study.mjs';
import { createThermoelectricScreen } from '../packages/sdk/src/thermoelectric-screen.mjs';

const reference=JSON.parse(readFileSync(new URL('../docs/native-evidence-contracts.json',import.meta.url),'utf8'));
const inventory={retention:[],records:[]};
const absorber=await createAbsorberStudy(inventory);
const transport=createThermoelectricScreen(inventory);
const referenceMock={locks:[],split:null,manifestText:'{"synthetic":true}'};
const requestMock={protocol:referenceMock,observations:[],expectedFreezeSHA256:'1'.repeat(64)};
let checked=0;

async function rejectsInBoth(native,wire,arg,expected='VALIDATION_FAILED',operation=null) {
  const name=native===absorber.inspect?'createAbsorberStudy.inspect':
    native===transport.inspect?'createThermoelectricScreen.inspect':native.name;
  const matches=reference.methods.filter(row=>row.native.endsWith('#'+name)&&row.operation===operation);
  assert.equal(matches.length,1);
  const contract=matches[0];
  const input=operation==='freeze'?{operation,protocol:arg}:operation==='preflight'?{operation,request:arg}:arg;
  const packet={protocolVersion:1,requestId:'probe1',method:contract.method,arguments:[input]};
  const before=JSON.stringify(packet);
  const dispatch=async body=>JSON.parse(await wire(JSON.stringify(body)));
  function failure(reply,code) {
    assert.equal(reply.ok,false);
    assert.equal(reply.protocolVersion,1);
    assert.equal(reply.method,contract.method);
    assert.equal(reply.error.code,code);
    assert(contract.errorCodes.includes(code));
    assert(!Object.hasOwn(reply,'value'));
    assert.deepEqual(reply.error.diagnostics,[]);
  }
  // The absorber dispatcher intentionally narrows private native evidence errors.
  const nativeCode=native===absorber.inspect?'INVALID_EVIDENCE':expected;
  await assert.rejects(async()=>native(arg),err=>err.code===nativeCode);
  failure(await dispatch(packet),expected);
  assert.equal(JSON.stringify(packet),before);
  failure(await dispatch(contract.example),'VALIDATION_FAILED');
  failure(await dispatch({...packet,method:'constructor'}),'VALIDATION_FAILED');
  failure(await dispatch({...packet,arguments:[input,input]}),'VALIDATION_FAILED');
  failure(await dispatch({...packet,operator:'unbound'}),'VALIDATION_FAILED');
  const abort=AbortSignal.abort();
  await assert.rejects(async()=>native(arg,abort),err=>err.code==='CANCELLED');
  failure(JSON.parse(await wire(before,abort)),'CANCELLED');
  checked++;
}

test('periodic projection coverage · missing selection',()=>rejectsInBoth(
  inspectPeriodicOrbitalCoverage,dispatchPeriodicOrbitalCoverageAgent,{selection:{},candidates:[]}));
test('subspace comparison · an incomplete pair stays missing',()=>rejectsInBoth(
  inspectPeriodicSubspaceReview,dispatchPeriodicSubspaceReviewAgent,{selection:{},records:[{}]}));
test('transport metadata · zero reports',()=>rejectsInBoth(
  inspectPeriodicTransportReview,dispatchPeriodicTransportReviewAgent,{selected:{},reports:[]}));
test('reference freeze · synthetic text cannot replace the registered manifest',()=>rejectsInBoth(
  freezeBandReferenceProtocol,dispatchPeriodicBandReferenceAgent,referenceMock,'MANIFEST_MISMATCH','freeze'));
test('reference preflight · no manufactured points or accepted manifest',()=>rejectsInBoth(
  preflightBandReference,dispatchPeriodicBandReferenceAgent,requestMock,'MANIFEST_MISMATCH','preflight'));
test('parameter coverage · no requests',()=>rejectsInBoth(
  inspectDFTBParameterCoverage,dispatchDFTBParameterCoverageAgent,{selections:[],lookup:{},releases:[]}));
test('supplied products · invalid retention ceiling',()=>rejectsInBoth(
  inspectMaterialsCloudProducts,dispatchMaterialsCloudProductsAgent,{selection:{},candidates:[],retain:33,purpose:'local-review'}));
test('molecular levels · no selected atoms',()=>rejectsInBoth(
  inspectMolecularLevels,dispatchMolecularLevelsAgent,{selection:{},report:{}}));
test('absorber study · empty request',()=>rejectsInBoth(
  absorber.inspect,absorber.dispatch,{selections:[]}));
test('transport screen · empty request',()=>rejectsInBoth(
  transport.inspect,transport.dispatch,{selections:[]}));

test('no retained scientific evidence from empty inventories',async()=>{
  const binding={candidateId:'a',phaseId:'p',inputSHA256:'1'.repeat(64),temperatureK:303,
    orientation:'isotropic-polycrystal',spectrumSHA256:'2'.repeat(64),methodSHA256:'3'.repeat(64)};
  const query={selections:[{binding,route:'finite-band',thicknessesM:[1e-6,2e-6]}]};
  const absent={selections:[{recordId:'absent',target:{}}]};
  for (const [subject,input,reason] of [[absorber,query,'NO_RECORD'],[transport,absent,'MISSING_RETAINED_RECORD']]) {
    const method=reference.methods.find(c=>c.native.endsWith(subject===absorber?'#createAbsorberStudy.inspect':'#createThermoelectricScreen.inspect')).method;
    const body={protocolVersion:1,method,requestId:'probe1',arguments:[input]};
    const native=await subject.inspect(input);
    const reply=JSON.parse(await subject.dispatch(JSON.stringify(body)));
    assert.equal(reply.ok,true);
    assert.equal(reply.requestId,'probe1');
    assert.equal(reply.method,method);
    assert.deepEqual(reply.value,native);
    const rows=subject===absorber?native.rows[0].points:native.rows;
    assert.equal(rows.length,subject===absorber?2:1);
    assert(rows.every(row=>row.reason===reason&&!row.evidence&&!row.result));
    assert.equal(native.executed,false);
  }
});
test.after(()=>assert.equal(checked,10));
