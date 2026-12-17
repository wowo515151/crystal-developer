import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createOwnedProjectContracts, createOwnedProjectStore, ownedProjectSchemaPins,
  validateOwnedSourceSnapshot as source, validateOwnedInputSnapshot as input,
  validateOwnedRunBudget as budget } from '../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../packages/projects/src/store.ts';

const sha = text => createHash('sha256').update(text, 'utf8').digest('hex');
const hash = 'a'.repeat(64);
const s = { documentId: 'doc:1', revision: 0, source: '', hash };
const i = { revision: 0, schemaId: 'input:v1', schemaVersion: '1', schemaHash: hash, inputs: {}, hash };
const ranges = { sourceBytes:[1,262144],inputBytes:[1,2097152],rpcBytes:[1,1048576],
  guestHeapBytes:[1048576,268435456],guestStackBytes:[65536,4194304],pendingCalls:[1,128],
  logEvents:[1,10000],logBytes:[1,4194304],wallTimeMs:[1,300000],compileTimeMs:[1,60000],
  artifactBytes:[1,268435456],nativeWorkers:[1,4] };
const b = Object.fromEntries(Object.entries(ranges).map(([k,[min]]) => [k,min]));

test('profile is pinned to exactly the reviewed schema files and scope', () => {
  for (const [name, pin] of Object.entries(ownedProjectSchemaPins)) {
    const bytes = readFileSync(new URL('../../packages/contracts/schemas/v1/' + name + '.schema.json', import.meta.url));
    // Schema identity uses the repository's UTF-8/LF text, independent of checkout EOL.
    const canonical = bytes.toString('utf8').replace(/\r\n/g, '\n');
    assert.equal(createHash('sha256').update(canonical, 'utf8').digest('hex'), pin, name);
    const schema = JSON.parse(bytes);
    assert.equal(schema.$id, 'urn:crystal:v1:' + name);
  }
  assert.deepEqual(Object.keys(createOwnedProjectContracts()).sort(),
    ['validateArtifactSummary','validateDiagnostic','validateInputSnapshot','validateRunBudget','validateSourceSnapshot']);
});
test('snapshot exact fields, identifiers, safe integers and character lengths', () => {
  assert.equal(source(s), true); assert.equal(input(i), true);
  assert.equal(source({...s, revision:Number.MAX_SAFE_INTEGER}), true);
  for (const revision of [-1, 0.5, Number.MAX_SAFE_INTEGER+1, Infinity]) assert.equal(source({...s, revision}), false);
  for (const documentId of ['', ':bad', 'a'.repeat(161), 'a/b']) assert.equal(source({...s,documentId}), false);
  assert.equal(source({...s,documentId:'a'.repeat(160)}), true);
  assert.equal(source({...s,hash:'A'.repeat(64)}), false);
  assert.equal(source({...s,extra:1}), false);
  const {hash: omitted, ...missing} = s; assert.equal(source(missing), false);
  assert.equal(source({...s,source:'😀'.repeat(262144)}), true);
  assert.equal(source({...s,source:'😀'.repeat(262145)}), false);
  assert.equal(input({...i,schemaVersion:'😀'.repeat(128)}), true);
  assert.equal(input({...i,schemaVersion:'😀'.repeat(129)}), false);
  assert.equal(input({...i,schemaVersion:''}), false);
});
test('all budget bounds and exact field set', () => {
  assert.equal(budget(b), true);
  for (const [key,[min,max]] of Object.entries(ranges)) {
    assert.equal(budget({...b,[key]:max}), true, key);
    for (const value of [min-1,max+1,min+0.5,Number.MAX_SAFE_INTEGER+1])
      assert.equal(budget({...b,[key]:value}), false, key + ':' + value);
    const copy = {...b}; delete copy[key]; assert.equal(budget(copy), false, key);
  }
  assert.equal(budget({...b,extra:1}), false);
});
test('recursive JSON constraints and wire rejection without invoking accessors', () => {
  const ok = inputs => input({...i,inputs});
  assert.equal(ok({nested:[null,true,1,{text:'ok'}]}), true);
  assert.equal(ok({nested:Array(10000).fill(0)}), true);
  assert.equal(ok({nested:Array(10001).fill(0)}), false);
  assert.equal(ok(Object.fromEntries(Array.from({length:1024},(_,n)=>['k'+n,0]))), true);
  assert.equal(ok(Object.fromEntries(Array.from({length:1025},(_,n)=>['k'+n,0]))), false);
  assert.equal(ok({['😀'.repeat(256)]:1}), true);
  assert.equal(ok({nested:{['😀'.repeat(257)]:1}}), false);
  assert.equal(ok({text:'a'.repeat(2097152)}), true);
  assert.equal(ok({text:'a'.repeat(2097153)}), false);
  for (const key of ['__proto__','prototype','constructor'])
    assert.equal(ok(JSON.parse('{"nested":{"'+key+'":1}}')), false);
  const cyclic = {}; cyclic.self = cyclic;
  let reads = 0; const accessor = { get value() { reads++; return 1; } };
  for (const value of [NaN,Infinity,undefined,new Date(),cyclic,accessor,Array(2), '\ud800'])
    assert.equal(ok({value}), false);
  assert.equal(reads, 0);
  let deep = {}; for (let n=0;n<70;n++) deep = {child:deep};
  assert.equal(ok(deep), false);
  assert.equal(ok([]), false);
});
test('retained Schinke source is inert through create/save/export/import/reopen', async () => {
  const bytes = readFileSync(new URL('../../solar-reference/schinke-2015-silicon-alpha-table-i.json',import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'),'389ef27141199f7309882ae6838bc2ea5f19399d62e166a57006fa78e823ebd6');
  const reference = JSON.parse(bytes);
  // JsonRecord binds the generic wrapper only, without domain or scientific approval.
  const inputs = {reference, physicalSpecimenId:null, measuredToComputedJoin:null};
  const text = '// Inspect retained Schinke Table I as inert reference data.\\n';
  const document = {source:{documentId:'reference:schinke',revision:1,source:text,hash:sha(text)},
    input:{revision:1,schemaId:'urn:crystal:v1:JsonRecord',schemaVersion:'1',schemaHash:ownedProjectSchemaPins.JsonRecord,inputs,hash:sha(JSON.stringify(inputs))},
    packs:[],priceOverrides:{},authoredRecords:[],preferences:{}};
  const services = {hash:async text => sha(text),timestamp:()=> '2026-12-17T00:00:00.000Z'};
  const backend = new MemoryProjectBackend();
  const store = createOwnedProjectStore(backend,services);
  await store.create('reference:one','Schinke reference',document);
  const saved = await store.save('reference:one',1,{...document,preferences:{view:'table'}});
  assert.equal(saved.project.revision,2);
  await assert.rejects(store.save('reference:one',1,document), {code:'REVISION_CONFLICT'});
  await assert.rejects(store.save('reference:one',2,{...document,source:{...document.source,hash}}), {code:'DATA_CORRUPT'});
  await assert.rejects(store.save('reference:one',2,{...document,input:{...document.input,hash}}), {code:'DATA_CORRUPT'});
  const textExport = await store.export('reference:one');
  const other = createOwnedProjectStore(new MemoryProjectBackend(),services);
  await other.import(textExport,'reference:two');
  const restored = await other.open('reference:two');
  const captured = restored.project.revisions[1].document;
  assert.deepEqual(captured.input.inputs,inputs);
  assert.equal(captured.input.inputs.reference.context.fundamentalGapEV,null);
  assert.equal(captured.input.inputs.reference.context.directAllowedGapEV,null);
  assert.equal(captured.input.inputs.reference.samples.length,121);
  assert.equal(captured.input.inputs.reference.source.doi,'10.1063/1.4923379');
  assert.equal(captured.source.hash,sha(text));
  assert.equal(restored.project.revisions[0].hash,saved.project.revisions[0].hash);
  assert.equal((await store.open('reference:one')).project.revision,2);
  assert.equal(createOwnedProjectContracts().validateInputSchema,undefined);
  const manifest = {schema:1,runId:'run:one',state:'failed',sourceHash:document.source.hash,
    inputHash:document.input.hash,emittedHash:null,releaseId:'release:local',
    versions:{sdk:'1',compiler:null,runtime:null,algorithms:[]},seed:0,budget:b,packs:[],models:[],
    scenarios:[],coverage:{},diagnostics:[],artifacts:[]};
  const run = {runId:'run:one',projectRevision:2,source:document.source,input:document.input,packs:[],
    state:'failed',emittedJavaScript:null,manifest,artifacts:[]};
  await assert.rejects(store.finalize('reference:one',2,{...run,manifest:{...manifest,budget:{...b,nativeWorkers:5}}}),
    {code:'VALIDATION_FAILED',message:'RunBudget failed its project contract'});
  await assert.rejects(store.finalize('reference:one',2,{...run,artifacts:[{}]}),
    {code:'VALIDATION_FAILED',message:'ArtifactSummary failed its project contract'});
  assert.equal((await store.open('reference:one')).project.revision,2);
  const finalized = await store.finalize('reference:one',2,run);
  assert.equal(finalized.project.revision,3);
  assert.equal((await store.open('reference:one')).project.runs[0].runId,'run:one');
});

