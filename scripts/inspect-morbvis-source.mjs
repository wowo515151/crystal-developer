// First-party hosted source inspection only. Foreign source is never imported or executed.
import { createHash } from 'node:crypto';
import path from 'node:path';

const commit = '08f68cbe7f41d6b2fe5b30be0db9f5b47e591d68';
const files = Object.freeze({
  'LICENSE':'61618c53386a9834e13107cfcd521b65dab154a3',
  'package.json':'6e6f147c78a5312384701c3bdbb05e0b85285b79',
  'src/core/gpuEvaluator.ts':'05b3102d506dc5ca7f15f70a07e4485e6c82f258',
  'src/core/moEvaluator.ts':'1670a91697003dad6e9a61cfdaeeeaf03d4f428b',
  'src/core/moldenParser.ts':'67c8f9309a878fcdc763a68a670d47e7cf956461',
  'src/core/basisFunctions.ts':'ca13dec7a3c24729f359cc7a8695b4627e30e32d',
  'src/shaders/mo_eval.wgsl':'02d344c196ab1d7fe6ab7065dedf28dd392ad841',
  'src/types/index.ts':'307b16b3f75a7b28918ccf18239fb5a7fbce1e6c',
  'src/workers/moWorker.ts':'a86fc2b107e908f8218044d1c1c8fc12f0bc4362',
  'src/workers/densityWorker.ts':'4148f8de76e31a999c8715cd59222b000881d89c',
});
const sha = (algorithm, bytes) => createHash(algorithm).update(bytes).digest('hex');
const fail = code => { throw new Error(code); };
function classifyImports(name, text) {
  const found = new Set();
  const expression = /(?:\b(?:import|export)\s+(?:[^;'"]{0,1000}?\s+from\s*)?|\bimport\s*\(\s*)['"]([^'"\r\n]{1,200})['"]/gu;
  for (const match of text.matchAll(expression)) {
    if (found.size >= 64) fail('IMPORT_LIMIT');
    const spec = match[1];
    let target = null;
    if (spec.startsWith('.')) {
      const base = path.posix.normalize(path.posix.join(path.posix.dirname(name), spec.replace(/\?raw$/u, '')));
      const candidates = [base, base+'.ts', base+'/index.ts'];
      target = candidates.find(candidate => Object.hasOwn(files, candidate)) ?? null;
    }
    found.add(JSON.stringify(target ? { kind:'pinned', target } : { kind:spec.startsWith('.')?'unresolved-relative':'external', specifier: /^[A-Za-z0-9@_./?+\-]{1,160}$/u.test(spec) ? spec : null, specifierSHA256:sha('sha256',Buffer.from(spec)) }));
  }
  return [...found].sort().map(value => JSON.parse(value));
}
async function inspect() {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_REPOSITORY !== 'wowo515151/crystal-developer'
      || process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || process.env.GITHUB_RUN_ATTEMPT !== '1'
      || process.env.GITHUB_REF !== 'refs/heads/main' || process.env.HOSTED_EXECUTION_AUTHORIZED !== 'true'
      || !/^[0-9a-f]{40}$/u.test(process.env.EXPECTED_SHA ?? '') || process.env.EXPECTED_SHA !== process.env.GITHUB_SHA
      || !/^[0-9a-f-]{36}$/u.test(process.env.PROBE_ID ?? '') || process.version !== 'v24.22.3') fail('HOST_SCOPE');
  if (!process.env.GITHUB_TOKEN) fail('TOKEN_MISSING');
  const rows = [];
  for (const [name, blob] of Object.entries(files)) {
    const response = await fetch('https://api.github.com/repos/Yasuaki-Ito/morbvis/git/blobs/'+blob, {
      headers:{Accept:'application/vnd.github+json', Authorization:'Bearer '+process.env.GITHUB_TOKEN, 'X-GitHub-Api-Version':'2022-11-28'},
      redirect:'error', signal:AbortSignal.timeout(15000),
    });
    if (!response.ok) fail('BLOB_HTTP');
    const reader = response.body.getReader(); let size = 0; const chunks = [];
    try {
      for (;;) { const {value,done} = await reader.read(); if(done) break; size += value.length; if(size>2_000_000) fail('BLOB_LIMIT'); chunks.push(Buffer.from(value)); }
    } finally { await reader.cancel().catch(()=>{}); }
    const envelope = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (envelope.sha !== blob || envelope.encoding !== 'base64' || typeof envelope.content !== 'string') fail('BLOB_ENVELOPE');
    const bytes = Buffer.from(envelope.content,'base64');
    if (bytes.length>1_000_000 || sha('sha1',Buffer.concat([Buffer.from('blob '+bytes.length+'\0'),bytes]))!==blob) fail('BLOB_IDENTITY');
    const text = new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    rows.push({name,blob,sha256:sha('sha256',bytes),bytes:bytes.length,
      imports: /\.(ts|wgsl)$/u.test(name)?classifyImports(name,text):[],
      dynamicImport:/\bimport\s*\(/u.test(text), dynamicCode:/\b(?:eval|Function)\s*\(/u.test(text),
      webGPU:/\b(?:requestAdapter|requestDevice|createComputePipeline|dispatchWorkgroups)\b/u.test(text),
      shaderEntryPoints:name.endsWith('.wgsl')?[...text.matchAll(/\bfn\s+([A-Za-z_][A-Za-z_0-9]{0,63})\s*\(/gu)].map(m=>m[1]).slice(0,32):undefined,
      markers:['bohr','angstrom','spherical','cartesian','occupancy','Float32Array','mapAsync'].filter(t=>text.toLowerCase().includes(t.toLowerCase())),
      sourceSignals:name.endsWith('.ts') || name.endsWith('.wgsl') ? Object.fromEntries(
        ['normalize','normalization','coefficient','occupation','spherical','cartesian','bohr','angstrom','Float32Array','Float64Array',
         'requestAdapter','requestDevice','createShaderModule','createComputePipeline','dispatchWorkgroups','mapAsync',
         'fetch','Worker','importScripts','eval','Function','workgroup_size','compute','atomic'].map(term =>
          [term,[...text.matchAll(new RegExp('\\b'+term+'\\b','giu'))].slice(0,32).map(m=>text.slice(0,m.index).split('\n').length)]).filter(([,lines])=>lines.length)
      ) : undefined,
      exports:name.endsWith('.ts')?[...text.matchAll(/\bexport\s+(?:async\s+)?(?:function|class|const|interface|type|enum)\s+([A-Za-z_][A-Za-z_0-9]{0,63})/gu)].map(m=>m[1]).slice(0,48):undefined,
      packageMetadata:name==='package.json'? (()=>{ const pkg=JSON.parse(text); return Object.fromEntries(
        ['dependencies','devDependencies','optionalDependencies'].map(k=>[k,Object.keys(pkg[k]??{}).filter(n=>/^[A-Za-z0-9@_./-]{1,120}$/u.test(n)).sort().slice(0,100)])); })():undefined,
      bsd3:name==='LICENSE'?/BSD 3-Clause|Redistribution and use in source and binary forms/iu.test(text):undefined,
    });
  }
  const report = {schema:1,kind:'source-only',commit,sourceCommit:process.env.GITHUB_SHA,runId:process.env.GITHUB_RUN_ID,probeId:process.env.PROBE_ID,rows};
  const output = JSON.stringify(report); if(Buffer.byteLength(output)>24000) fail('REPORT_LIMIT');
  process.stdout.write('MORBVIS_SOURCE_REVIEW='+output+'\n');
}
try { await inspect(); } catch { process.stdout.write('MORBVIS_SOURCE_REVIEW_FAILED=SOURCE_INSPECTION_FAILED\n'); process.exitCode=1; }
