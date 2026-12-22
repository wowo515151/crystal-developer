// Hosted-only source contract inspection. No upstream module is evaluated.
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { SourceTextModule } from 'node:vm';

const commit = '5fe96eb267bb1d4a35fab87aff1c4c30e857172c';
const pins = [
  ['LICENSE',1076,'3daebf190c90f87c166b8e5f3e4f200df33b1e6a'],
  ['js/examples/sph-fluid.js',34490,'62fd516515f199819c86c393ea823e4618d72a4b'],
  ['js/gpu-timer.js',11717,'21d71b080d29e4cc8977b0340303d0d59eaad1a7'],
  ['js/webgpu-utils.js',2277,'71eff5bbd543434b1adee80bbc2684e995a87b6e'],
  ['js/refs/sph.js',1190,'49aad6744dedbd20afd1d28e5565db41e6e89a6f'],
  ['test/gpu/sph-fluid-measure.gpu.test.mjs',2925,'99eae9440eaf293fb4e55c6030b3318f635f434b'],
  ['test/sph-fluid-measure.test.mjs',5244,'e8580e7c9f128b06b8f7a7b08d734f480e69cd87'],
  ['test/sph-fluid.test.mjs',14311,'2e0a4dfe32a3b6fb8953f744a1b15afd069b606a'],
];
const check = ok => { if (!ok) throw Error('INSPECTION'); };
const hash = b => createHash('sha1').update(b).digest('hex');
let code = 'FAILED', phase = 'IDENTITY', index = 0;
try {
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'
    && process.env.RUNNER_OS === 'Linux' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
    && process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch'
    && process.env.GITHUB_RUN_ATTEMPT === '1' && process.env.EXPECTED_SHA === process.env.GITHUB_SHA
    && /^[0-9a-f]{40}$/.test(process.env.EXPECTED_SHA ?? '') && process.env.GITHUB_OUTPUT
    && process.env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/webgpu-exploration-screen.yml@refs/heads/main'
    && process.version === 'v24.22.3' && !process.env.NODE_OPTIONS && !process.env.NODE_PATH);
  const sources = [];
  for (const [i,[name,size,blob]] of pins.entries()) {
    index = i; phase = 'FETCH';
    const response = await fetch(`https://raw.githubusercontent.com/scttfrdmn/webgpu-compute-exploration/${commit}/${name}`,
      { redirect:'error', credentials:'omit', signal:AbortSignal.timeout(30000) });
    check(response.status === 200 && response.body);
    const reader = response.body.getReader(), chunks = []; let length = 0;
    try { for (;;) { const {value,done} = await reader.read(); if (done) break;
      length += value.length; check(length <= size); chunks.push(Buffer.from(value)); } }
    finally { await reader.cancel().catch(() => {}); }
    phase = 'PIN'; const bytes = Buffer.concat(chunks);
    check(length === size && hash(Buffer.concat([Buffer.from(`blob ${size}\0`),bytes])) === blob);
    phase = 'PARSE'; const source = bytes.toString('utf8');
    if (name === 'LICENSE') { check(source.includes('MIT License')); continue; }
    const mod = new SourceTextModule(source);
    sources.push({ name, source, imports:mod.dependencySpecifiers });
  }
  phase = 'CONTRACT';
  const source = sources[0].source, ref = sources[3].source;
  const names = ['initSPHFluid','measureSPHFrame','SPHFluidSimulation','step','destroy'];
  const signatures = names.map(name => {
    const match = source.match(new RegExp(`(?:function\\s+|^\\s*(?:async\\s+)?)${name}\\s*\\(([^()]{0,160})\\)`, 'm'));
    if (!match) return [name, 'UNRESOLVED'];
    const args = match[1].split(',').map(x => x.trim().match(/^[A-Za-z_$][\w$]{0,23}/)?.[0] ?? 'OBJECT');
    check(args.length <= 8); return [name, args];
  });
  const refs = [...ref.matchAll(/\bexport\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]{0,23})/g)].map(m=>m[1]);
  const summary = JSON.stringify({refs:refs.slice(0,3), imports:sources[0].imports,
    gpuTest: sources[4].source.includes('measureSPHFrame'),
    cpuTest: sources[5].source.includes('measureSPHFrame'),
    referenceTest: sources[6].source.includes('sph.js')});
  const sig = JSON.stringify(signatures.slice(0,3)), methods = JSON.stringify(signatures.slice(3));
  check([summary,sig,methods].every(s => s.length <= 220 && /^[\x20-\x7e]+$/.test(s)));
  appendFileSync(process.env.GITHUB_OUTPUT, `summary=${summary}\nsig=${sig}\nmethods=${methods}\n`); code = 'PASS';
} catch {}
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `code=${code}\nphase=${phase}\nindex=${index}\n`);
if (code !== 'PASS') process.exitCode = 1;
