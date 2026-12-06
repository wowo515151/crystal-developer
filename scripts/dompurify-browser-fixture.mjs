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
const cspDirectives = new Set([
  'default-src', 'script-src', 'script-src-elem', 'script-src-attr', 'style-src', 'style-src-elem', 'style-src-attr',
  'img-src', 'font-src', 'connect-src', 'worker-src', 'object-src', 'base-uri', 'form-action', 'frame-src',
  'media-src', 'manifest-src', 'prefetch-src'
]);
const blockedKinds = new Set(['inline', 'eval', 'self', 'same-origin-url', 'external-origin', 'data', 'blob', 'javascript', 'empty', 'other']);
const requiredChecks = [
  'expectedVersion',
  'benignMarkupPreserved',
  'defaultSanitizationKeepsBenignText',
  'defaultSanitizationDropsHandlerAttribute',
  'templateMarkerRemoved',
  'benignTextSurvivesTemplateReparse',
  'nestedFormReparseIsNotNested',
  'fixtureCompleted'
];

export function markFixturePassed(report) {
  const checksPass = report.checks && requiredChecks.every(name => report.checks[name] === true) &&
    Object.values(report.checks).every(value => value === true);
  if (!checksPass || report.version !== '3.5.1' || report.csp?.observed !== true || report.csp?.violations !== 0 ||
      report.csp?.diagnostics?.length !== 0 ||
      report.pageErrors !== 0 || report.blockedExternalRequests !== 0) {
    throw new Error('fixture_acceptance_checks_failed');
  }
  report.state = 'passed';
  delete report.failureCategory;
  return report;
}

export function markFixtureFailed(report) {
  report.state = 'failed-policy-or-browser-check';
  report.failureCategory = report.csp?.violations > 0 ? 'content_security_policy_violation' :
    report.blockedExternalRequests > 0 ? 'external_request_blocked' :
      report.pageErrors > 0 ? 'browser_page_or_console_error' : 'policy_or_fixture_check';
  return report;
}

function boundedCspDiagnostic(item) {
  const directive = typeof item?.directive === 'string' && cspDirectives.has(item.directive) ? item.directive : 'other';
  const blocked = typeof item?.blocked === 'string' && blockedKinds.has(item.blocked) ? item.blocked : 'other';
  const disposition = item?.disposition === 'report' ? 'report' : 'enforce';
  return { directive, blocked, disposition };
}

async function captureCspEvidence(page, report) {
  const raw = await page.evaluate(() => Array.isArray(globalThis.__dompurifyCspViolations) ? globalThis.__dompurifyCspViolations.slice(0, 8) : []);
  report.csp.diagnostics = raw.map(boundedCspDiagnostic);
  report.csp.violations = await page.evaluate(() => Math.min(16, Number(globalThis.__dompurifyCspViolationCount) || 0));
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content').catch(() => null);
  report.csp.observed = Boolean(policy?.includes("script-src 'self'") && policy.includes("default-src 'none'") && !policy.includes('unsafe-inline'));
}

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
    pageErrorCategories: {},
    blockedExternalRequests: 0,
    requests: [],
    csp: { observed: false, violations: 0, diagnostics: [] },
    browser: { channel: 'chrome', version: null }
  };
  let browser;
  let preview;
  let page;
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
    page = await browser.newPage();
    const origin = 'http://127.0.0.1:4178';
    await page.addInitScript(() => {
      const allowedDirectives = new Set([
        'default-src', 'script-src', 'script-src-elem', 'script-src-attr', 'style-src', 'style-src-elem', 'style-src-attr',
        'img-src', 'font-src', 'connect-src', 'worker-src', 'object-src', 'base-uri', 'form-action', 'frame-src',
        'media-src', 'manifest-src', 'prefetch-src'
      ]);
      const classifyBlocked = value => {
        if (!value) return 'empty';
        if (value === 'inline' || value === 'eval') return value;
        if (value === 'self') return 'self';
        if (value.startsWith('data:')) return 'data';
        if (value.startsWith('blob:')) return 'blob';
        if (value.startsWith('javascript:')) return 'javascript';
        try { return new URL(value, location.href).origin === location.origin ? 'same-origin-url' : 'external-origin'; }
        catch { return 'other'; }
      };
      globalThis.__dompurifyCspViolations = [];
      globalThis.__dompurifyCspViolationCount = 0;
      addEventListener('securitypolicyviolation', event => {
        const rawDirective = String(event.effectiveDirective || '').toLowerCase();
        const directive = allowedDirectives.has(rawDirective) ? rawDirective : 'other';
        const diagnostic = {
          directive,
          blocked: classifyBlocked(String(event.blockedURI || '')),
          disposition: event.disposition === 'report' ? 'report' : 'enforce'
        };
        globalThis.__dompurifyCspViolationCount = Math.min(16, globalThis.__dompurifyCspViolationCount + 1);
        if (globalThis.__dompurifyCspViolations.length < 8) globalThis.__dompurifyCspViolations.push(diagnostic);
      }, true);
    });
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) {
        report.blockedExternalRequests = Math.min(16, report.blockedExternalRequests + 1);
        return route.abort('blockedbyclient');
      }
      if (report.requests.length < 16) report.requests.push({ path: url.pathname, resource: route.request().resourceType() });
      return route.continue();
    });
    const countPageError = kind => {
      report.pageErrors = Math.min(16, report.pageErrors + 1);
      report.pageErrorCategories[kind] = Math.min(16, (report.pageErrorCategories[kind] ?? 0) + 1);
    };
    page.on('pageerror', error => {
      const name = ['TypeError', 'ReferenceError', 'SyntaxError', 'RangeError', 'Error'].includes(error.name) ? error.name : 'other';
      countPageError(`page-${name}`);
    });
    page.on('console', message => {
      if (message.type() === 'error') {
        const text = message.text().toLowerCase();
        const kind = /content security policy|violat(?:ion|ed)/.test(text) ? 'csp-console' :
          /failed to load resource|net::err_/.test(text) ? 'resource-console' : 'other-console';
        countPageError(kind);
      }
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
    await captureCspEvidence(page, report);
    const browserResult = await page.waitForFunction(() => window.__dompurifyFixtureResult, null, { timeout: 10_000 });
    const result = await browserResult.jsonValue();
    assert.equal(result.kind, 'dompurify-browser-fixture');
    report.version = typeof result.version === 'string' ? result.version.slice(0, 32) : null;
    report.checks = result.checks && typeof result.checks === 'object' ? result.checks : {};
    report.checks.fixtureCompleted = result.completed === true;
    await captureCspEvidence(page, report);
    report.pageErrors = Math.min(16, report.pageErrors);
    assert.equal(result.kind, 'dompurify-browser-fixture');
    markFixturePassed(report);
  } catch {
    if (page) {
      try { await captureCspEvidence(page, report); } catch { /* keep the categorical failure report */ }
    }
    markFixtureFailed(report);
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
    writeFileSync(evidenceFile, JSON.stringify(markFixtureFailed({ schema: 1, kind: 'dompurify-browser-fixture', csp: { violations: 0 }, blockedExternalRequests: 0, pageErrors: 0 }), null, 2) + '\n');
    process.exitCode = 1;
  });
}
