import assert from 'node:assert/strict';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import { spawnSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { assertSecureFixtureOptions, fixtureContextOptions, createHostedTLSFixture } from './hosted-tls.mjs';
const base = '/crystal-developer/';
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.wasm': 'application/wasm', '.css': 'text/css', '.map': 'application/json', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };
/** Exception bodies/stacks and assertion actual/expected payloads are never evidence. */
export function browserErrorMetadata(error, category = 'check') {
  const names = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'AssertionError', 'TimeoutError', 'ProjectError', 'ArtifactError', 'BridgeFault']);
  const categories = new Set(['check', 'page', 'console', 'request', 'cleanup']);
  const data = { category: categories.has(category) ? category : 'check', name: names.has(error?.name) ? error.name : 'UnclassifiedError',
    code: typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(error.code) ? error.code : 'UNCLASSIFIED' };
  for (const key of ['actual', 'expected']) {
    const value = error?.[key];
    if (typeof value === 'number' && Number.isFinite(value)) data[key + 'Number'] = value;
    else if (Array.isArray(value)) data[key + 'Count'] = value.length;
  }
  if (['strictEqual', 'deepStrictEqual', 'equal', 'deepEqual', 'ok', 'match'].includes(error?.operator)) data.assertion = error.operator;
  return data;
}
export function browserLibraryHints(error) {
  const message = typeof error?.message === 'string' ? error.message.slice(0, 32768) : '';
  return [...new Set([...message.matchAll(/\blib[A-Za-z0-9_.+-]+\.so(?:\.\d+)*\b/g)].map(match => match[0]))].slice(0, 16);
}
export function staticInventory(directory, prefix = '') {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    assert.ok(!entry.isSymbolicLink()); const file = path.join(directory, entry.name), name = prefix + entry.name;
    if (entry.isDirectory()) return staticInventory(file, name + '/');
    const stat = lstatSync(file); assert.ok(stat.isFile() && stat.nlink === 1);
    const bytes = readFileSync(file); return [{ path: name, bytes: bytes.length, gzipBytes: gzipSync(bytes, { level: 9 }).length, sha256: createHash('sha256').update(bytes).digest('hex') }];
  });
}
/** Call only after the caller's strict type checks; never provisions browsers on the workstation. */
export async function withHostedBrowser({ configFile, dist, port, report, save, existingArtifact = false, metadataOnlyErrors = false,
  secureFixture = false, browserEngines = ['chromium'], browserProvisionTimeoutMs = 600000, installOSDependencies = true,
  browserLaunchFailureHints = false }, action) {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  assertSecureFixtureOptions({ secureFixture, metadataOnlyErrors });
  const directory = path.resolve(dist), origin = (secureFixture ? 'https' : 'http') + '://127.0.0.1:' + port;
  if (!existingArtifact) { const { build } = await import('vite'); await build({ configFile: path.resolve(configFile) }); }
  report.artifactMode = existingArtifact ? 'existing-dist-without-rebuild' : 'fixture-build';
  report.assets = staticInventory(directory); save();
  const allowedEngines = new Set(['chromium', 'firefox', 'webkit']);
  assert.ok(Array.isArray(browserEngines) && browserEngines.length > 0 && browserEngines.length <= allowedEngines.size &&
    browserEngines.includes('chromium') && browserEngines.every(engine => allowedEngines.has(engine)) &&
    new Set(browserEngines).size === browserEngines.length);
  assert.ok(Number.isInteger(browserProvisionTimeoutMs) && browserProvisionTimeoutMs > 0 && browserProvisionTimeoutMs <= 900000);
  assert.equal(typeof installOSDependencies, 'boolean'); assert.equal(typeof browserLaunchFailureHints, 'boolean');
  const started = Date.now();
  const provisionArgs = ['node_modules/playwright/cli.js', 'install', ...(installOSDependencies ? ['--with-deps'] : []), ...browserEngines];
  const provision = spawnSync(process.execPath, provisionArgs,
    { encoding: 'buffer', maxBuffer: 8 * 1024 * 1024, timeout: browserProvisionTimeoutMs, windowsHide: true });
  const outputMetadata = value => {
    const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value ?? '');
    return { byteCount: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  };
  const signalNames = new Set(['SIGABRT', 'SIGALRM', 'SIGBUS', 'SIGCHLD', 'SIGCONT', 'SIGFPE', 'SIGHUP', 'SIGILL', 'SIGINT',
    'SIGIO', 'SIGKILL', 'SIGPIPE', 'SIGQUIT', 'SIGSEGV', 'SIGSTOP', 'SIGTERM', 'SIGTRAP', 'SIGTSTP', 'SIGTTIN', 'SIGTTOU', 'SIGUSR1', 'SIGUSR2']);
  report.browserProvision = { stage: 'browser-provision', browsers: [...browserEngines], timeoutMs: browserProvisionTimeoutMs,
    provisionMode: installOSDependencies ? 'binaries-and-os-dependencies' : 'binaries-only',
    osDependenciesInstallRequested: installOSDependencies,
    osDependencyInstallCommandSucceeded: installOSDependencies && provision.status === 0,
    osDependenciesPresence: installOSDependencies ? (provision.status === 0 ? 'install-command-succeeded' : 'install-failed-or-incomplete') : 'not-checked',
    exitCode: provision.status, signal: signalNames.has(provision.signal) ? provision.signal : null,
    errorCode: typeof provision.error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(provision.error.code) ? provision.error.code : null,
    elapsedMs: Date.now() - started, stdout: outputMetadata(provision.stdout), stderr: outputMetadata(provision.stderr) };
  save();
  // Multi-engine checks retain successful Chromium evidence when a later browser download fails.
  if (browserEngines.length === 1) assert.equal(provision.status, 0, 'hosted browser provisioning');
  const handleRequest = (request, response) => {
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
  };
  let browser, context, server, tls, operationFailed = false;
  try {
    if (secureFixture) {
      tls = createHostedTLSFixture();
      report.transport = { scheme: 'https', loopbackOnly: true, certificate: tls.metadata,
        productionRuntimeFlagsChanged: false, clientCertificateOverrideScope: 'this fixture context only' };
      server = createSecureServer(tls.options, handleRequest);
    } else server = createServer(handleRequest);
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
    const { chromium } = await import('@playwright/test');
    try { browser = await chromium.launch({ headless: true }); }
    catch (error) {
      if (browserLaunchFailureHints) {
        report.browserLaunchFailure = { browser: 'chromium', code: 'BROWSER_LAUNCH_FAILED', libraryHints: browserLibraryHints(error) };
        save(); const safeError = new Error('BROWSER_LAUNCH_FAILED'); safeError.code = 'BROWSER_LAUNCH_FAILED'; throw safeError;
      }
      throw error;
    }
    report.browserVersion = browser.version();
    report.pageErrors ??= []; report.consoleErrors ??= []; report.externalRequests ??= []; report.requestFailures ??= []; report.responses ??= [];
    context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, ...fixtureContextOptions(secureFixture) });
    await context.route('**/*', route => {
      const url = route.request().url();
      if (/^https?:/.test(url) && !url.startsWith(origin + base)) { report.externalRequests.push(metadataOnlyErrors ? { category: 'external-request', urlSHA256: createHash('sha256').update(url).digest('hex') } : url); save(); return route.abort('blockedbyclient'); }
      return route.continue();
    });
    context.on('page', page => {
      page.on('pageerror', error => { report.pageErrors.push(metadataOnlyErrors ? browserErrorMetadata(error, 'page') : error.message.slice(0, 4000)); save(); });
      page.on('console', message => { if (message.type() === 'error') { report.consoleErrors.push(metadataOnlyErrors ? { ...browserErrorMetadata(undefined, 'console'), argumentCount: message.args().length } : message.text().slice(0, 4000)); save(); } });
      page.on('requestfailed', request => { report.requestFailures.push(metadataOnlyErrors ? { category: 'request', code: 'REQUEST_FAILED', urlSHA256: createHash('sha256').update(request.url()).digest('hex') } : { url: request.url(), failure: request.failure() }); save(); });
      page.on('response', response => { report.responses.push(metadataOnlyErrors ? { urlSHA256: createHash('sha256').update(response.url()).digest('hex'), status: response.status() } : { url: response.url(), status: response.status(), type: response.headers()['content-type'] }); });
    });
    await action({ browser, context, url: origin + base });
    assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.consoleErrors, []);
    assert.deepEqual(report.externalRequests, []); assert.deepEqual(report.requestFailures, []);
    assert.ok(report.responses.every(response => response.status < 400), 'unexpected HTTP error');
    assert.deepEqual(staticInventory(directory), report.assets, 'browser checks changed the tested static artifact');
    assert.equal(provision.status, 0, 'hosted browser provisioning');
    save();
  } catch (error) { operationFailed = true; throw error; }
  finally {
    if (!metadataOnlyErrors) { await browser?.close(); if (server?.listening) await new Promise(resolve => server.close(resolve)); }
    else {
      const failures = [];
      if (secureFixture) {
        try { await context?.close(); } catch (error) { failures.push({ phase: 'context.close', ...browserErrorMetadata(error, 'cleanup') }); }
      }
      try { await browser?.close(); } catch (error) { failures.push({ phase: 'browser.close', ...browserErrorMetadata(error, 'cleanup') }); }
      try { if (server?.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
      catch (error) { failures.push({ phase: 'server.close', ...browserErrorMetadata(error, 'cleanup') }); }
      if (tls) {
        try { tls.cleanup(); report.testCertificateRemoved = true; }
        catch (error) { report.testCertificateRemoved = false; failures.push({ phase: 'certificate.cleanup', ...browserErrorMetadata(error, 'cleanup') }); }
      }
      report.hostedCleanupFailures = failures; save();
      if (!operationFailed) { assert.deepEqual(failures, []); assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.consoleErrors, []); }
    }
  }
}
