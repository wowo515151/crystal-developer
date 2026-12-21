// First-party GitHub-only metadata inspection. Never import or execute upstream bytes.
import { createHash } from 'node:crypto';
import path from 'node:path';

const commit = 'f18e180488b6b8512ae8f858100e9d57248fe944';
const api = 'https://api.github.com/repos/andeplane/webgpu-md';
const selected = name => ['LICENSE','package.json'].includes(name) ||
  /^src\/(?:core|compute|pair-styles|integrators|shaders)\/[A-Za-z0-9_./-]+\.(?:ts|wgsl)$/u.test(name);
const hash = (algorithm, bytes) => createHash(algorithm).update(bytes).digest('hex');
let stage = 'scope', status = null;
const fail = code => { throw Object.assign(new Error(code), { safeCode: code }); };
async function getJSON(route, maxBytes, token) {
  status = null;
  const response = await fetch(api+route, { headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+token,'X-GitHub-Api-Version':'2022-11-28'}, redirect:'error',signal:AbortSignal.timeout(15000) });
  status = response.status;
  if (!response.ok) fail('HTTP');
  const reader = response.body.getReader(); let size=0; const chunks=[];
  try { for (;;) { const {value,done}=await reader.read(); if(done) break; size+=value.length; if(size>maxBytes) fail('RESPONSE_LIMIT'); chunks.push(Buffer.from(value)); } }
  finally { await reader.cancel().catch(()=>{}); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail('JSON'); }
}
function signals(name, text) {
  const imports = new Set();
  const pattern=/(?:\b(?:import|export)\s+(?:[^;'"\n]{0,600}?\s+from\s*)?|\bimport\s*\(\s*)['"]([^'"\r\n]{1,180})['"]/gu;
  for (const m of text.matchAll(pattern)) {
    if (imports.size >= 48) fail('IMPORT_LIMIT');
    const spec=m[1];
    if (!/^[A-Za-z0-9@_./?+\-]{1,180}$/u.test(spec)) fail('IMPORT_FORMAT');
    imports.add(spec);
  }
  const terms=['requestAdapter','requestDevice','createShaderModule','createComputePipeline','dispatchWorkgroups','mapAsync','GPUBuffer','Float32Array','fetch','Worker','eval','Function','workgroup_size','atomic','Lennard','Verlet','periodic'];
  return { imports:[...imports].sort(), markers:terms.filter(term=>text.toLowerCase().includes(term.toLowerCase())),
    shaderEntries:name.endsWith('.wgsl')?[...text.matchAll(/\bfn\s+([A-Za-z_][A-Za-z_0-9]{0,63})\s*\(/gu)].map(m=>m[1]).slice(0,24):[] };
}
async function inspect() {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_REPOSITORY !== 'wowo515151/crystal-developer' || process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || process.env.GITHUB_RUN_ATTEMPT !== '1' || process.env.GITHUB_REF !== 'refs/heads/main' || process.env.HOSTED_EXECUTION_AUTHORIZED !== 'true' || !/^[0-9a-f]{40}$/u.test(process.env.EXPECTED_SHA??'') || process.env.EXPECTED_SHA !== process.env.GITHUB_SHA || !/^[0-9a-f-]{36}$/u.test(process.env.PROBE_ID??'') || process.version !== 'v24.22.3' || !process.env.GITHUB_TOKEN) fail('HOST_SCOPE');
  const token=process.env.GITHUB_TOKEN;
  stage='commit'; const c=await getJSON('/git/commits/'+commit, 100000, token);
  if(c.sha!==commit || !/^[0-9a-f]{40}$/u.test(c.tree?.sha??'')) fail('COMMIT_IDENTITY');
  stage='tree'; const tree=await getJSON('/git/trees/'+c.tree.sha+'?recursive=1', 4000000, token);
  if(tree.sha!==c.tree.sha || tree.truncated || !Array.isArray(tree.tree)) fail('TREE_IDENTITY');
  const entries=tree.tree.filter(e=>e.type==='blob' && selected(e.path));
  if(entries.length<3 || entries.length>48 || new Set(entries.map(e=>e.path)).size!==entries.length || !entries.some(e=>e.path==='LICENSE') || !entries.some(e=>e.path==='package.json') || !entries.some(e=>e.path.endsWith('.wgsl'))) fail('MEMBER_SET');
  let total=0; const rows=[];
  for(const entry of entries.sort((a,b)=>a.path.localeCompare(b.path))) {
    stage='blob';
    if(!/^[0-9a-f]{40}$/u.test(entry.sha) || !Number.isSafeInteger(entry.size) || entry.size<1 || entry.size>500000 || (total+=entry.size)>5000000) fail('BLOB_BUDGET');
    const env=await getJSON('/git/blobs/'+entry.sha, 800000, token);
    if(env.sha!==entry.sha || env.encoding!=='base64' || typeof env.content!=='string') fail('BLOB_ENVELOPE');
    const bytes=Buffer.from(env.content,'base64');
    if(bytes.length!==entry.size || hash('sha1',Buffer.concat([Buffer.from('blob '+bytes.length+'\0'),bytes]))!==entry.sha) fail('BLOB_IDENTITY');
    stage='signals'; const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    rows.push({path:entry.path,blob:entry.sha,sha256:hash('sha256',bytes),bytes:bytes.length,...signals(entry.path,text),
      apacheLicense:entry.path==='LICENSE'?/Apache License[\s\S]{0,100}Version 2\.0/iu.test(text):undefined});
  }
  stage='report'; const output=JSON.stringify({schema:1,kind:'source-only-triage',commit,tree:c.tree.sha,sourceCommit:process.env.GITHUB_SHA,runId:process.env.GITHUB_RUN_ID,probeId:process.env.PROBE_ID,rows});
  if(Buffer.byteLength(output)>40000) fail('REPORT_LIMIT');
  process.stdout.write('WEBGPU_MD_SOURCE_REVIEW='+output+'\n');
}
try { await inspect(); } catch(error) {
  const code=error?.safeCode??'INSPECTION_ERROR';
  process.stdout.write('WEBGPU_MD_SOURCE_REVIEW_FAILED='+JSON.stringify({stage,status,code})+'\n'); process.exitCode=1;
}
