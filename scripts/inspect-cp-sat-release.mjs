// GitHub-hosted data-only inspection of the pinned upstream release. No extraction or imports.
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const pin = '03a5c8f98d472132e47cdbf634d4fae1aad6515aa88d2e0de017d15b0f6fa06c';
const size = 7260582;
const requireCondition = ok => { if (!ok) throw Error('INSPECTION_FAILED'); };
const sha = b => createHash('sha256').update(b).digest('hex');
async function readRelease() {
  let url = 'https://api.github.com/repos/Axelwickm/or-tools-wasm/releases/assets/834266644';
  let response;
  for (let i = 0; i < 3; i++) {
    const host = new URL(url).hostname;
    requireCondition(new URL(url).protocol === 'https:' && ['api.github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(host));
    response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(30000), headers: {
      Accept: 'application/octet-stream', 'User-Agent': 'crystal-developer-cp-sat-inspector',
      ...(host === 'api.github.com' ? { Authorization: 'Bearer ' + process.env.GITHUB_TOKEN } : {})
    } });
    if (![301, 302, 303, 307, 308].includes(response.status)) break;
    const location = response.headers.get('location');
    requireCondition(location); url = new URL(location, url).href;
    await response.body?.cancel();
  }
  requireCondition(response?.status === 200 && response.body);
  const reader = response.body.getReader(), chunks = []; let count = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      count += value.length; requireCondition(count <= size); chunks.push(Buffer.from(value));
    }
  } finally { await reader.cancel().catch(() => {}); }
  const bytes = Buffer.concat(chunks);
  requireCondition(count === size && sha(bytes) === pin);
  return bytes;
}
function inspect(bytes) {
  const tar = gunzipSync(bytes, { maxOutputLength: 128 * 1024 * 1024 });
  const members = new Map(); let pos = 0, end = false;
  const str = b => b.toString('utf8').split('\0', 1)[0];
  const octal = b => { const s = str(b).trim(); requireCondition(/^[0-7]+$/.test(s)); return parseInt(s, 8); };
  while (pos + 512 <= tar.length) {
    const h = tar.subarray(pos, pos + 512);
    if (h.every(v => v === 0)) { end = true; break; }
    let checksum = 0;
    for (let i = 0; i < 512; i++) checksum += i >= 148 && i < 156 ? 32 : h[i];
    requireCondition(checksum === octal(h.subarray(148, 156)));
    const prefix = str(h.subarray(345, 500));
    const name = (prefix ? prefix + '/' : '') + str(h.subarray(0, 100));
    const kind = String.fromCharCode(h[156]), length = octal(h.subarray(124, 136));
    requireCondition(name.startsWith('package/') && !name.includes('\\') && !name.includes('\ufffd')
      && name.split('/').every((v, i, a) => (v && v !== '.' && v !== '..') || (!v && i === a.length - 1))
      && ['0', '\0', '5'].includes(kind) && !str(h.subarray(157, 257)) && !members.has(name)
      && Number.isSafeInteger(length) && pos + 512 + length <= tar.length && members.size < 1024);
    if (kind === '5') requireCondition(length === 0);
    else members.set(name, tar.subarray(pos + 512, pos + 512 + length));
    pos += 512 + Math.ceil(length / 512) * 512;
  }
  requireCondition(end && members.has('package/package.json'));
  const metadata = JSON.parse(members.get('package/package.json').toString('utf8'));
  requireCondition(metadata.name === 'cp-sat-wasm' && metadata.version === '2.2.1');
  const dependencies = Object.keys(metadata.dependencies ?? {});
  const optional = Object.keys(metadata.optionalDependencies ?? {}).length + Object.keys(metadata.peerDependencies ?? {}).length;
  const names = [...members.keys()];
  const wasm = names.filter(n => n.endsWith('.wasm')).length;
  const workers = names.filter(n => /worker[^/]*\.[cm]?js$/i.test(n)).length;
  const licenses = names.filter(n => /(?:^|\/)(?:licen[cs]e|notice|copying|third[-_]?party)(?:[._-]|$)/i.test(n)).length;
  const depClass = optional ? 'OPTIONAL' : !dependencies.length ? 'NONE'
    : dependencies.every(n => ['protobufjs', 'long'].includes(n)) ? 'PROTOBUF' : 'OTHER';
  const js = names.filter(n => /\.[cm]?js$/.test(n)).map(n => members.get(n).toString('utf8'));
  const bare = new Set();
  for (const source of js) {
    for (const m of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"]([^'"\r\n]{1,120})['"]/g)) {
      if (!m[1].startsWith('.') && !m[1].startsWith('node:')) bare.add(m[1]);
    }
  }
  const importClass = !bare.size ? 'NONE' : [...bare].every(n => /^(protobufjs|long)(\/|$)/.test(n)) ? 'PROTOBUF' : 'OTHER';
  const license = metadata.license === 'Apache-2.0' ? 'APACHE' : 'OTHER';
  const counts = [members.size, wasm, workers, licenses];
  requireCondition(counts.every(n => Number.isSafeInteger(n) && n >= 0 && n <= 1024));
  return { depClass, importClass, license, counts };
}
try {
  requireCondition(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'
    && process.env.RUNNER_OS === 'Linux' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
    && process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch'
    && process.env.GITHUB_RUN_ATTEMPT === '1' && process.env.GITHUB_WORKFLOW_REF ===
      'wowo515151/crystal-developer/.github/workflows/cp-sat-release-screen.yml@refs/heads/main'
    && /^[0-9a-f]{40}$/.test(process.env.EXPECTED_SHA ?? '') && process.env.EXPECTED_SHA === process.env.GITHUB_SHA
    && process.env.GITHUB_TOKEN && process.env.GITHUB_OUTPUT && process.version === 'v24.22.3'
    && process.env.ImageVersion === '20261129.29.1' && !process.env.NODE_OPTIONS && !process.env.NODE_PATH);
  const r = inspect(await readRelease());
  appendFileSync(process.env.GITHUB_OUTPUT, `deps=${r.depClass}\nimports=${r.importClass}\nlicense=${r.license}\ncounts=${r.counts.join('-')}\n`);
} catch { process.exitCode = 1; }
