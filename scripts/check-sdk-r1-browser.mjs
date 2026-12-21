// Hosted only. Serve the fixed owned build and one pinned synthetic catalogue.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = path.join(root, '.sdk-r1-browser-dist');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const pack = 'synthetic_v1-1220224a2421b2b5497d5d02812d8cdd4f235893a213514749d78d51ecff180b';
const phases = Object.freeze(['BOOTSTRAP', 'BUILD', 'HOST', 'CHROME', 'PAGE', 'MODULE', 'PROBE', 'ENVIRONMENT', 'SETUP', 'POSITIVE', 'STOP', 'RECOVERY']);
let phase = 'BOOTSTRAP', server, browser;
try {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
  assert.equal(process.version, 'v24.22.3');
  assert.ok(!process.env.NODE_OPTIONS && !process.env.NODE_PATH);
  phase = 'BUILD';
  const { build } = await import('vite');
  await build({ configFile: path.join(root, 'apps/web/sdk-r1-browser/vite.config.mjs'), logLevel: 'silent' });
  const inventory = [], assets = new Map();
  function walk(dir, prefix = '') {
    for (const name of readdirSync(dir).sort()) {
      assert.match(name, /^[A-Za-z0-9_.-]+$/);
      const file = path.join(dir, name), stat = lstatSync(file), relative = prefix + name;
      assert.ok(!stat.isSymbolicLink());
      if (stat.isDirectory()) walk(file, relative + '/');
      else {
        assert.ok(stat.isFile() && stat.size <= 32 * 1024 * 1024);
        inventory.push([relative, hash(readFileSync(file))]); assets.set(relative, file);
      }
    }
  }
  walk(dist);
  assert.ok(inventory.some(([name]) => name.endsWith('.wasm')) && inventory.length > 3 && inventory.length < 100);
  const packRoot = path.join(root, 'apps/web/public/data-packs/packs', pack);
  const manifestBytes = readFileSync(path.join(packRoot, 'manifest.json'));
  assert.equal(hash(manifestBytes), '64dc0a10df82b2471a6eb12a56d08e7b1e8dca402094294ae7ed312d5dc1d1ec');
  const manifest = JSON.parse(manifestBytes);
  assert.equal(manifest.content, 'synthetic'); assert.equal(manifest.shards.length, 6);
  const prefix = 'data-packs/packs/' + pack + '/';
  assets.set(prefix + 'manifest.json', path.join(packRoot, 'manifest.json'));
  for (const shard of manifest.shards) {
    assert.match(shard.path, /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.json$/);
    const file = path.join(packRoot, shard.path), bytes = readFileSync(file);
    assert.equal(bytes.length, shard.bytes); assert.equal(hash(bytes), shard.sha256);
    assets.set(prefix + shard.path, file);
  }
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css', '.json': 'application/json' };
  phase = 'HOST';
  server = createServer((req, res) => {
    const base = '/crystal-developer/', url = req.url || '';
    const relative = url === base ? 'index.html' : url.startsWith(base) ? url.slice(base.length) : '';
    const file = assets.get(relative);
    if (req.method !== 'GET' || !file) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream',
      'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; base-uri 'none'; object-src 'none'",
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
    res.end(readFileSync(file));
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(4187, '127.0.0.1', resolve); });
  phase = 'CHROME';
  assert.ok(existsSync('/usr/bin/google-chrome'));
  const { chromium } = await import('playwright-core');
  browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--no-first-run'] });
  const version = browser.version();
  assert.match(version, /^\d{2,3}\.\d+\.\d+\.\d+$/);
  const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: 'block' });
  let external = 0;
  await context.route('**/*', route => {
    if (route.request().url().startsWith('http://127.0.0.1:4187/crystal-developer/')) return route.continue();
    external++; return route.abort();
  });
  const page = await context.newPage();
  phase = 'PAGE';
  await page.goto('http://127.0.0.1:4187/crystal-developer/', { waitUntil: 'load', timeout: 30000 });
  phase = 'MODULE';
  await page.waitForFunction(() => !!window.sdkR1Probe, null, { timeout: 30000 });
  phase = 'PROBE';
  const result = await page.evaluate(async () => window.sdkR1Probe.run());
  if (!result.passed) {
    switch (result.phase) {
      case 'ENVIRONMENT': phase = 'ENVIRONMENT'; break;
      case 'SETUP': phase = 'SETUP'; break;
      case 'POSITIVE': phase = 'POSITIVE'; break;
      case 'STOP': phase = 'STOP'; break;
      case 'RECOVERY': phase = 'RECOVERY'; break;
    }
    throw new Error('PROBE_FAILED');
  }
  assert.equal(result.passed, true); assert.equal(result.workers, 3); assert.equal(result.terminated, 3);
  assert.match(result.resultSHA256, /^[a-f0-9]{64}$/); assert.equal(external, 0);
  await context.close();
  console.log('SDK_R1_BROWSER_PASSED ' + version + ' ' + hash(JSON.stringify(inventory)) + ' ' + result.resultSHA256);
} catch {
  console.log('SDK_R1_BROWSER_PHASE_' + (phases.includes(phase) ? phase : 'BOOTSTRAP') + '_FAILED'); process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
