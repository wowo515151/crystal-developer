import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assertNoRootExtensions, validateLock, validateManifest } from './bootstrap-policy.mjs';

const repo = 'wowo515151/crystal-developer';
const workflow = '.github/workflows/monaco-dompurify-derived-patch.yml';
const evidenceDir = 'dompurify-browser-fixture-evidence';
const evidenceFile = path.join(evidenceDir, 'report.json');
const fixtureRoot = path.resolve('scripts/dompurify-browser-fixture');
const patchedPath = path.resolve('node_modules/monaco-editor/esm/vs/base/browser/dompurify/dompurify.js');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function ordinaryFile(filename, limit) {
  const stat = lstatSync(filename);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size > 0 && stat.size <= limit,
    'bounded ordinary file required');
  return readFileSync(filename);
}

function guard() {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(process.env.RUNNER_OS, 'Linux');
  assert.equal(process.env.HOSTED_EXECUTION_AUTHORIZED, 'true');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(process.env.GITHUB_REPOSITORY, repo);
  const branch = process.env.GITHUB_DEFAULT_BRANCH;
  assert.ok(branch && process.env.GITHUB_REF === `refs/heads/${branch}`);
  assert.equal(process.env.GITHUB_WORKFLOW_REF, `${repo}/${workflow}@refs/heads/${branch}`);
  assert.match(process.env.GITHUB_SHA ?? '', /^[0-9a-f]{40}$/i);
  const checkout = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', timeout: 15_000 });
  assert.equal(checkout.status, 0);
  assert.equal(checkout.stdout.trim(), process.env.GITHUB_SHA);
  assert.equal(process.version, 'v24.22.3');
  assertNoRootExtensions(process.cwd());

  const manifest = validateManifest(JSON.parse(ordinaryFile('package.json', 1024 * 1024).toString('utf8')));
  assert.deepEqual(manifest.overrides, { 'monaco-editor': { dompurify: '3.5.1' } });
  validateLock(JSON.parse(ordinaryFile('package-lock.json', 8 * 1024 * 1024).toString('utf8')), manifest);
  assert.ok(!existsSync(evidenceFile), 'fixture evidence must start absent');
  const patch = JSON.parse(ordinaryFile('dompurify-derived-patch-evidence/report.json', 128 * 1024).toString('utf8'));
  assert.equal(patch.kind, 'monaco-dompurify-derived-patch');
  assert.equal(patch.state, 'patched-hosted-install-not-yet-browser-verified');
  assert.equal(patch.source?.checkoutCommit, process.env.GITHUB_SHA);
  assert.equal(patch.dompurify?.version, '3.5.1');
  const bytes = ordinaryFile(patchedPath, 4096);
  assert.equal(sha256(bytes), patch.monaco?.derivedVendor?.sha256);
  assert.ok(bytes.toString('utf8').includes("export { default } from 'dompurify';"));
}

async function main() {
  guard();
  const report = {
    schema: 1,
    kind: 'dompurify-browser-fixture',
    state: 'started',
    source: { repository: repo, checkoutCommit: process.env.GITHUB_SHA, workflowRef: process.env.GITHUB_WORKFLOW_REF,
      runner: 'github-hosted ubuntu-24.04', node: process.version },
    expectedVersion: '3.5.1',
    checks: {},
    pageErrors: 0,
    requests: [],
    csp: { observed: false, violations: 0 },
    browser: { channel: 'chrome', version: null }
  };
  let browser;
  let preview;
  try {
    // Imports happen after all runner, workflow, lock, patch and checkout guards.
    const [{ build, preview: startPreview }, { chromium }] = await Promise.all([import('vite'), import('@playwright/test')]);
    const outDir = path.resolve('.runtime/dompurify-browser-fixture-build');
    const viteConfig = {
      configFile: false,
      root: fixtureRoot,
      base: '/',
      logLevel: 'error',
      build: { outDir, emptyOutDir: true, modulePreload: { polyfill: false }, rollupOptions: { input: path.join(fixtureRoot, 'index.html') } },
      server: { host: '127.0.0.1', strictPort: true }
    };
    await build(viteConfig);
    preview = await startPreview({ ...viteConfig, preview: { host: '127.0.0.1', port: 4178, strictPort: true, open: false } });
    const address = preview.httpServer.address();
    assert.ok(address && typeof address === 'object' && address.port === 4178);
    browser = await chromium.launch({ headless: true, channel: 'chrome' });
    report.browser.version = browser.version();
    const page = await browser.newPage();
    const origin = 'http://127.0.0.1:4178';
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort('blockedbyclient');
      if (report.requests.length < 16) report.requests.push({ path: url.pathname, resource: route.request().resourceType() });
      return route.continue();
    });
    page.on('pageerror', () => { report.pageErrors = Math.min(16, report.pageErrors + 1); });
    page.on('console', message => {
      if (message.type() === 'error') report.pageErrors = Math.min(16, report.pageErrors + 1);
    });
    page.on('response', response => {
      const responseURL = new URL(response.url());
      if (responseURL.origin === origin) {
        const request = [...report.requests].reverse().find(item => item.path === responseURL.pathname);
        if (request && request.status === undefined) request.status = response.status();
      }
      if (response.url() === `${origin}/`) {
        report.csp.observed = response.status() === 200;
      }
      if (response.status() >= 400) report.pageErrors = Math.min(16, report.pageErrors + 1);
    });
    await page.goto(origin, { waitUntil: 'load', timeout: 15_000 });
    const browserResult = await page.waitForFunction(() => window.__dompurifyFixtureResult, null, { timeout: 10_000 });
    const result = await browserResult.jsonValue();
    assert.equal(result.kind, 'dompurify-browser-fixture');
    report.version = typeof result.version === 'string' ? result.version.slice(0, 32) : null;
    report.checks = result.checks && typeof result.checks === 'object' ? result.checks : {};
    report.state = result.completed === true && report.version === '3.5.1' ? 'passed' : 'failed-fixture-assertion';
    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
    report.csp.observed = Boolean(csp?.includes("script-src 'self'") && csp.includes("default-src 'none'") && !csp.includes('unsafe-inline'));
    report.csp.violations = await page.evaluate(() => window.__cspViolations ?? 0);
    report.pageErrors = Math.min(16, report.pageErrors);
    assert.equal(report.state, 'passed');
    assert.equal(report.csp.observed, true);
    assert.equal(report.csp.violations, 0);
    assert.equal(report.pageErrors, 0);
  } catch {
    report.state = report.state === 'started' ? 'failed-policy-or-browser-check' : report.state;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (preview) await new Promise(resolve => preview.httpServer.close(resolve));
    mkdirSync(evidenceDir, { recursive: true });
    writeFileSync(evidenceFile, JSON.stringify(report, null, 2) + '\n');
  }
  if (report.state !== 'passed') process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    mkdirSync(evidenceDir, { recursive: true });
    writeFileSync(evidenceFile, JSON.stringify({ schema: 1, kind: 'dompurify-browser-fixture', state: 'failed-policy-or-browser-check' }, null, 2) + '\n');
    process.exitCode = 1;
  });
}
