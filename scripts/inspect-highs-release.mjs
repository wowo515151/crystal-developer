// Inspect GitHub release bytes as data only. Never import or execute the loader.
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';

const fail = () => { throw Error('INSPECTION_FAILED'); };
const sha = b => createHash('sha256').update(b).digest('hex');
const assets = [
  [897647765, 168194, '2ff9053ac85e9474a4ad9b373c5ed85b71e3c49c549b61d4551301debb6bbaf5'],
  [897647763, 4149570, '6d9b2ac11cf8e748df49ad1a55866dcc41ebf0669a907b4c7193fbeaa9cfe708'],
];
async function asset([id, size, digest]) {
  const response = await fetch('https://api.github.com/repos/ERGO-Code/highs-js/releases/assets/' + id, {
    headers: { Accept: 'application/octet-stream', Authorization: 'Bearer ' + process.env.GITHUB_TOKEN,
      'User-Agent': 'crystal-developer-release-inspector', 'X-GitHub-Api-Version': '2022-11-28' },
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok || !response.body) fail();
  const reader = response.body.getReader(), chunks = []; let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      length += value.length; if (length > size) fail(); chunks.push(Buffer.from(value));
    }
  } finally { await reader.cancel().catch(() => {}); }
  const bytes = Buffer.concat(chunks);
  if (bytes.length !== size || sha(bytes) !== digest) fail();
  return bytes;
}
try {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_REPOSITORY !== 'wowo515151/crystal-developer'
    || process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || process.env.GITHUB_RUN_ATTEMPT !== '1'
    || process.env.GITHUB_REF !== 'refs/heads/main' || process.env.EXPECTED_SHA !== process.env.GITHUB_SHA
    || !/^[0-9a-f]{40}$/.test(process.env.EXPECTED_SHA ?? '') || !process.env.GITHUB_TOKEN
    || !process.env.GITHUB_OUTPUT || process.version !== 'v24.22.3') fail();
  const [loader] = await Promise.all(assets.map(asset));
  const source = new TextDecoder('utf-8', { fatal: true }).decode(loader);
  const vocabulary = ['Highs_create','Highs_run','createModel','solve','ObjectValue','HighsValidationError',
    'highs.wasm','import.meta.url','new Worker','SharedArrayBuffer','PThread','WebAssembly','locateFile'];
  const signals = vocabulary.filter(s => source.includes(s)).join(',') || 'NONE';
  const imports = [...source.matchAll(/\bimport\s*\(\s*(['"])([^'"\r\n]{1,80})\1\s*\)/gu)].map(m => m[2]);
  const allowed = new Set(['module','node:module','fs','node:fs','path','node:path','url','node:url','worker_threads','node:worker_threads','crypto','node:crypto']);
  const importClass = [...new Set(imports.map(s => allowed.has(s) ? s : 'OTHER'))].sort().join(',') || 'NONE';
  const dynamicCount = [...source.matchAll(/\bimport\s*\(/gu)].length;
  const staticCount = [...source.matchAll(/\b(?:import|export)\s+(?:[^;\n]{0,120}?\s+from\s*)?['"]/gu)].length;
  appendFileSync(process.env.GITHUB_OUTPUT, `signals=${signals}\nimports=${importClass}\ndynamic=${dynamicCount}\nstatic=${staticCount}\n`);
} catch { process.exitCode = 1; }
