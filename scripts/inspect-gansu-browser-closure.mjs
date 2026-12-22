// Hosted-only structural review of an immutable GitHub Pages solver bundle.
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { SourceTextModule } from 'node:vm';
const env = process.env;
const check = value => { if (!value) throw Error('GANSU_SCREEN_FAILED'); };
check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
  && env.RUNNER_OS === 'Linux' && env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
  && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_EVENT_NAME === 'workflow_dispatch'
  && env.GITHUB_RUN_ATTEMPT === '1' && env.EXPECTED_SHA === env.GITHUB_SHA
  && /^[0-9a-f]{40}$/.test(env.EXPECTED_SHA ?? '') && env.GITHUB_OUTPUT
  && process.version === 'v24.22.3' && env.ImageVersion === '20261129.29.1'
  && !env.NODE_OPTIONS && !env.NODE_PATH);
const commit = '58237bc616e9795f393b3d5272805ecef6d377ad';
const files = [
  ['LICENSE', '61618c53386a9834e13107cfcd521b65dab154a3'],
  ['docs/assets/scfWorker-DAwE98cC.js', '12abad7da0324589d51b96698e1ee4ff765ca763'],
  ['docs/wasm/wasm_eri.js', 'b8e58f5b2af20c64a158ff5b4971f309a3193aae'],
  ['docs/wasm/wasm_eri_bg.wasm', '00622ef17da091692d6ddb298f1433ba3ea36eb1'],
  ['docs/wasm/wasm_eri_simd_bg.wasm', '820eeafbd8dc701659217c5781b9341f91e3b9e3'],
];
const hash = (algorithm, bytes) => createHash(algorithm).update(bytes).digest('hex');
const out = (key, value) => appendFileSync(env.GITHUB_OUTPUT, key + '=' + value + '\n');
for (const [i, [path, blob]] of files.entries()) {
  const response = await fetch('https://raw.githubusercontent.com/Yasuaki-Ito/GANSU-Lite/' + commit + '/' + path,
    { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(60000) });
  check(response.status === 200 && response.body);
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length; check(size <= 4 * 1024 * 1024);
      chunks.push(Buffer.from(value));
    }
  } finally { await reader.cancel().catch(() => {}); }
  const bytes = Buffer.concat(chunks);
  check(hash('sha1', Buffer.concat([Buffer.from('blob ' + bytes.length + '\0'), bytes])) === blob);
  if (path.endsWith('.wasm')) check(bytes.subarray(0, 4).equals(Buffer.from([0, 97, 115, 109])));
  out('file' + i, bytes.length + ':' + hash('sha256', bytes));
  if (path.endsWith('.js')) {
    const source = bytes.toString('utf8');
    const imports = new SourceTextModule(source).dependencySpecifiers;
    const known = new Set(files.map(([p]) => p.split('/').at(-1)));
    const labels = imports.map(s => s.startsWith('.') && known.has(s.split('/').at(-1))
      ? s.split('/').at(-1) : 'unknown-' + hash('sha256', s).slice(0, 12));
    out('imports' + i, imports.length + ':' + (labels.sort().join(',') || 'none'));
    out('features' + i, [ /\bfetch\s*\(/.test(source), /\bimport\s*\(/.test(source),
      /\b(?:eval|Function)\s*\(/.test(source), /\b(?:Worker|SharedWorker)\s*\(/.test(source),
      /\bWebAssembly\b/.test(source), /\bnavigator\.gpu\b/.test(source) ].map(Number).join(''));
  }
}
