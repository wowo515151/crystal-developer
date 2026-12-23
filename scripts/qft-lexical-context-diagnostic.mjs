import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
const check = (ok, code) => { if (!ok) throw Error(code); };
export function predicates(source) {
  return {
    call: /\b(?:fetch|importScripts|eval|Function|WebSocket|XMLHttpRequest|Worker|SharedWorker|sendBeacon|import)\s*\(/u.test(source),
    capability: /\b(?:WebSocket|XMLHttpRequest|Worker|SharedWorker)\b/u.test(source),
    module: /^\s*(?:import|export)\s.+\sfrom\s/mu.test(source)
  };
}
export function classify(source) {
  const word=/\b(?:WebSocket|XMLHttpRequest|Worker|SharedWorker)\b/uy;
  const results=[]; let state='code', line=1;
  for (let i=0;i<source.length;i++) {
    word.lastIndex=i; const match=word.exec(source);
    if (match) {
      if (results.length>=64) throw Error('MATCH_LIMIT');
      results.push({identifier:match[0],context:state==='code'?'executable-token':state==='line'||state==='block'?'comment':state==='single'||state==='double'?'string':'unknown',line});
      i+=match[0].length-1; continue;
    }
    const c=source[i], n=source[i+1];
    if (c==='\n') { line++; if (state==='line') state='code'; }
    if (state==='unknown') continue;
    if (state==='line') continue;
    if (state==='block') { if (c==='*' && n==='/') { state='code'; i++; } continue; }
    if (state==='single'||state==='double') {
      if (c==='\\') { if (n==='\n') line++; i++; continue; }
      if ((state==='single'&&c==="'") || (state==='double'&&c==='"')) state='code';
      else if (c==='\n') state='unknown';
      continue;
    }
    if (c==='/' && n==='/') { state='line'; i++; }
    else if (c==='/' && n==='*') { state='block'; i++; }
    else if (c==='/' || c==='\u0060') state='unknown';
    else if (c==="'") state='single';
    else if (c==='"') state='double';
  }
  return results;
}

async function run() {
  const e = process.env;
  check(e.GITHUB_ACTIONS === 'true' && e.RUNNER_ENVIRONMENT === 'github-hosted' && e.RUNNER_OS === 'Linux' &&
    e.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' && e.GITHUB_REF === 'refs/heads/main' &&
    e.GITHUB_EVENT_NAME === 'workflow_dispatch' && e.GITHUB_RUN_ATTEMPT === '1' &&
    e.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/qft-lexical-context-diagnostic.yml@refs/heads/main' &&
    e.HOSTED_EXECUTION_AUTHORIZED === 'true' && e.ImageVersion === '20261129.29.1' &&
    /^[0-9a-f]{40}$/.test(e.EXPECTED_SHA ?? '') && e.GITHUB_SHA === e.EXPECTED_SHA, 'HOSTED_GATE');
  const pin = JSON.parse(readFileSync('solver-pipeline/qft-rhf-sto3g-runtime.json', 'utf8'));
  const commit = 'c82e243ed7324d488d46ab55031cff3575680d55', tree = '6e673ed4b3204d12731e4eccae024f35da58df7a';
  check(pin.commit === commit && pin.tree === tree && pin.repository === 'https://github.com/W1neSkin/quantum-field-molecules' &&
    pin.files.length === 12 && pin.coreImportOrder.length === 12 && new Set(pin.coreImportOrder).size === 12 &&
    pin.files.every((f,i) => f.path === pin.coreImportOrder[i] && /^js\/[a-z0-9]+\.js$/.test(f.path) &&
      /^[0-9a-f]{40}$/.test(f.blobSha) && Number.isSafeInteger(f.bytes) && f.bytes > 0 && f.bytes <= 131072), 'PIN');
  check(pin.files.reduce((n,f) => n + f.bytes, 0) <= 524288, 'TOTAL_LIMIT');
  const api = 'https://api.github.com/repos/W1neSkin/quantum-field-molecules';
  async function get(route, limit) {
    const response = await fetch(api + route, { redirect:'error', signal:AbortSignal.timeout(20000),
      headers:{ Accept:'application/vnd.github+json', 'User-Agent':'crystaldeveloper-fixed-reference' } });
    check(response.ok && response.body, 'GITHUB_RESPONSE');
    const reader = response.body.getReader(), chunks = []; let size = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break;
      size += value.length; check(size <= limit, 'RESPONSE_LIMIT'); chunks.push(Buffer.from(value)); }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  const c = await get('/git/commits/' + commit, 131072);
  check(c.sha === commit && c.tree?.sha === tree, 'COMMIT_TREE');
  const t = await get('/git/trees/' + tree + '?recursive=1', 2097152);
  check(t.sha === tree && !t.truncated && Array.isArray(t.tree) && t.tree.length <= 5000, 'TREE');
  const results = [];
  const selected=pin.files.filter(f => (f.path==='js/engine.js' && f.blobSha==='73f337ed36551d859d8a9abf866502c19f81cbef') || (f.path==='js/optimize.js' && f.blobSha==='d32342d86cc3899ec862eda01f4decacb3c1cfb1'));
  check(selected.length===2,'SELECTED_PIN');
  for (const f of selected) {
    const entry = t.tree.find(e => e.path === f.path);
    check(entry?.type === 'blob' && entry.mode === '100644' && entry.sha === f.blobSha && entry.size === f.bytes, 'TREE_PIN');
    const blob = await get('/git/blobs/' + f.blobSha, 262144);
    check(blob.sha === f.blobSha && blob.encoding === 'base64' && typeof blob.content === 'string', 'BLOB_METADATA');
    const bytes = Buffer.from(blob.content.replace(/\s/g,''), 'base64');
    const hash = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
    check(bytes.length === f.bytes && hash === f.blobSha, 'BLOB_PIN');
    results.push({ path:f.path, blobSha:f.blobSha, matches:predicates(bytes.toString('utf8')), contexts:classify(bytes.toString('utf8')) });
  }
  console.log('QFT_LEXICAL_CONTEXT=' + JSON.stringify({ commit, tree, results }));
}
if (process.argv[2] === '--self-test') {
  const eq = (s, expected) => check(JSON.stringify(predicates(s)) === JSON.stringify(expected), 'SELF_TEST');
  eq('plain arithmetic', {call:false, capability:false, module:false});
  eq('fetch (x)', {call:true, capability:false, module:false});
  eq('WebSocket', {call:false, capability:true, module:false});
  eq('export {x} from "x"', {call:false, capability:false, module:true});
  check(classify('/* Worker */ \"WebSocket\" Worker / Worker').map(x=>x.context).join(',')==='comment,string,executable-token,unknown','LEXICAL_SELF_TEST');
  console.log('QFT_GUARD_SELF_TEST=passed');
} else {
  run().catch(() => { console.error('QFT_INERT_GUARD=failed'); process.exitCode = 1; });
}
