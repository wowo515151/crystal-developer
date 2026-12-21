// Hosted Chromium only. Serve the fixed owned build on loopback, never accept a URL.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = path.join(root, '.sdk-browser-dist');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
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
  await build({ configFile: path.join(root, 'apps/web/sdk-guest-browser/vite.config.mjs'), logLevel: 'silent' });
  const inventory = [];
  function walk(dir, prefix = '') {
    for (const name of readdirSync(dir).sort()) {
      assert.match(name, /^[A-Za-z0-9_.-]+$/);
      const file = path.join(dir, name), stat = lstatSync(file), relative = prefix + name;
      assert.ok(!stat.isSymbolicLink());
      if (stat.isDirectory()) walk(file, relative + '/');
      else { assert.ok(stat.isFile() && stat.size <= 32 * 1024 * 1024); inventory.push([relative, hash(readFileSync(file))]); }
    }
  }
  walk(dist);
  assert.ok(inventory.some(([name]) => name.endsWith('.wasm')) && inventory.length > 3 && inventory.length < 100);
  const assets = new Map(inventory.map(([name]) => [name, path.join(dist, name)]));
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css' };
  phase = 'HOST';
  server = createServer((req, res) => {
    const prefix = '/crystal-developer/';
    const url = req.url || '';
    const relative = url === prefix ? 'index.html' : url.startsWith(prefix) ? url.slice(prefix.length) : '';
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
    const url = route.request().url();
    if (url.startsWith('http://127.0.0.1:4187/crystal-developer/')) return route.continue();
    external++; return route.abort();
  });
  const page = await context.newPage();
  phase = 'PROBE';
  await page.goto('http://127.0.0.1:4187/crystal-developer/', { waitUntil: 'load', timeout: 30000 });
  await page.waitForFunction(() => !!window.sdkGuestProbe, null, { timeout: 30000 });
  const result = await page.evaluate(async () => window.sdkGuestProbe.run());
  assert.equal(result.passed, true); assert.equal(result.workers, 3); assert.equal(result.terminated, 3); assert.equal(external, 0);
  await context.close();
  console.log('SDK_BROWSER_PASSED ' + version + ' ' + hash(JSON.stringify(inventory)) + ' ' + hash(readFileSync(path.join(root, 'apps/web/sdk-guest-browser/sdk.d.ts.txt'))));
} catch {
  console.log('SDK_BROWSER_PHASE_' + phase + '_FAILED'); process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
