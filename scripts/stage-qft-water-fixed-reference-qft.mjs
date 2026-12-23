import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Hosted-only acquisition. No source is evaluated by this program.
const check = (ok, code) => { if (!ok) throw Error(code); };
const env = process.env;
check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted' && env.RUNNER_OS === 'Linux' &&
  env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' && env.GITHUB_REF === 'refs/heads/main' &&
  env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.GITHUB_RUN_ATTEMPT === '1' &&
  env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/qft-water-fixed-reference.yml@refs/heads/main' &&
  env.HOSTED_EXECUTION_AUTHORIZED === 'true' && env.ImageVersion === '20261129.29.1' &&
  /^[0-9a-f]{40}$/.test(env.EXPECTED_SHA ?? '') && env.GITHUB_SHA === env.EXPECTED_SHA &&
  typeof env.RUNNER_TEMP === 'string' && path.isAbsolute(env.RUNNER_TEMP), 'HOSTED_GATE');
if (process.argv.includes('--cleanup')) {
  const parent = realpathSync(env.RUNNER_TEMP), candidate = path.join(parent, 'qft-water-fixed-reference');
  if (existsSync(candidate)) {
    check(realpathSync(candidate) === candidate && path.dirname(candidate) === parent, 'CLEANUP_CONTAINMENT');
    rmSync(candidate, {recursive:true, force:true});
  }
  console.log('QFT_WATER_STAGE_CLEANUP=absent');
  process.exit(0);
}
const pin = JSON.parse(readFileSync('solver-pipeline/qft-rhf-sto3g-runtime.json', 'utf8'));
const commit = 'c82e243ed7324d488d46ab55031cff3575680d55', tree = '6e673ed4b3204d12731e4eccae024f35da58df7a';
check(pin.commit === commit && pin.tree === tree && pin.repository === 'https://github.com/W1neSkin/quantum-field-molecules' &&
  pin.files.length === 12 && pin.coreImportOrder.length === 12 && new Set(pin.coreImportOrder).size === 12 &&
  pin.files.every((f,i) => f.path === pin.coreImportOrder[i] && /^js\/[a-z0-9]+\.js$/.test(f.path) &&
    /^[0-9a-f]{40}$/.test(f.blobSha) && Number.isSafeInteger(f.bytes) && f.bytes > 0 && f.bytes <= 131072) &&
  pin.license.path === 'LICENSE' && pin.license.sha256 === '7b6d7d5ceee7d437dbbeb7fe78954f7c693b985f4ca6c176ef8eddc24cf31750', 'PIN');
const api = 'https://api.github.com/repos/W1neSkin/quantum-field-molecules';
async function get(route, limit) {
  const response = await fetch(api + route, { redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'crystaldeveloper-fixed-reference' } });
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
const files = [...pin.files, { path:'LICENSE', blobSha:'6ed08fdffa53b7981b7335ebb30b7d644ba23f01', bytes:1065 }];
check(files.reduce((n,f) => n + f.bytes, 0) <= 524288, 'TOTAL_LIMIT');
const payloads = [];
for (const f of files) {
  const entry = t.tree.find(e => e.path === f.path);
  check(entry?.type === 'blob' && entry.mode === '100644' && entry.sha === f.blobSha && entry.size === f.bytes, 'TREE_PIN');
  const blob = await get('/git/blobs/' + f.blobSha, 262144);
  check(blob.sha === f.blobSha && blob.encoding === 'base64' && typeof blob.content === 'string', 'BLOB_METADATA');
  const bytes = Buffer.from(blob.content.replace(/\s/g,''), 'base64');
  const gitHash = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
  check(bytes.length === f.bytes && gitHash === f.blobSha, 'BLOB_PIN');
  if (f.path === 'LICENSE') check(createHash('sha256').update(bytes).digest('hex') === pin.license.sha256, 'LICENSE_PIN');
  else {
    // Conservative capability tripwire. This is not a proof of absence of obfuscated code.
    const source = bytes.toString('utf8');
    check(!/\b(?:fetch|importScripts|eval|Function|WebSocket|XMLHttpRequest|Worker|SharedWorker|sendBeacon|import)\s*\(/u.test(source) &&
      !/\b(?:WebSocket|XMLHttpRequest|Worker|SharedWorker)\b/u.test(source) &&
      !/^\s*(?:import|export)\s.+\sfrom\s/mu.test(source), 'CORE_CAPABILITY');
  }
  payloads.push([f.path, bytes]);
}
const out = path.join(env.RUNNER_TEMP, 'qft-water-fixed-reference');
mkdirSync(out); mkdirSync(path.join(out,'js'));
for (const [file, bytes] of payloads) writeFileSync(path.join(out,file), bytes, { flag:'wx', mode:0o600 });
console.log('QFT_WATER_STAGED=' + JSON.stringify({ commit, tree, files:files.length, licenseSHA256:pin.license.sha256 }));
