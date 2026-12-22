// Hosted-only structural review. Upstream modules are parsed, never evaluated.
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { SourceTextModule } from 'node:vm';

const commit = '5fe96eb267bb1d4a35fab87aff1c4c30e857172c';
const pins = [
  ['LICENSE',1076,'3daebf190c90f87c166b8e5f3e4f200df33b1e6a'],
  ['js/examples/molecular-dynamics.js',35143,'2ccd5fd26e14d0c21935e0e04f28d651eed9ca31'],
  ['js/examples/sph-fluid.js',34490,'62fd516515f199819c86c393ea823e4618d72a4b'],
  ['js/examples/wave-equation.js',41163,'fa485cc87de6aea1b5483d78ff734284005b077e'],
  ['js/examples/nbody.js',107054,'cc7f82956aee3a9329abebec9a48ebf50d31359f'],
  ['js/gpu-timer.js',11717,'21d71b080d29e4cc8977b0340303d0d59eaad1a7'],
  ['js/phase-clock.js',2380,'163f2d8e1cef295db9f379d2bead6b1661e156dd'],
  ['js/webgpu-utils.js',2277,'71eff5bbd543434b1adee80bbc2684e995a87b6e'],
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
  const summaries = [];
  for (const [i,[name,size,blob]] of pins.entries()) {
    index = i; phase = 'FETCH';
    const response = await fetch(`https://raw.githubusercontent.com/scttfrdmn/webgpu-compute-exploration/${commit}/${name}`,
      { redirect:'error', credentials:'omit', signal:AbortSignal.timeout(30000) });
    check(response.status === 200 && response.body);
    const reader = response.body.getReader(), chunks = []; let length = 0;
    try { for (;;) { const {value,done} = await reader.read(); if (done) break;
      length += value.length; check(length <= size); chunks.push(Buffer.from(value)); } }
    finally { await reader.cancel().catch(() => {}); }
    const bytes = Buffer.concat(chunks);
    phase = 'PIN';
    check(length === size && hash(Buffer.concat([Buffer.from(`blob ${size}\0`),bytes])) === blob);
    const source = bytes.toString('utf8');
    if (name === 'LICENSE') { phase = 'LICENSE'; check(source.includes('MIT License')); continue; }
    phase = 'PARSE';
    const mod = new SourceTextModule(source);
    phase = 'IMPORTS';
    const allowed = ['../gpu-timer.js','../phase-clock.js','./gpu-timer.js','./phase-clock.js',
      '../webgpu-utils.js','./webgpu-utils.js'];
    const imports = mod.dependencySpecifiers.map(s => allowed.includes(s) ? s : 'OTHER');
    phase = 'EXPORTS';
    const exports = [...source.matchAll(/\bexport\s+(?:default\s+)?(?:async\s+)?(?:class|function)\s+([A-Za-z_$][\w$]{0,63})/g)]
      .map(m => m[1]);
    for (const m of source.matchAll(/\bexport\s*\{([^}]{1,500})\}/g)) {
      for (const item of m[1].split(',')) {
        const name = item.trim().split(/\s+as\s+/).at(-1);
        if (/^[A-Za-z_$][\w$]{0,63}$/.test(name)) exports.push(name);
      }
    }
    check(exports.length <= 80 && exports.every(s => /^[A-Za-z_$][\w$]{0,63}$/.test(s)));
    const methods = ['loadBodies','measureForces','encodeCompute','initialize','init','dispose','destroy','step','readState','readback','readbackState'];
    const markers = methods.filter(m => new RegExp(`\\b${m}\\s*\\(`).test(source));
    if (name.startsWith('js/examples/')) summaries.push({ file:name.split('/').at(-1), imports,
      api:exports.filter(s => s.length <= 24 && /sim|init|create|step|load|read|measure|destroy/i.test(s)).slice(0,3),
      exportCount:exports.length, methods:markers.slice(0,5),
      compute:/createComputePipeline|createComputePipelineAsync/.test(source),
      readback:/mapAsync/.test(source) });
  }
  phase = 'SUMMARY';
  check(summaries.length === 4);
  for (const [i, summary] of summaries.entries()) {
    const value = JSON.stringify(summary);
    check(value.length <= 240 && /^[\x20-\x7e]+$/.test(value));
    appendFileSync(process.env.GITHUB_OUTPUT, `summary${i}=${value}\n`);
  }
  code = 'PASS';
} catch {}
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `code=${code}\nphase=${phase}\nindex=${index}\n`);
if (code !== 'PASS') process.exitCode = 1;
