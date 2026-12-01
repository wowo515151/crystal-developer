import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

const out = 'runtime-browser-evidence', dist = path.resolve('.runtime-dist');
const base = '/crystal-developer/', origin = 'http://127.0.0.1:4176';
const hash = source => createHash('sha256').update(source).digest('hex');
const report = { schema: 1, task: 'CD-014', kind: 'browser-runtime', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA,
  sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID,
  workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, startedAt: new Date().toISOString(),
  fixtures: [], checks: [], pageErrors: [], consoleErrors: [], requestFailures: [], externalRequests: [], responses: [],
  limitations: ['Direct JavaScript VM fixtures intentionally bypass compiler policy to test the runtime boundary.',
    'Minimal runtime only; asynchronous host capability broker and complete scheduler have separate tasks.'] };
const save = () => { mkdirSync(out, { recursive: true }); writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n'); };
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.css': 'text/css', '.map': 'application/json', '.wasm': 'application/wasm' };
function serve(request, response) {
  try {
    const url = new URL(request.url, origin);
    if (!url.pathname.startsWith(base)) { response.writeHead(404); response.end('outside project'); return; }
    let relative = decodeURIComponent(url.pathname.slice(base.length));
    if (!relative || relative.endsWith('/')) relative += 'index.html';
    assert.ok(!relative.includes('\\') && relative.split('/').every(part => part && part !== '.' && part !== '..'));
    const filename = path.resolve(dist, relative); assert.ok(filename.startsWith(dist + path.sep));
    if (!existsSync(filename)) { response.writeHead(404); response.end('missing'); return; }
    const stat = lstatSync(filename); assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1);
    response.writeHead(200, { 'Content-Type': mime[path.extname(filename)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    response.end(readFileSync(filename));
  } catch { response.writeHead(400); response.end('bad path'); }
}
const main = body => 'export default async function main(ctx) {' + body + '}';
const cases = [
  { name: 'ordinary-async-main', javascript: main('await Promise.resolve(); const value = ctx.random(); if (!(value >= 0 && value < 1)) throw new Error("RNG range");'), state: 'succeeded' },
  { name: 'host-globals-absent', javascript: main('for (const name of ["fetch","document","window","Worker","WebSocket","localStorage","process","require"]) if (typeof globalThis[name] !== "undefined") throw new Error("Host global exposed: " + name); const realm = Function("return globalThis")(); if (typeof realm.fetch !== "undefined") throw new Error("Wrong realm");'), state: 'succeeded' },
  { name: 'static-runtime-import', javascript: 'import x from "https://invalid.example/forbidden.js"; ' + main('void x;'), state: 'failed' },
  { name: 'dynamic-runtime-import', javascript: main('await import("https://invalid.example/forbidden.js");'), state: 'failed' },
  { name: 'thrown-interrupted-text', javascript: main('throw new Error("interrupted");'), state: 'failed', errorCode: 'RUNTIME_ERROR' },
  { name: 'tight-loop', javascript: main('while (true) {}'), state: 'timed_out', budget: { timeoutMs: 1000 } },
  { name: 'recursive-stack', javascript: main('function recurse() { return recurse() + 1; } recurse();'), state: 'failed', budget: { stackBytes: 65536 } },
  { name: 'small-buffer-control', javascript: main('const buffer = new Uint8Array(64 * 1024); buffer.fill(7); if (buffer[buffer.length - 1] !== 7) throw new Error("Buffer control failed");'), state: 'succeeded', budget: { memoryBytes: 2 * 1024 * 1024 } },
  { name: 'heap-allocation', javascript: main('const buffer = new Uint8Array(16 * 1024 * 1024); throw new Error("Oversized buffer was admitted.");'), state: 'failed', budget: { memoryBytes: 2 * 1024 * 1024 } },
  { name: 'promise-job-flood', javascript: main('while (true) await Promise.resolve();'), state: 'failed', budget: { maxJobs: 128 } },
  { name: 'unresolved-main', javascript: main('await new Promise(() => {});'), state: 'timed_out', budget: { timeoutMs: 1000 } },
  { name: 'unavailable-capability', javascript: main('await ctx.output.json({name:"fixture",value:1});'), state: 'failed' },
  { name: 'caught-unavailable', javascript: main('try { await ctx.output.json({name:"fixture",value:1}); } catch (error) { if (error.code !== "UNAVAILABLE") throw error; }'), state: 'succeeded' },
];
function request(name, javascript, budget = {}) {
  return { protocolVersion: 1, runId: 'run:browser:' + name, javascript,
    source: { hash: hash(javascript), revision: report.fixtures.length }, inputs: {}, seed: 1,
    budget: { timeoutMs: 5000, memoryBytes: 16 * 1024 * 1024, stackBytes: 256 * 1024,
      maxJobs: 10000, jobsPerTurn: 16, turnMillis: 4, ...budget } };
}
let browser, server, page;
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  const { default: ts } = await import('typescript');
  const program = ts.createProgram(['runtime-fixture/main.ts', 'packages/runner/src/runtime-client.ts'], {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: false, lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'], types: ['vite/client'], allowImportingTsExtensions: true });
  report.typeDiagnostics = ts.getPreEmitDiagnostics(program).map(value => ({ code: value.code, file: value.file?.fileName,
    message: ts.flattenDiagnosticMessageText(value.messageText, '\n') }));
  save(); assert.deepEqual(report.typeDiagnostics, [], 'runtime browser implementation types');
  const { build } = await import('vite'); await build({ configFile: path.resolve('runtime-fixture/vite.config.mjs') });
  server = createServer(serve); await new Promise(resolve => server.listen(4176, '127.0.0.1', resolve));
  const { chromium } = await import('@playwright/test'); browser = await chromium.launch({ headless: true }); report.browserVersion = browser.version();
  const context = await browser.newContext();
  await context.route('**/*', route => {
    const url = route.request().url();
    if (/^https?:/.test(url) && !url.startsWith(origin + base)) { report.externalRequests.push(url); save(); return route.abort('blockedbyclient'); }
    return route.continue();
  });
  page = await context.newPage();
  page.on('pageerror', error => { report.pageErrors.push(error.message.slice(0, 4000)); save(); });
  page.on('console', message => { if (message.type() === 'error') { report.consoleErrors.push(message.text().slice(0, 4000)); save(); } });
  page.on('requestfailed', request => { report.requestFailures.push({ url: request.url(), error: request.failure() }); save(); });
  page.on('response', response => { report.responses.push({ url: response.url(), status: response.status(), type: response.headers()['content-type'] }); });
  await page.goto(origin + base, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.runtimeProbe?.ready || Boolean(window.runtimeProbe?.error), null, { timeout: 60000 });
  const error = await page.evaluate(() => window.runtimeProbe.error); assert.ok(!error, 'runtime initialization: ' + error);
  await page.evaluate(() => { window.runtimeTicks = 0; window.runtimeTickTimer = setInterval(() => window.runtimeTicks++, 20); });
  for (const fixture of cases) {
    const input = request(fixture.name, fixture.javascript, fixture.budget);
    const before = await page.evaluate(() => window.runtimeTicks);
    const result = await page.evaluate(request => window.runtimeProbe.execute(request), input);
    report.fixtures.push({ name: fixture.name, javascriptHash: hash(fixture.javascript), expectedState: fixture.state, result }); save();
    assert.equal(result.state, fixture.state, fixture.name + ': ' + JSON.stringify(result));
    assert.equal(result.runId, input.runId); assert.equal(result.stats.sourceHash, input.source.hash); assert.equal(result.stats.sourceRevision, input.source.revision);
    assert.equal(result.stats.seed, input.seed); assert.equal(result.stats.workerTerminated, true);
    assert.ok(result.stats.disposed || result.stats.hardStop, fixture.name + ': missing disposal/termination evidence');
    if (fixture.errorCode) assert.equal(result.error?.code, fixture.errorCode);
    if (fixture.name === 'heap-allocation') {
      assert.equal(result.error?.code, 'RUNTIME_ERROR');
      assert.ok(result.error?.message.toLowerCase().includes('memory'));
      assert.equal(result.error?.resourceHint, 'engine-memory');
    }
    if (fixture.name === 'tight-loop') assert.ok(await page.evaluate(() => window.runtimeTicks) > before + 2, 'guest blocked the browser main thread');
    if (fixture.state !== 'succeeded') {
      const recovery = request(fixture.name + ':fresh', main('await Promise.resolve();'));
      const fresh = await page.evaluate(request => window.runtimeProbe.execute(request), recovery);
      assert.equal(fresh.state, 'succeeded', fixture.name + ': fresh study failed');
      report.fixtures.at(-1).freshRecovery = { state: fresh.state, disposed: fresh.stats.disposed, workerTerminated: fresh.stats.workerTerminated }; save();
    }
  }
  const cancellation = request('cancel', main('while (true) {}'), { timeoutMs: 5000 });
  report.cancellation = await page.evaluate(async request => {
    let settled = false;
    const pending = window.runtimeProbe.execute(request).then(result => { settled = true; return result; });
    await new Promise(resolve => setTimeout(resolve, 150)); window.runtimeProbe.cancel('run:wrong');
    await new Promise(resolve => setTimeout(resolve, 50)); const wrongRunIgnored = !settled;
    window.runtimeProbe.cancel(request.runId);
    return { wrongRunIgnored, result: await pending };
  }, cancellation); save();
  assert.equal(report.cancellation.wrongRunIgnored, true); assert.equal(report.cancellation.result.state, 'cancelled');
  assert.equal(report.cancellation.result.stats.sourceHash, cancellation.source.hash);
  assert.equal(report.cancellation.result.stats.sourceRevision, cancellation.source.revision);
  const afterCancel = await page.evaluate(request => window.runtimeProbe.execute(request), request('after-cancel', main('')));
  assert.equal(afterCancel.state, 'succeeded'); report.afterCancel = afterCancel;
  await page.evaluate(() => clearInterval(window.runtimeTickTimer));
  assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.consoleErrors, []);
  assert.deepEqual(report.requestFailures, []); assert.deepEqual(report.externalRequests, []);
  assert.ok(report.responses.every(response => response.status < 400));
  assert.ok(report.responses.some(response => response.url.endsWith('.wasm') && response.status === 200 && response.type === 'application/wasm'));
  report.checks = ['actual dedicated Worker/WASM under repository base', 'guest loop leaves browser main thread responsive',
    'heap/stack/jobs/deadline and module/host boundaries', 'guest-thrown interrupted text remains runtime failure',
    'fresh study succeeds after every negative fixture', 'wrong-run cancellation ignored; active cancellation preserves identity and recovers',
    'unavailable capabilities reject and caught rejection can recover', 'bounded output and no external requests'];
  report.state = 'succeeded'; report.finishedAt = new Date().toISOString(); save();
} catch (error) {
  report.state = 'failed'; report.failure = { message: error.message, stack: error.stack }; save(); console.error(error); process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
