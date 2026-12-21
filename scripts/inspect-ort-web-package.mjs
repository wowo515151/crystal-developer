// Hosted-only, data-only inspection of the pinned official ORT Web archive.
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { SourceTextModule } from 'node:vm';
const integrity = '5GeH+bWQ+HxM10z7erGlsWqryrwMbSvm/1tkIsKTT48g0fI19VXVVC435t4t7VsPdSQeS7NmuZPXrQ73k82URw==';
const url = 'https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.31.1.tgz';
const check = ok => { if (!ok) throw Error('ORT_INSPECTION_FAILED'); };
const hash = b => createHash('sha256').update(b).digest('hex');
const selected = ['package.json', 'LICENSE', 'ThirdPartyNotices.txt', 'dist/ort.wasm.min.mjs',
  'dist/ort.webgpu.min.mjs', 'dist/ort-wasm-simd-threaded.mjs', 'dist/ort-wasm-simd-threaded.wasm',
  'dist/ort-wasm-simd-threaded.jsep.mjs', 'dist/ort-wasm-simd-threaded.jsep.wasm'];
check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'
  && process.env.RUNNER_OS === 'Linux' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
  && process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch'
  && process.env.GITHUB_RUN_ATTEMPT === '1' && process.env.EXPECTED_SHA === process.env.GITHUB_SHA
  && /^[0-9a-f]{40}$/.test(process.env.EXPECTED_SHA ?? '') && process.env.GITHUB_OUTPUT
  && process.version === 'v24.22.3' && process.env.ImageVersion === '20261129.29.1'
  && !process.env.NODE_OPTIONS && !process.env.NODE_PATH);
const r = await fetch(url, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(60000) });
check(r.status === 200 && r.body);
const reader = r.body.getReader(), chunks = []; let size = 0;
try {
  for (;;) {
    const { value, done } = await reader.read(); if (done) break;
    size += value.length; check(size <= 128 * 1024 * 1024); chunks.push(Buffer.from(value));
  }
} finally { await reader.cancel().catch(() => {}); }
const archive = Buffer.concat(chunks);
check(createHash('sha512').update(archive).digest('base64') === integrity);
const tar = gunzipSync(archive, { maxOutputLength: 512 * 1024 * 1024 });
const members = new Map(); let pos = 0, count = 0, end = false;
const str = b => b.toString('utf8').split('\0', 1)[0];
const oct = b => { const s = str(b).trim(); check(/^[0-7]+$/.test(s)); return parseInt(s, 8); };
while (pos + 512 <= tar.length) {
  const h = tar.subarray(pos, pos + 512);
  if (h.every(v => v === 0)) { end = true; break; }
  let sum = 0; for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
  check(sum === oct(h.subarray(148, 156)));
  const prefix = str(h.subarray(345, 500)), name = (prefix ? prefix + '/' : '') + str(h.subarray(0, 100));
  const kind = String.fromCharCode(h[156]), length = oct(h.subarray(124, 136));
  check(/^package\/[A-Za-z0-9_./@+-]{1,180}$/.test(name) && !name.includes('..')
    && ['0', '\0', '5'].includes(kind) && !str(h.subarray(157, 257))
    && Number.isSafeInteger(length) && pos + 512 + length <= tar.length && ++count <= 2000);
  if (kind === '5') check(length === 0);
  else {
    const key = name.slice(8); check(!members.has(key));
    members.set(key, tar.subarray(pos + 512, pos + 512 + length));
  }
  pos += 512 + Math.ceil(length / 512) * 512;
}
check(end && members.has('package.json'));
const pkg = JSON.parse(members.get('package.json').toString('utf8'));
check(pkg.name === 'onnxruntime-web' && pkg.version === '1.31.1' && pkg.license === 'MIT');
// Bound the published notice inventory and inspect only module import syntax.
const notices = [...members].filter(([name]) => /(?:^|\/)(?:license|licence|notice|thirdpartynotices)(?:\.txt|\.md)?$/i.test(name))
  .sort(([a], [b]) => a.localeCompare(b, 'en'));
check(notices.length <= 12 && notices.every(([name]) => /^[A-Za-z0-9_./-]{1,100}$/.test(name)));
for (let i = 0; i < 12; i++) {
  const item = notices[i];
  appendFileSync(process.env.GITHUB_OUTPUT, `notice${i}=${item ? item[0] + ':' + item[1].length + ':' + hash(item[1]) : 'absent'}\n`);
}
for (const [i, name] of selected.slice(3, 6).entries()) {
  const source = members.get(name)?.toString('utf8'); check(source);
  const imports = new SourceTextModule(source).dependencySpecifiers;
  const external = imports.filter(s => !s.startsWith('.'));
  const known = new Set(['fs', 'path', 'url', 'module', 'os', 'worker_threads', 'node:fs', 'node:path', 'node:url',
    'node:module', 'node:os', 'node:worker_threads', 'onnxruntime-common', 'onnxruntime-web']);
  const labels = external.map(s => known.has(s) ? s : 'unknown-' + hash(s).slice(0, 12)).sort();
  appendFileSync(process.env.GITHUB_OUTPUT, `imports${i}=${imports.length} static, ${labels.join(',') || 'none'}\n`);
}
const lines = selected.map((name, i) => {
  const b = members.get(name);
  return `member${i}=${b ? name + ':' + b.length + ':' + hash(b) : 'absent'}`;
});
appendFileSync(process.env.GITHUB_OUTPUT, lines.join('\n') + '\n');
