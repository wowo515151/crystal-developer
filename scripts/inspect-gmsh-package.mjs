// Hosted, data-only inspection of one pinned official package. No installation or execution.
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

const integrity = 'kHM60uvq2qWGUpmW3jv3DB2i/CYhywzKY4neHX+CDWXGpvv57OEm2LC5CG9RDMChYHS8M5lF5RWvayAgQBTfBQ==';
const url = 'https://registry.npmjs.org/@loumalouomega/gmsh-wasm/-/gmsh-wasm-0.4.0.tgz';
const limit = 64 * 1024 * 1024;
const check = ok => { if (!ok) throw Error('INSPECTION_FAILED'); };
const digest = b => createHash('sha256').update(b).digest('hex');

async function fetchPackage() {
  const r = await fetch(url, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(60000) });
  check(r.status === 200 && r.body);
  const reader = r.body.getReader(), chunks = []; let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      size += value.length; check(size <= limit); chunks.push(Buffer.from(value));
    }
  } finally { await reader.cancel().catch(() => {}); }
  const bytes = Buffer.concat(chunks);
  check(createHash('sha512').update(bytes).digest('base64') === integrity);
  return bytes;
}

function inspect(bytes) {
  const tar = gunzipSync(bytes, { maxOutputLength: limit });
  const members = new Map(); let pos = 0, end = false;
  const str = b => b.toString('utf8').split('\0', 1)[0];
  const octal = b => { const s = str(b).trim(); check(/^[0-7]+$/.test(s)); return parseInt(s, 8); };
  while (pos + 512 <= tar.length) {
    const h = tar.subarray(pos, pos + 512);
    if (h.every(v => v === 0)) { end = true; break; }
    let sum = 0; for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
    check(sum === octal(h.subarray(148, 156)));
    const prefix = str(h.subarray(345, 500));
    const name = (prefix ? prefix + '/' : '') + str(h.subarray(0, 100));
    const kind = String.fromCharCode(h[156]), length = octal(h.subarray(124, 136));
    check(/^package\/[A-Za-z0-9_./-]{1,90}$/.test(name) && !name.includes('..')
      && name.split('/').every((p, i, a) => p || i === a.length - 1)
      && ['0', '\0', '5'].includes(kind) && !str(h.subarray(157, 257))
      && !members.has(name) && Number.isSafeInteger(length) && pos + 512 + length <= tar.length && members.size < 13);
    if (kind === '5') check(length === 0);
    else members.set(name, tar.subarray(pos + 512, pos + 512 + length));
    pos += 512 + Math.ceil(length / 512) * 512;
  }
  check(end && members.size === 13 && members.has('package/package.json'));
  const p = JSON.parse(members.get('package/package.json').toString('utf8'));
  check(p.name === '@loumalouomega/gmsh-wasm' && p.version === '0.4.0' && p.license === 'GPL-2.0-or-later'
    && ['dependencies', 'optionalDependencies', 'peerDependencies', 'bundledDependencies'].every(k => !Object.keys(p[k] ?? {}).length)
    && members.has('package/dist/gmsh.mjs') && members.has('package/dist/gmsh-core.wasm'));
  return members;
}
export async function readHostedGmshPackage() {
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'
    && process.env.RUNNER_OS === 'Linux' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
    && process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch'
    && process.env.GITHUB_RUN_ATTEMPT === '1' && process.env.EXPECTED_SHA === process.env.GITHUB_SHA
    && /^[0-9a-f]{40}$/.test(process.env.EXPECTED_SHA ?? '') && process.version === 'v24.22.3'
    && process.env.ImageVersion === '20261129.29.1' && !process.env.NODE_OPTIONS && !process.env.NODE_PATH);
  return inspect(await fetchPackage());
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) try {
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'
    && process.env.RUNNER_OS === 'Linux' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
    && process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch'
    && process.env.GITHUB_RUN_ATTEMPT === '1' && process.env.GITHUB_WORKFLOW_REF ===
      'wowo515151/crystal-developer/.github/workflows/gmsh-package-screen.yml@refs/heads/main'
    && /^[0-9a-f]{40}$/.test(process.env.EXPECTED_SHA ?? '') && process.env.EXPECTED_SHA === process.env.GITHUB_SHA
    && process.env.GITHUB_OUTPUT && process.version === 'v24.22.3' && process.env.ImageVersion === '20261129.29.1'
    && !process.env.NODE_OPTIONS && !process.env.NODE_PATH);
  const inventory = [...await readHostedGmshPackage()].sort(([a], [b]) => a.localeCompare(b, 'en'))
    .map(([name, body]) => `${name}:${body.length}:${digest(body)}`);
  appendFileSync(process.env.GITHUB_OUTPUT, inventory.map((v, i) => `member${i}=${v}\n`).join(''));
} catch { process.exitCode = 1; }
