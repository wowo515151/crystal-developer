import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectMaterialsProjectBandPair } from '../packages/sdk/src/materials-project-band-pair.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const command=fileURLToPath(new URL('../apps/headless/commands/materials-project-bands.mjs',import.meta.url));
function synthetic(sourceLabel='shared-source') {
  const data={schema:'mp-projected-band-slice@1',materialId:'mp-149',taskId:'mp-987654321',
    structureSHA256:sha('shared-structure'),methodSHA256:sha('synthetic-method'),sourceSHA256:sha(sourceLabel),
    rightsSHA256:sha('test-only'),sampling:'line',spin:'nonpolarized',
    coordinateConvention:'fractional-reciprocal-includes-2pi',energyUnit:'eV',energyZero:'synthetic-zero',
    siteIds:['site-1'],orbitals:['s'],kpoints:[[0,0,0]],bands:{1:[[1]]},projections:{1:[[[[0.25]]]]}};
  const sourceText=JSON.stringify(data);
  return {sourceText,expected:{materialId:data.materialId,taskId:data.taskId,
    structureSHA256:data.structureSHA256,exportSHA256:sha(sourceText)},
    selection:{spin:'nonpolarized',bandIndex:0,kIndex:0,siteId:'site-1',orbital:'s'}};
}
function cli(args) {
  const result=spawnSync(process.execPath,[command,...args],{encoding:'utf8',timeout:5000,
    env:{...process.env,NODE_OPTIONS:'',NODE_PATH:''},windowsHide:true});
  assert.ifError(result.error);
  return result;
}
function writePair(root,name,request) {
  const selection=join(root,`${name}-receipt.json`), slice=join(root,`${name}-slice.json`);
  writeFileSync(selection,JSON.stringify({expected:request.expected,selection:request.selection}),{flag:'wx'});
  writeFileSync(slice,request.sourceText,{flag:'wx'});
  return [selection,slice];
}

test('inspects two local pairs independently and identifies source and structure reuse',async t=>{
  const root=mkdtempSync(join(tmpdir(),'band-phase-pair-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const first=synthetic(),second=synthetic();
  const paths=[...writePair(root,'first',first),...writePair(root,'second',second)];
  const result=cli(['inspect-pair',...paths]);
  assert.equal(result.status,0,result.stderr);
  const output=JSON.parse(result.stdout);
  assert.deepEqual(output,await inspectMaterialsProjectBandPair([first,second]));
  assert.deepEqual(output.phases.map(x=>x.status),['inspected','inspected']);
  assert.deepEqual(output.reuse,{source:true,structure:true,phaseIdentity:'not-established',physicalComparison:'not-performed'});
});

test('retains the good phase when its sibling receipt is stale or unavailable',async t=>{
  const root=mkdtempSync(join(tmpdir(),'band-phase-pair-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const first=synthetic(),second=synthetic();
  second.expected.exportSHA256=sha('stale-receipt');
  const paths=[...writePair(root,'first',first),...writePair(root,'second',second)];
  let result=cli(['inspect-pair',...paths]);
  assert.equal(result.status,0,result.stderr);
  let output=JSON.parse(result.stdout);
  assert.deepEqual(output.phases.map(x=>x.status),['inspected','unavailable']);
  assert.equal(output.phases[1].code,'STALE_SELECTION');
  assert.deepEqual(output.reuse,{source:null,structure:null,phaseIdentity:'not-established',physicalComparison:'not-performed'});

  result=cli(['inspect-pair',paths[0],paths[1],paths[2],join(root,'missing-slice.json')]);
  assert.equal(result.status,0,result.stderr);
  output=JSON.parse(result.stdout);
  assert.deepEqual(output.phases.map(x=>x.status),['inspected','unavailable']);
  assert.equal(output.phases[1].code,'VALIDATION_FAILED');
});

test('a changed task label cannot hide reuse of source or ordered structure bytes',async()=>{
  const a=synthetic(), b=synthetic();
  const data=JSON.parse(b.sourceText);
  b.expected.taskId=data.taskId='mp-93800';
  b.sourceText=JSON.stringify(data);
  b.expected.exportSHA256=sha(b.sourceText);
  const both=await inspectMaterialsProjectBandPair([a,b]);
  assert.equal(both.reuse.source,true);
  assert.equal(both.reuse.structure,true);
  const partial=await inspectMaterialsProjectBandPair([null,a]);
  assert.equal(partial.reuse.structure,null);
  assert.equal(partial.phases[1].status,'inspected');
});

test('editing the request list during an inspection cannot replace or add phases', async () => {
  const requests = [synthetic('source-1'), synthetic('source-2')];
  const pending = inspectMaterialsProjectBandPair(requests);
  requests.splice(1, 1, requests[0], null);
  const result = await pending;
  assert.equal(result.phases.length, 2);
  assert.equal(result.reuse.source, false);
  assert.equal(result.phases[1].value.identity.sourceSHA256, sha('source-2'));
});

test('cancelled phase reads preserve both slots without exposing the abort reason', async () => {
  const cancelled = {status:'unavailable', code:'CANCELLED'};
  const untouched = {get readFailure() { assert.fail('read a cancelled input'); }};
  for (const signal of [AbortSignal.abort(), AbortSignal.abort({code:'UNSUPPORTED_SPIN'})]) {
    const result = await inspectMaterialsProjectBandPair([untouched, untouched], signal);
    assert.deepEqual(result.phases, [cancelled, cancelled]);
    assert.equal(result.reuse.source, null);
  }
  const controller = new AbortController();
  const first = synthetic();
  const pending = inspectMaterialsProjectBandPair([first, untouched], controller.signal);
  controller.abort('private reason');
  assert.deepEqual((await pending).phases, [cancelled, cancelled]);
});

test('does not label different sources as two phases or perform a physical comparison',async()=>{
  const a=synthetic('source-a'),b=synthetic('source-b');
  const result=await inspectMaterialsProjectBandPair([a,b]);
  assert.deepEqual(result.reuse,{source:false,structure:true,phaseIdentity:'not-established',physicalComparison:'not-performed'});
});

test('snapshots nested second selection and receipt before the first async digest', async () => {
  const first=synthetic('phase-a'), second=synthetic('phase-b');
  const expected=second.expected.exportSHA256, selection={...second.selection};
  const pending=inspectMaterialsProjectBandPair([first,second]);
  second.expected.exportSHA256=sha('mutated-after-entry');
  second.selection.bandIndex=77;
  second.sourceText='changed after entry';
  const result=await pending;
  assert.equal(result.phases[1].status,'inspected');
  assert.equal(result.phases[1].value.identity.sourceSHA256,sha('phase-b'));
  assert.equal(result.phases[1].value.selection.bandIndex,selection.bandIndex);
  assert.deepEqual(result.phases[1].value.selection,selection);
});

test('does not invoke malformed sibling or slot getters and keeps the valid sibling', async () => {
  const valid=synthetic();let reads=0;
  const bad={get readFailure(){reads++;throw Error('private getter');},get sourceText(){reads++;throw Error('private source');}};
  const slots=[valid,null];Object.defineProperty(slots,'1',{get(){reads++;throw Error('slot getter');}});
  const result=await inspectMaterialsProjectBandPair(slots);
  assert.equal(reads,0);
  assert.deepEqual(result.phases.map(x=>x.status),['inspected','unavailable']);
  const malformed=await inspectMaterialsProjectBandPair([valid,bad]);
  assert.equal(reads,0);
  assert.deepEqual(malformed.phases.map(x=>x.status),['inspected','unavailable']);
});

test('preserves CLI read failures and rejects bad request shape without reading getters', async () => {
  const valid=synthetic();
  const tooLarge={readFailure:'RESOURCE_LIMIT'};
  const largeResult=await inspectMaterialsProjectBandPair([valid,tooLarge]);
  assert.deepEqual(largeResult.phases.map(x=>x.code||x.status),['inspected','RESOURCE_LIMIT']);
  const unknown={...synthetic(),unexpected:true};
  const unknownResult=await inspectMaterialsProjectBandPair([valid,unknown]);
  assert.equal(unknownResult.phases[1].code,'VALIDATION_FAILED');
  const nonString={...synthetic(),sourceText:17};
  const nonStringResult=await inspectMaterialsProjectBandPair([valid,nonString]);
  assert.equal(nonStringResult.phases[1].code,'STALE_SELECTION');
  let reads=0;
  const malformed={get readFailure(){reads++;throw Error('do not invoke');}, get expected(){reads++;throw Error('do not invoke');}};
  const malformedResult=await inspectMaterialsProjectBandPair([valid,malformed]);
  assert.equal(reads,0);
  assert.equal(malformedResult.phases[1].code,'VALIDATION_FAILED');
});
