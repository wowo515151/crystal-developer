import assert from 'node:assert/strict';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
const base = '/crystal-developer/';
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.wasm': 'application/wasm', '.css': 'text/css', '.map': 'application/json', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };
export function staticInventory(directory, prefix = '') {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    assert.ok(!entry.isSymbolicLink()); const file = path.join(directory, entry.name), name = prefix + entry.name;
    if (entry.isDirectory()) return staticInventory(file, name + '/');
    const stat = lstatSync(file); assert.ok(stat.isFile() && stat.nlink === 1);
    const bytes = readFileSync(file); return [{ path: name, bytes: bytes.length, gzipBytes: gzipSync(bytes, { level: 9 }).length, sha256: createHash('sha256').update(bytes).digest('hex') }];
  });
}
/** Call only after the caller's strict type checks; never provisions browsers on the workstation. */
export async function withHostedBrowser({ configFile, dist, port, report, save, existingArtifact = false }, action) {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  const directory = path.resolve(dist), origin = 'http://127.0.0.1:' + port;
  if (!existingArtifact) { const { build } = await import('vite'); await build({ configFile: path.resolve(configFile) }); }
  report.artifactMode = existingArtifact ? 'existing-dist-without-rebuild' : 'fixture-build';
  report.assets = staticInventory(directory); save();
  const started = Date.now();
  const provision = spawnSync(process.execPath, ['node_modules/playwright/cli.js', 'install', '--with-deps', 'chromium'],
    { stdio: 'inherit', timeout: 600000 });
  report.browserProvision = { exitCode: provision.status, elapsedMs: Date.now() - started }; save();
  assert.equal(provision.status, 0, 'hosted browser provisioning');
  const server = createServer((request, response) => {
    try {
      const url = new URL(request.url, origin); if (!url.pathname.startsWith(base)) { response.writeHead(404); response.end(); return; }
      let relative = decodeURIComponent(url.pathname.slice(base.length)); if (!relative || relative.endsWith('/')) relative += 'index.html';
      assert.ok(!relative.includes('\\') && relative.split('/').every(part => part && part !== '.' && part !== '..'));
      const file = path.resolve(directory, relative); assert.ok(file.startsWith(directory + path.sep));
      if (!existsSync(file)) { response.writeHead(404); response.end(); return; }
      const stat = lstatSync(file); assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1);
      response.writeHead(200, { 'Content-Type': mime[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
      response.end(readFileSync(file));
    } catch { response.writeHead(400); response.end(); }
  });
  let browser;
  try {
    await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
    const { chromium } = await import('@playwright/test'); browser = await chromium.launch({ headless: true });
    report.browserVersion = browser.version();
    report.pageErrors ??= []; report.consoleErrors ??= []; report.externalRequests ??= []; report.requestFailures ??= []; report.responses ??= [];
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.route('**/*', route => {
      const url = route.request().url();
      if (/^https?:/.test(url) && !url.startsWith(origin + base)) { report.externalRequests.push(url); save(); return route.abort('blockedbyclient'); }
      return route.continue();
    });
    context.on('page', page => {
      page.on('pageerror', error => { report.pageErrors.push(error.message.slice(0, 4000)); save(); });
      page.on('console', message => { if (message.type() === 'error') { report.consoleErrors.push(message.text().slice(0, 4000)); save(); } });
      page.on('requestfailed', request => { report.requestFailures.push({ url: request.url(), failure: request.failure() }); save(); });
      page.on('response', response => { report.responses.push({ url: response.url(), status: response.status(), type: response.headers()['content-type'] }); });
    });
    await action({ browser, context, url: origin + base });
    assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.consoleErrors, []);
    assert.deepEqual(report.externalRequests, []); assert.deepEqual(report.requestFailures, []);
    assert.ok(report.responses.every(response => response.status < 400), 'unexpected HTTP error');
    assert.deepEqual(staticInventory(directory), report.assets, 'browser checks changed the tested static artifact');
    save();
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
}
