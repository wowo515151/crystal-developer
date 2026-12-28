import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspectActiveWorkbenchClosure, inspectGeneratedClosure } from '../scripts/photovoltaic-checker-evidence.mjs';

const outputs=['packages/contracts/generated/dtos.d.ts','packages/contracts/generated/validators.mjs',
  'packages/contracts/generated/validators.d.mts','packages/sdk/generated/crystal.d.ts'];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function fixture(t){const root=mkdtempSync(path.join(os.tmpdir(),'pv-generated-evidence-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const write=(name,value)=>{const file=path.join(root,...name.split('/'));mkdirSync(path.dirname(file),{recursive:true});writeFileSync(file,value);return file;};
  const generator=Buffer.from('synthetic generator identity fixture');write('scripts/generate-contracts.mjs',generator);
  const outputHashes={};for(const file of outputs){const bytes=Buffer.from('opaque synthetic generated output bytes: '+file);write(file,bytes);outputHashes[file]=sha(bytes);}
  const manifest={schemaVersion:1,protocolVersion:1,generatorVersion:1,
    tools:{ajv:'8.20.0','json-schema-to-typescript':'16.0.0',vite:'8.4.0'},
    sourceHashes:{'scripts/generate-contracts.mjs':sha(generator)},outputHashes};
  write('packages/contracts/generated/manifest.json',JSON.stringify(manifest));return {root,write,outputHashes};}

test('generated closure accepts only byte-matching synthetic metadata and output identities',t=>{
  const {root,outputHashes}=fixture(t),result=inspectGeneratedClosure(root);
  assert.equal(result.state,'verified',JSON.stringify(result));assert.equal(result.generator.matches,true);
  assert.equal(result.outputs.length,4);assert.ok(result.outputs.every(output=>output.matches));
  assert.deepEqual(Object.fromEntries(result.outputs.map(output=>[output.path,output.expectedSHA256])),outputHashes);
});

test('missing generated outputs remain structured and do not authorize any import',t=>{
  const root=mkdtempSync(path.join(os.tmpdir(),'pv-generated-missing-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const result=inspectGeneratedClosure(root);
  assert.equal(result.state,'missing');assert.equal(result.manifest.state,'missing');
  assert.equal(result.outputs.length,4);assert.ok(result.outputs.every(output=>output.state==='not-checked'));
});

test('changed output bytes and changed generator source are rejected',t=>{
  const {root,write}=fixture(t);write(outputs[1],Buffer.from('changed output'));
  const outputMismatch=inspectGeneratedClosure(root);
  assert.equal(outputMismatch.state,'rejected');assert.equal(outputMismatch.code,'GENERATED_OUTPUT_IDENTITY_MISMATCH');
  assert.equal(outputMismatch.outputs.find(output=>output.path===outputs[1]).matches,false);
  write('scripts/generate-contracts.mjs',Buffer.from('changed generator source'));
  const sourceMismatch=inspectGeneratedClosure(root);
  assert.equal(sourceMismatch.state,'rejected');assert.equal(sourceMismatch.code,'GENERATED_INPUT_IDENTITY_MISMATCH');
  assert.equal(sourceMismatch.generator.matches,false);
});

test('active owned-workbench consumer and serving/boot bindings are statically pinned',()=>{
  const result=inspectActiveWorkbenchClosure(process.cwd());
  assert.equal(result.state,'verified',JSON.stringify(result.failures));
  assert.ok(result.profiles.every(profile=>profile.state==='verified'));
  assert.equal(result.routes.entryMountsPanel,true);assert.equal(result.routes.viewUsesSharedSdk,true);
  assert.equal(result.routes.usesFileLoaderOrNetwork,false);
  assert.equal(result.scope,'static source/profile/workflow binding; no build, server or browser ran');
});
