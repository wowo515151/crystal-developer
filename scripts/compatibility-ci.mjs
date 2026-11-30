import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

const out = path.resolve('compatibility-evidence');
const dist = path.resolve('.compatibility-dist');
const base = '/crystal-developer/';
const report = { schema: 1, kind: 'browser-library-compatibility', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA,
  sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID,
  workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, startedAt: new Date().toISOString(),
  runner: { os: process.env.ImageOS, image: process.env.ImageVersion, environment: process.env.RUNNER_ENVIRONMENT },
  commands: [], modes: {}, modeFailures: [], consoleErrors: [], pageErrors: [], networkFailures: [], externalRequests: [], responses: [],
  scope: 'Synthetic production-bundle library integration on hosted Chromium at project subpath; not a deployed Pages release or scientific validation.'
};
const hash = value => createHash('sha256').update(value).digest('hex');
function save() { mkdirSync(out, { recursive: true }); writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n'); }
function command(label, program, args) {
  const step = { label, command: [program, ...args], startedAt: new Date().toISOString() };
  report.commands.push(step); save();
  const started = Date.now();
  const result = spawnSync(program, args, { stdio: 'inherit', timeout: 10 * 60 * 1000 });
  Object.assign(step, { elapsedMs: Date.now() - started, exitCode: result.status, signal: result.signal, error: result.error?.message });
  save(); assert.equal(result.status, 0, label + ' failed');
}
function inventory(directory, prefix = '') {
  const result = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    assert.ok(!entry.isSymbolicLink(), 'output symlink refused');
    const relative = prefix + entry.name;
    assert.ok(!relative.split('/').some(part => part.startsWith('.') || part === 'node_modules'), 'private/internal build path');
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...inventory(filename, relative + '/'));
    else {
      const stat = lstatSync(filename); assert.ok(stat.isFile() && stat.nlink === 1, 'build hardlink/non-file refused');
      const bytes = readFileSync(filename); result.push({ path: relative, bytes: bytes.length, sha256: hash(bytes) });
    }
  }
  return result;
}
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm', '.json': 'application/json', '.css': 'text/css',
  '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.map': 'application/json' };
function serve(request, response) {
  try {
    const url = new URL(request.url, 'http://localhost');
    if (!url.pathname.startsWith(base)) { response.writeHead(404); response.end('outside project base'); return; }
    let relative = decodeURIComponent(url.pathname.slice(base.length));
    if (!relative || relative.endsWith('/')) relative += 'index.html';
    assert.ok(!relative.includes('\\') && relative.split('/').every(part => part && part !== '.' && part !== '..'));
    const filename = path.resolve(dist, relative);
    assert.ok(filename.startsWith(dist + path.sep));
    if (!existsSync(filename) || !lstatSync(filename).isFile()) { response.writeHead(404); response.end('not found'); return; }
    response.writeHead(200, { 'Content-Type': mime[path.extname(filename)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    response.end(readFileSync(filename));
  } catch { response.writeHead(400); response.end('bad request'); }
}
const fixtures = [
  { id: 'empty-file', source: '', valid: true },
  { id: 'valid-async', source: 'export default async function main(): Promise<number> { const values: number[] = [20, 22]; return values.reduce((a, b) => a + b, 0); }', valid: true },
  { id: 'strict-type-error', source: 'export default async function main(): Promise<number> { const value: number = "wrong"; return value; }', code: 2322 },
  { id: 'syntax-error', source: 'export default async function main(: Promise<number> { return 42; }', syntax: true },
  { id: 'no-dom', source: 'export default function main() { return document.title; }', dom: true }
];
const diagnosticKey = value => JSON.stringify((value.diagnostics ?? []).map(item =>
  [item.code, item.start ?? null, item.length ?? null, item.category]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
const normalizedJS = value => value ? value.replaceAll('\r\n', '\n') : null;
let browser, server;
try {
  assertHostedEnvironment(); assert.equal(process.version, 'v24.22.3');
  assertNoRootExtensions(process.cwd());
  report.extensionPolicy = 'root extension files and extension-file settings refused before npm'; save();
  command('pinned-npm', 'npm', ['--version']);
  report.lockSHA256 = hash(readFileSync('package-lock.json'));
  report.manifestSHA256 = hash(readFileSync('package.json')); save();
  command('clean-acquisition', 'npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund']);
  command('chromium-provisioning', 'node', ['node_modules/playwright/cli.js', 'install', '--with-deps', 'chromium']);
  const vite = await import('vite');
  await vite.build({ configFile: path.resolve('compatibility/vite.config.mjs') });
  report.assets = inventory(dist);
  assert.ok(report.assets.length < 3000);
  report.totalBuiltBytes = report.assets.reduce((sum, item) => sum + item.bytes, 0); save();
  server = createServer(serve);
  await new Promise(resolve => server.listen(4173, '127.0.0.1', resolve));
  const { chromium } = await import('@playwright/test');
  browser = await chromium.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  report.browser = { engine: 'chromium', version: browser.version(), graphics: 'hosted headless; software WebGL permitted, no hardware performance claim' };
  for (const mode of ['monaco', 'standalone']) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.route('**/*', route => {
      const url = route.request().url();
      if (/^https?:/.test(url) && !url.startsWith('http://127.0.0.1:4173' + base) && !url.endsWith('/favicon.ico')) {
        report.externalRequests.push({ mode, url }); save(); return route.abort('blockedbyclient');
      }
      return route.continue();
    });
    const page = await context.newPage();
    page.on('console', message => {
      if (message.type() === 'error' && report.consoleErrors.length < 200) { report.consoleErrors.push({ mode, text: message.text().slice(0, 5000) }); save(); }
    });
    page.on('pageerror', error => { report.pageErrors.push({ mode, message: error.message }); save(); });
    page.on('requestfailed', request => { report.networkFailures.push({ mode, url: request.url(), failure: request.failure() }); save(); });
    page.on('response', response => {
      if (response.url().startsWith('http://127.0.0.1:4173')) report.responses.push({ mode, url: response.url(), status: response.status(), contentType: response.headers()['content-type'] });
    });
    try {
    await page.goto('http://127.0.0.1:4173' + base + '?mode=' + mode, { waitUntil: 'networkidle', timeout: 60000 });
    await page.waitForFunction(() => window.compatibilityProbe?.ready === true || Boolean(window.compatibilityProbe?.error), null, { timeout: 60000 });
    const initializationError = await page.evaluate(() => window.compatibilityProbe?.error);
    assert.ok(!initializationError, mode + ' initialization failed: ' + initializationError);
    const version = await page.evaluate(() => window.compatibilityProbe.compilerVersion);
    assert.equal(version, '5.9.3', mode + ' distributed compiler version');
    const observation = { compilerVersion: version, fixtures: {}, csp: await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content') };
    report.modes[mode] = observation;
    for (const fixture of fixtures) {
      const result = await page.evaluate(source => window.compatibilityProbe.compile(source), fixture.source);
      observation.fixtures[fixture.id] = result; save();
      const errors = result.diagnostics.filter(item => item.category === 1);
      if (fixture.valid) {
        assert.equal(errors.length, 0, mode + ' valid fixture diagnostics');
        assert.ok(result.js && result.map, mode + ' emission/map missing');
        assert.ok(!result.js.includes('\r'), mode + ' emitted non-LF newlines');
      } else {
        assert.ok(errors.length, mode + ' negative fixture passed');
        assert.ok(!result.js, mode + ' emitted despite noEmitOnError');
        if (fixture.code) assert.ok(errors.some(item => item.code === fixture.code));
        if (fixture.dom) assert.ok(errors.some(item => [2304, 2584].includes(item.code)));
      }
    }
    observation.quickjs = await page.evaluate(() => window.compatibilityProbe.quickjs());
    save();
    assert.equal(observation.quickjs.value, 42);
    assert.equal(observation.quickjs.variant, '@jitl/quickjs-wasmfile-release-sync');
    observation.crystal = await page.evaluate(() => window.compatibilityProbe.crystal());
    assert.ok(observation.crystal.webgl && observation.crystal.atoms > 0, 'actual crystal rendering unavailable');
    } catch (error) {
      report.modeFailures.push({ mode, message: error.message, stack: error.stack });
      report.modes[mode] ??= {};
      report.modes[mode].clientState = await page.evaluate(() => ({ ready: window.compatibilityProbe?.ready,
        error: window.compatibilityProbe?.error, renderDiagnostics: window.compatibilityProbe?.renderDiagnostics,
        status: document.querySelector('#status')?.textContent })).catch(error => ({ observationError: error.message }));
      save();
    } finally {
      await page.screenshot({ path: path.join(out, mode + '.png'), fullPage: true }).catch(error => {
        report.modeFailures.push({ mode, message: 'screenshot: ' + error.message });
      });
      save(); await context.close();
    }
  }
  assert.equal(report.modeFailures.length, 0, 'one or more browser modes failed; see retained per-mode diagnostics');
  for (const fixture of fixtures) {
    const left = report.modes.monaco.fixtures[fixture.id], right = report.modes.standalone.fixtures[fixture.id];
    assert.equal(diagnosticKey(left), diagnosticKey(right), fixture.id + ' diagnostic parity');
    assert.equal(normalizedJS(left.js), normalizedJS(right.js), fixture.id + ' emitted JS parity');
    if (fixture.valid) assert.deepEqual(JSON.parse(left.map), JSON.parse(right.map), 'source map parity');
  }
  assert.equal(report.pageErrors.length, 0, 'browser errors observed');
  assert.equal(report.externalRequests.length, 0, 'external or origin-root requests attempted');
  assert.equal(report.networkFailures.length, 0, 'failed network requests observed');
  assert.ok(report.responses.some(item => item.url.endsWith('.wasm') && item.status === 200 && item.contentType === 'application/wasm'), 'no correctly served WASM asset');
  assert.ok(report.responses.filter(item => item.status >= 400 && !item.url.endsWith('/favicon.ico')).length === 0, 'HTTP asset failures');
  report.state = 'succeeded'; report.finishedAt = new Date().toISOString();
  report.elapsedMs = Date.parse(report.finishedAt) - Date.parse(report.startedAt); save();
} catch (error) {
  report.state = 'failed'; report.failure = { message: error.message, stack: error.stack, at: new Date().toISOString() }; save();
  console.error(error); process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
