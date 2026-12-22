import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';

// Hosted-only static inspection of pinned upstream artifacts. Never evaluate them.
const hash = b => createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');
const base = 'https://raw.githubusercontent.com/gpujs/gpu.js/95c1d6922e8f14f1a9693193c9efe69cfd58dd48/';
const files = [
  ['dist/gpu-browser.js', 1145769, 'd5d14b7972bab90a483a3af22c9c06668ffdb1d0'],
  ['src/vendor/gl-wiretap.js', 17117, 'c666c555aeebfb1c7c4039fe16c2839850d1af41'],
  ['scripts/build.js', 3013, '4bbe7375c0d44f7fa820145d1a58175dcae807da'],
];
const check = (condition, code) => { if (!condition) throw Error(code); };
async function readPinned([name, size, blob]) {
  const response = await fetch(base + name, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(30000) });
  check(response.status === 200 && response.body, 'HTTP');
  const reader = response.body.getReader(), chunks = []; let length = 0;
  try { for (;;) {
    const { value, done } = await reader.read(); if (done) break;
    length += value.length; check(length <= size, 'SIZE'); chunks.push(Buffer.from(value));
  } } finally { await reader.cancel().catch(() => {}); }
  const bytes = Buffer.concat(chunks); check(length === size && hash(bytes) === blob, 'PIN');
  return bytes.toString('utf8');
}
let result = 'HOST';
try {
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'
    && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' && process.env.GITHUB_REF === 'refs/heads/main'
    && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' && process.env.GITHUB_RUN_ATTEMPT === '1'
    && process.env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/browser-solver-notices.yml@refs/heads/main'
    && /^[0-9a-f]{40}$/.test(process.env.EXPECTED_SHA || '') && process.env.EXPECTED_SHA === process.env.GITHUB_SHA
    && !process.env.NODE_OPTIONS && !process.env.NODE_PATH, 'HOST');
  const [bundle, vendor, build] = await Promise.all(files.map(readPinned));
  const markers = ['acorn', 'gl-wiretap', 'gpu-mock', 'webgpu', 'node_modules/', 'Copyright', 'Permission is hereby granted'];
  const flags = Object.fromEntries(markers.map(marker => [marker, bundle.includes(marker)]));
  const header = vendor.slice(0, Math.max(0, vendor.indexOf('*/') + 2));
  const report = { ...flags, vendorHeaderMIT: /MIT|Permission is hereby granted/i.test(header),
    vendorHeaderCopyright: /copyright/i.test(header), ...Object.fromEntries(['acorn','gl','webgpu','worker_threads','os'].map(x => ['build_' + x, build.includes(x)])) };
  result = 'PASS';
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `result=${result}\n` + Object.entries(report).map(([key, value]) => `${key.replace(/[^A-Za-z0-9_]/g, '_')}=${value}\n`).join(''));
} catch (error) {
  result = ['HOST','HTTP','SIZE','PIN'].includes(error?.message) ? error.message : 'OTHER';
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `result=${result}\n`);
  process.exitCode = 1;
}
