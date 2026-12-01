import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { compilerPolicyFixtures, loadCompilerPolicyInputs } from './check-compiler-policy.mjs';
import { compileResearch } from '../packages/compiler/src/research-policy.ts';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

const out = 'browser-compiler-evidence', dist = path.resolve('.compiler-dist');
const base = '/crystal-developer/', origin = 'http://127.0.0.1:4175';
const sha = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 1, task: 'CD-012', kind: 'browser-compiler', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA,
  sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID,
  workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, startedAt: new Date().toISOString(),
  fixtures: [], checks: [], pageErrors: [], consoleErrors: [], requestFailures: [], externalRequests: [], responses: [],
  limitations: ['Hosted Chromium compiler integration, not a deployed workbench or guest execution proof.',
    'Emitted programs remain inert; this artifact returns JSON observations and hashes only.'] };
const save = () => { mkdirSync(out, { recursive: true }); writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n'); };
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css',
  '.json': 'application/json', '.map': 'application/json', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };
function serve(request, response) {
  try {
    const url = new URL(request.url, origin);
    if (!url.pathname.startsWith(base)) { response.writeHead(404); response.end('outside project base'); return; }
    let relative = decodeURIComponent(url.pathname.slice(base.length));
    if (!relative || relative.endsWith('/')) relative += 'index.html';
    assert.ok(!relative.includes('\\') && relative.split('/').every(part => part && part !== '.' && part !== '..'));
    const filename = path.resolve(dist, relative);
    assert.ok(filename.startsWith(dist + path.sep));
    if (!existsSync(filename)) { response.writeHead(404); response.end('missing'); return; }
    const stat = lstatSync(filename); assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1);
    response.writeHead(200, { 'Content-Type': mime[path.extname(filename)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    response.end(readFileSync(filename));
  } catch { response.writeHead(400); response.end('invalid path'); }
}
function inventory(folder, prefix = '') {
  return readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    assert.ok(!entry.isSymbolicLink());
    const name = prefix + entry.name, filename = path.join(folder, entry.name);
    if (entry.isDirectory()) return inventory(filename, name + '/');
    const stat = lstatSync(filename); assert.ok(stat.isFile() && stat.nlink === 1);
    const bytes = readFileSync(filename); return [{ path: name, bytes: bytes.length, sha256: sha(bytes) }];
  });
}
function observation(result) {
  return { accepted: result.accepted, compilerVersion: result.compilerVersion,
    documentId: result.documentId, revision: result.revision, hash: result.hash,
    diagnostics: result.diagnostics,
    emitted: result.emitted ? { javascriptHash: sha(result.emitted.javascript), sourceMapHash: sha(result.emitted.sourceMap),
      javascriptBytes: Buffer.byteLength(result.emitted.javascript), sourceMapBytes: Buffer.byteLength(result.emitted.sourceMap) } : null };
}
let browser, server, page;
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  const inputs = await loadCompilerPolicyInputs();
  const { ts } = inputs;
  const program = ts.createProgram(['compiler-fixture/main.ts', 'packages/compiler/src/monaco-adapter.ts',
    'packages/compiler/src/monaco-policy-extension.ts'], { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], types: ['vite/client'], allowImportingTsExtensions: true });
  report.typeDiagnostics = ts.getPreEmitDiagnostics(program).map(value => ({ code: value.code,
    file: value.file?.fileName, start: value.start, message: ts.flattenDiagnosticMessageText(value.messageText, '\n') }));
  save(); assert.deepEqual(report.typeDiagnostics, [], 'browser compiler implementation type check');
  const { build } = await import('vite'); await build({ configFile: path.resolve('compiler-fixture/vite.config.mjs') });
  report.assets = inventory(dist); save();
  assert.ok(!report.assets.some(item => /(?:json|css|html)\.worker|standalone\.worker/.test(item.path)), 'unrelated compiler/language worker shipped');
  server = createServer(serve); await new Promise(resolve => server.listen(4175, '127.0.0.1', resolve));
  const { chromium } = await import('@playwright/test'); browser = await chromium.launch({ headless: true });
  report.browserVersion = browser.version();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.route('**/*', route => {
    const url = route.request().url();
    if (/^https?:/.test(url) && !url.startsWith(origin + base)) {
      report.externalRequests.push(url); save(); return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  page = await context.newPage();
  page.on('pageerror', error => { report.pageErrors.push(error.message.slice(0, 4000)); save(); });
  page.on('console', message => { if (message.type() === 'error') { report.consoleErrors.push(message.text().slice(0, 4000)); save(); } });
  page.on('requestfailed', request => { report.requestFailures.push({ url: request.url(), failure: request.failure() }); save(); });
  page.on('response', response => { report.responses.push({ url: response.url(), status: response.status(), type: response.headers()['content-type'] }); });
  await page.goto(origin + base, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForFunction(() => window.compilerProbe?.ready || Boolean(window.compilerProbe?.error), null, { timeout: 60000 });
  const initial = await page.evaluate(() => ({ ready: window.compilerProbe.ready, error: window.compilerProbe.error, version: window.compilerProbe.compilerVersion }));
  report.initial = initial; save(); assert.ok(initial.ready && !initial.error, 'compiler startup: ' + initial.error);
  assert.equal(initial.version, '5.9.3');
  // Unchecked editing must not alter the immutable program being compiled.
  await page.evaluate(() => window.compilerProbe.setEditorSource('/// <reference lib="dom" />\nconst = ;\nconst leaked = document;'));
  for (const [index, fixture] of compilerPolicyFixtures.entries()) {
    const result = await page.evaluate(({ source, revision }) => window.compilerProbe.compile(source, revision), { source: fixture.source, revision: index });
    report.fixtures.push({ name: fixture.name, expectedAccepted: fixture.accepted, ...observation(result) }); save();
    assert.equal(result.accepted, fixture.accepted, fixture.name + ': ' + JSON.stringify(result.diagnostics));
    assert.equal(result.hash, sha(fixture.source)); assert.equal(result.revision, index);
    assert.equal(result.documentId, 'document:browser-compiler'); assert.equal(result.compilerVersion, '5.9.3');
    for (const diagnostic of result.diagnostics) { assert.equal(diagnostic.hash, result.hash); assert.equal(diagnostic.revision, index); }
    if (fixture.accepted) {
      assert.ok(result.emitted && !result.emitted.javascript.includes('\r'));
      const sourceMap = JSON.parse(result.emitted.sourceMap); assert.deepEqual(sourceMap.sourcesContent, [fixture.source]);
      const expected = compileResearch(ts, { ...inputs, snapshot: { documentId: result.documentId, revision: index, hash: sha(fixture.source), source: fixture.source } });
      assert.ok(expected.accepted);
      assert.equal(result.emitted.javascript, expected.emitted.javascript, fixture.name + ': core emission parity');
      assert.deepEqual(sourceMap, JSON.parse(expected.emitted.sourceMap), fixture.name + ': core map parity');
    } else {
      assert.equal(result.emitted, undefined, fixture.name + ': failing study emitted code');
      assert.ok(result.diagnostics.length);
      if (fixture.code) assert.ok(result.diagnostics.some(value => value.code === fixture.code));
      if (fixture.category) assert.ok(result.diagnostics.some(value => value.category === fixture.category));
    }
  }
  const mixed = compilerPolicyFixtures[0].source.replace('\n', '\r\n');
  const mixedResult = await page.evaluate(source => window.compilerProbe.compile(source, 100), mixed);
  assert.ok(mixedResult.accepted); assert.deepEqual(JSON.parse(mixedResult.emitted.sourceMap).sourcesContent, [mixed]);
  report.mixedNewlines = observation(mixedResult);
  const queued = await page.evaluate(async ({ first, second }) => Promise.all([
    window.compilerProbe.compile(first, 101), window.compilerProbe.compile(second, 102)
  ]), { first: compilerPolicyFixtures[0].source, second: compilerPolicyFixtures.find(value => value.name === 'type-error').source });
  assert.equal(queued[0].accepted, true); assert.equal(queued[0].revision, 101);
  assert.equal(queued[1].accepted, false); assert.equal(queued[1].revision, 102);
  report.queue = queued.map(observation);
  const badHash = await page.evaluate(async source => {
    const snapshot = await window.compilerProbe.snapshot(source, 103); snapshot.hash = '0'.repeat(64);
    try { await window.compilerProbe.compileSnapshot(snapshot); return { rejected: false }; }
    catch (error) { return { rejected: true, code: error.code, message: String(error) }; }
  }, compilerPolicyFixtures[0].source);
  assert.equal(badHash.rejected, true); assert.equal(badHash.code, 'SOURCE_HASH_MISMATCH'); report.hashMismatch = badHash;
  const disposed = await page.evaluate(async source => {
    const snapshot = await window.compilerProbe.snapshot(source, 104);
    // Enter the real service queue before disposal, rather than failing in the
    // page wrapper while asynchronous snapshot hashing is still in progress.
    const pending = window.compilerProbe.compileSnapshot(snapshot); window.compilerProbe.dispose();
    try { await pending; return { rejected: false }; } catch (error) { return { rejected: true, code: error.code, message: String(error) }; }
  }, compilerPolicyFixtures[0].source);
  assert.equal(disposed.rejected, true); assert.equal(disposed.code, 'COMPILER_DISPOSED'); report.disposal = disposed;
  assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.consoleErrors, []);
  assert.deepEqual(report.externalRequests, []); assert.deepEqual(report.requestFailures, []);
  assert.ok(report.responses.every(response => response.status < 400));
  assert.ok(report.responses.some(response => /ts\.worker/.test(response.url) && response.status === 200));
  assert.ok(!report.responses.some(response => /standalone\.worker/.test(response.url)));
  report.checks = ['strict semantic browser implementation check', 'actual public Monaco worker and injected parser version 5.9.3',
    'all39 core fixtures and accepted emission/map parity', 'unchecked editor isolated from immutable source snapshot',
    'CRLF/mixed newline source map bytes preserved', 'queued revision identities, wrong hash and disposal rejection',
    'project-base-only requests and no unrelated language/standalone workers'];
  report.state = 'succeeded'; report.finishedAt = new Date().toISOString(); save();
} catch (error) {
  report.state = 'failed'; report.failure = { message: error.message, stack: error.stack };
  if (page) report.client = await page.evaluate(() => ({ ready: window.compilerProbe?.ready, error: window.compilerProbe?.error })).catch(() => null);
  save(); console.error(error); process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
