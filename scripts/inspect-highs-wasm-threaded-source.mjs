// Hosted-only inert inspection. No upstream module is imported or evaluated.
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { SourceTextModule } from 'node:vm';

const commit = 'b76a69ac4e582d4ddff7e1be30548b34f62f905c';
const pins = [
  ['.gitmodules',80,'5e4464fd5af0dec1e6e8368bb29277c80973af71'],
  ['README.md',11671,'f71d01610ebd0740b1f6ddb74063269dac2c406f'],
  ['package.json',2836,'125f0d758c4d00fbe4ec23fa4d3f30bb9d2df8f6'],
  ['build.ts',4022,'e436df53a14a81e8be538ca1842cce64884d7304'],
  ['build/build-mt.sh',1386,'a5c9c4ec353ceab8e9f976556015ba1bed77fd68'],
  ['src/lazy.ts',1330,'042189a0148e14285d3aea1756821782af2cbb02'],
  ['src/client.ts',11874,'f856651613d359b51eb88737e0f4009f486dced2'],
  ['src/solver.ts',20919,'c07cc4ffa62b7b0d15c4ad41426c56e8a33e8465'],
  ['src/worker-mt.ts',9580,'2d0f262273a342b094b084055a0a4a8db2cf9e06'],
  ['dist/lazy.mjs',34994,'3d93de97bd92498ef9981b7ca6edadf0ab03f2e4'],
  ['dist/highs.mt.mjs',3833763,'bcb6fe9fa6ee70d6dcd3ea5d4897ae9f5303f3ff'],
  ['dist/worker.mt.js',8021159,'f2aa98a38303eee33482ccd4f81052279bb7d741'],
];
const check = ok => { if (!ok) throw Error('INSPECTION'); };
const digest = (kind, data) => createHash(kind).update(data).digest('hex');
let code = 'FAILED';
try {
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'
    && process.env.RUNNER_OS === 'Linux' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
    && process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch'
    && process.env.GITHUB_RUN_ATTEMPT === '1' && process.env.EXPECTED_SHA === process.env.GITHUB_SHA
    && /^[0-9a-f]{40}$/.test(process.env.EXPECTED_SHA ?? '') && process.env.GITHUB_OUTPUT
    && process.env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/highs-wasm-threaded-screen.yml@refs/heads/main'
    && process.version === 'v24.22.3' && !process.env.NODE_OPTIONS && !process.env.NODE_PATH);
  const sources = new Map();
  for (const [name, size, blob] of pins) {
    const response = await fetch(`https://raw.githubusercontent.com/the-aiway/highs-wasm/${commit}/${name}`,
      { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(30000) });
    check(response.status === 200 && response.body);
    const reader = response.body.getReader(), chunks = []; let length = 0;
    try { for (;;) { const { value, done } = await reader.read(); if (done) break;
      length += value.length; check(length <= size); chunks.push(Buffer.from(value)); } }
    finally { await reader.cancel().catch(() => {}); }
    const bytes = Buffer.concat(chunks);
    check(length === size && digest('sha1', Buffer.concat([Buffer.from(`blob ${size}\0`), bytes])) === blob);
    sources.set(name, bytes.toString('utf8'));
  }
  const pkg = JSON.parse(sources.get('package.json'));
  check(typeof pkg.version === 'string' && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(pkg.version));
  const license = ['MIT','UNLICENSED','Apache-2.0','BSD-3-Clause','GPL-3.0','AGPL-3.0'].includes(pkg.license)
    ? pkg.license : pkg.license === undefined ? 'ABSENT' : 'OTHER';
  const modules = ['dist/lazy.mjs','dist/highs.mt.mjs','dist/worker.mt.js'].map(name => {
    const source = sources.get(name);
    const module = new SourceTextModule(source); // parse only
    return { imports: module.dependencySpecifiers.length,
      shared: /SharedArrayBuffer|shared\s*:\s*(?:true|!0)/.test(source),
      worker: /new\s+Worker\s*\(/.test(source),
      pthread: /PThread|pthread/.test(source),
      embedded: /data:application\/(?:octet-stream|wasm);base64,|AGFzbQ/.test(source),
      notice: /Copyright|copyright|SPDX-License-Identifier/.test(source) };
  });
  const flags = [pkg.license === 'MIT', /MIT/.test(sources.get('README.md')),
    /variant/.test(sources.get('src/lazy.ts')), /workerUrl/.test(sources.get('src/client.ts')),
    /threads/.test(sources.get('src/solver.ts')), /threads/.test(sources.get('src/worker-mt.ts')),
    /pthread/.test(sources.get('build/build-mt.sh'))];
  const bits = values => values.map(Boolean).map(Number).join('');
  appendFileSync(process.env.GITHUB_OUTPUT, `metadata=${pkg.version}-${license}\nflags=${bits(flags)}\nmodules=${modules.map(m =>
    `${m.imports}-${bits([m.shared,m.worker,m.pthread,m.embedded,m.notice])}`).join('_')}\n`);
  code = 'PASS';
} catch {}
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `code=${code}\n`);
if (code !== 'PASS') process.exitCode = 1;
