// Hosted-only, inert provenance inspection. Never instantiate or execute upstream bytes.
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';

const env = process.env;
const fail = () => { throw Error('GANSU_NOTICE_SCREEN_FAILED'); };
const require = value => { if (!value) fail(); };
require(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
  && env.RUNNER_OS === 'Linux' && env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
  && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_EVENT_NAME === 'workflow_dispatch'
  && env.GITHUB_RUN_ATTEMPT === '1' && env.EXPECTED_SHA === env.GITHUB_SHA
  && /^[0-9a-f]{40}$/.test(env.EXPECTED_SHA ?? '') && env.GITHUB_OUTPUT
  && !env.NODE_OPTIONS && !env.NODE_PATH);

const commit = '58237bc616e9795f393b3d5272805ecef6d377ad';
const tree = '9798eac61315517255e05cc1faac9a2c8c477434';
const base = 'https://api.github.com/repos/Yasuaki-Ito/GANSU-Lite';
const hash = (kind, bytes) => createHash(kind).update(bytes).digest('hex');
const out = (key, value) => appendFileSync(env.GITHUB_OUTPUT, `${key}=${JSON.stringify(value)}\n`);
async function get(url, limit) {
  const response = await fetch(url, { redirect: 'error', credentials: 'omit',
    signal: AbortSignal.timeout(30000), headers: url.startsWith('https://api.github.com/') && env.GITHUB_TOKEN
      ? { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json' } : {} });
  require(response.status === 200 && response.body);
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length; require(size <= limit); chunks.push(Buffer.from(value));
    }
  } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks);
}
const json = async url => JSON.parse((await get(url, 2 * 1024 * 1024)).toString('utf8'));
const commitInfo = await json(`${base}/git/commits/${commit}`);
require(commitInfo.sha === commit && commitInfo.tree?.sha === tree);
const listing = await json(`${base}/git/trees/${tree}?recursive=1`);
require(listing.sha === tree && listing.truncated === false && listing.tree?.length === 247);
const entries = new Map(listing.tree.filter(x => x.type === 'blob').map(x => [x.path, x]));
const pinned = new Map([
  ['LICENSE', '61618c53386a9834e13107cfcd521b65dab154a3'],
  ['wasm-eri/Cargo.toml', '3640ff00670297562aef421be933632efc9c9ac1'],
  ['wasm-eri/Cargo.lock', 'a84cf63b6fff80b56330ccd619d9b65f46e05d4e'],
  ['docs/wasm/wasm_eri_bg.wasm', '00622ef17da091692d6ddb298f1433ba3ea36eb1'],
  ['docs/wasm/wasm_eri_simd_bg.wasm', '820eeafbd8dc701659217c5781b9341f91e3b9e3'],
]);
const metadataPaths = [...entries.values()].filter(x =>
  /(?:^|\/)(?:rust-toolchain(?:\.toml)?|build\.rs|LICENSE[^/]*|NOTICE[^/]*|COPYRIGHT[^/]*)$/i.test(x.path)
  || /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(x.path))
  .map(x => ({ path: x.path, sha: x.sha, bytes: x.size }));
require(metadataPaths.length <= 64 && metadataPaths.every(x => /^[A-Za-z0-9_./-]{1,180}$/.test(x.path)));

function wasmMetadata(bytes) {
  require(bytes.subarray(0, 8).equals(Buffer.from([0, 97, 115, 109, 1, 0, 0, 0])));
  let pos = 8;
  const number = end => {
    let value = 0, shift = 0;
    for (let i = 0; i < 5; i++) {
      require(pos < end); const b = bytes[pos++]; value += (b & 127) * 2 ** shift;
      if (!(b & 128)) { require(value <= 0xffffffff); return value; } shift += 7;
    } fail();
  };
  const string = end => {
    const size = number(end); require(size <= 4096 && pos + size <= end);
    const result = bytes.toString('utf8', pos, pos + size); pos += size; return result;
  };
  const customs = [], producers = [];
  while (pos < bytes.length) {
    const kind = bytes[pos++], size = number(bytes.length), end = pos + size;
    require(end <= bytes.length);
    if (kind === 0) {
      const name = string(end); require(/^[A-Za-z0-9_.:-]{1,100}$/.test(name));
      customs.push({ name, bytes: end - pos, sha256: hash('sha256', bytes.subarray(pos, end)) });
      if (name === 'producers') {
        const fields = number(end); require(fields <= 16);
        for (let i = 0; i < fields; i++) {
          const field = string(end), count = number(end); require(count <= 32);
          for (let j = 0; j < count; j++) {
            const tool = string(end), version = string(end);
            require(/^[A-Za-z0-9_. +()-]{1,160}$/.test(field)
              && /^[A-Za-z0-9_. +()-]{1,160}$/.test(tool)
              && /^[A-Za-z0-9_. +()-]{0,160}$/.test(version));
            producers.push({ field, tool, version });
          }
        }
        require(pos === end);
      }
    }
    pos = end;
  }
  return { customs, producers };
}

const files = [];
for (const [path, sha] of pinned) {
  const entry = entries.get(path); require(entry?.sha === sha && entry.size <= 1024 * 1024);
  const bytes = await get(`https://raw.githubusercontent.com/Yasuaki-Ito/GANSU-Lite/${commit}/${path}`, 1024 * 1024);
  require(bytes.length === entry.size && hash('sha1', Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes])) === sha);
  const row = { path, blob: sha, bytes: bytes.length, sha256: hash('sha256', bytes) };
  if (path.endsWith('.wasm')) row.wasmMetadata = wasmMetadata(bytes);
  files.push(row);
}
out('screen', { commit, tree, entryCount: listing.tree.length, metadataPaths, files,
  scope: 'Inert GitHub metadata only; producer fields do not attest complete linked notices or build provenance.' });
