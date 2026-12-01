import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata, withHostedBrowser } from './hosted-browser.mjs';
import { checkVisibleConsole, checkConsoleTouchFallback } from '../apps/web/tests/console-checks.mjs';
import { hostMethods } from '../apps/headless/src/automation-profile.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const files = ['apps/web/src/main.tsx', 'apps/web/src/ui-profile.ts', 'apps/web/src/automation-console.tsx', 'apps/web/src/automation-console.css',
  'apps/web/src/console-json.ts', 'apps/web/tests/console-checks.mjs', 'apps/web/tests/console-json.test.mjs',
  'apps/headless/src/automation.ts', 'apps/headless/src/automation-profile.mjs', 'apps/headless/src/workbench-session.ts',
  'interface-fixture/vite.config.mjs', 'scripts/check-console.mjs', '.github/workflows/console.yml'];
const report = { schema: 1, task: 'CD-048', state: 'running', startedAt: new Date().toISOString(),
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [], cleanupFailures: [], profiles: {}, commandCheckpoints: [], commandCheckpointCount: 0,
  limitations: ['Hosted real UI candidate only; production native flag remains false until separate release acceptance.',
    'The exercised discover/configure/validate/submit/poll/inspect/export path uses only normal DOM controls, never hidden API dispatch or page-JS injection.',
    'Teardown alone calls owned session.dispose; this is not part of the exercised discovery or scientific workflow.',
    'Touch/clipboard-API absence is a separately labelled injected browser capability profile, not a physical-device or real permission denial claim.',
    'No source, emission, response, artifact or portable-project bodies, arbitrary exception strings, screenshots or executable build trees are uploaded.'] };
function save() {
  mkdirSync('console-evidence', { recursive: true }); const text = JSON.stringify(report, null, 2) + '\n';
  assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024); writeFileSync('console-evidence/report.json', text);
}
let phase = 'guards';
async function safeDOMCheckpoint(page) {
  const requestText = await page.getByRole('textbox', { name: 'JSON request', exact: true }).inputValue();
  let command; try { command = JSON.parse(requestText); } catch { command = undefined; }
  const request = { method: [...hostMethods, 'createCampaign'].includes(command?.method) ? command.method : 'UNCLASSIFIED',
    ...(typeof command?.requestId === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) ? { requestId: command.requestId } : {}) };
  const text = await page.getByRole('textbox', { name: 'JSON response', exact: true }).inputValue();
  if (!text) return { request, responsePresent: false };
  let response; try { response = JSON.parse(text); } catch { return { request, responsePresent: true, validJSON: false }; }
  const value = response.value && typeof response.value === 'object' && !Array.isArray(response.value) ? response.value : {};
  return { request, responsePresent: true, validJSON: true, bytes: Buffer.byteLength(text), responseSHA256: sha(text), ok: response.ok === true,
    code: typeof response.error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(response.error.code) ? response.error.code : null,
    ...(typeof value.accepted === 'boolean' ? { accepted: value.accepted } : {}),
    ...(['queued', 'validating', 'compiling', 'running', 'succeeded', 'failed', 'cancelled', 'timed_out'].includes(value.state) ? { state: value.state } : {}),
    ...(Array.isArray(value.diagnostics) ? { diagnosticCodes: value.diagnostics.map(item => typeof item?.code === 'number' && Number.isFinite(item.code) ? item.code :
      typeof item?.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(item.code) ? item.code : 'UNCLASSIFIED') } : {}) };
}
function observe(context, origin, record) {
  context.on('page', page => {
    page.on('pageerror', error => { record.pageErrors.push(browserErrorMetadata(error, 'page')); save(); });
    page.on('console', value => { if (value.type() === 'error') { record.consoleErrors.push({ ...browserErrorMetadata(undefined, 'console'), argumentCount: value.args().length }); save(); } });
    page.on('requestfailed', request => { record.requestFailures.push({ category: 'request', code: 'REQUEST_FAILED', urlSHA256: sha(request.url()) }); save(); });
    page.on('response', response => { record.responses.push({ urlSHA256: sha(response.url()), status: response.status() }); });
  });
  return context.route('**/*', route => {
    const url = route.request().url();
    if (/^https?:/.test(url) && !url.startsWith(origin + '/crystal-developer/')) { record.externalRequests.push({ urlSHA256: sha(url) }); return route.abort('blockedbyclient'); }
    return route.continue();
  });
}
async function closePage(page, label) {
  try { await page.evaluate(async () => { await window.crystalWorkbench?.dispose(); }); }
  catch (error) { report.cleanupFailures.push({ label, phase: 'owned-session.dispose', ...browserErrorMetadata(error, 'cleanup') }); }
  try { await page.close(); }
  catch (error) { report.cleanupFailures.push({ label, phase: 'page.close', ...browserErrorMetadata(error, 'cleanup') }); }
}
async function readyUI(page) {
  const button = page.getByRole('button', { name: 'Run study', exact: true }), deadline = Date.now() + 90000;
  while (Date.now() < deadline) { if (await button.isEnabled()) return; await page.waitForTimeout(25); }
  throw Object.assign(new Error('UI readiness deadline'), { code: 'UI_READY_TIMEOUT' });
}
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer'); assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch'); assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/); save();
  phase = 'strict'; const { default: ts } = await import('typescript');
  const common = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true, allowSyntheticDefaultImports: true,
    jsx: ts.JsxEmit.ReactJSX, baseUrl: process.cwd(), paths: Object.fromEntries(['colors', 'GLViewer', 'GLShape', 'Label', 'specs', 'GLModel', 'WebGL', 'WebGL/*'].map(name => [name, ['node_modules/3dmol/build/types/' + name]])) };
  report.typeDiagnostics = [];
  for (const config of [
    { name: 'actual-console-ui', files: ['apps/web/src/main.tsx'], types: ['vite/client', 'react', 'react-dom'], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] },
    { name: 'actual-r1-worker', files: ['apps/headless/src/r1-runtime.worker.ts', 'tests/runtime/build-assets.d.ts'], types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.webworker.d.ts'] },
  ]) {
    const program = ts.createProgram(config.files, { ...common, types: config.types, lib: config.lib });
    report.typeDiagnostics.push(...ts.getPreEmitDiagnostics(program).map(item => {
      const relative = item.file ? path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/') : undefined;
      const file = relative && !relative.startsWith('/') && relative.split('/').every(part => /^[A-Za-z0-9_@.+-]+$/.test(part) && part !== '.' && part !== '..') ? relative : undefined;
      const position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
      return { program: config.name, file, code: item.code, ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
    }));
  }
  save(); assert.deepEqual(report.typeDiagnostics, []);
  for (const profile of ['r0', 'r1']) {
    process.env.CRYSTAL_INTERFACE_FIXTURE_PROFILE = profile; phase = profile + '-build-and-browser';
    const record = report.profiles[profile] = { pageErrors: [], consoleErrors: [], requestFailures: [], externalRequests: [], responses: [] };
    await withHostedBrowser({ configFile: 'interface-fixture/vite.config.mjs', dist: '.interface-dist-' + profile, port: profile === 'r0' ? 4191 : 4192,
      report: record, save, metadataOnlyErrors: true }, async ({ browser, context, url }) => {
      const page = await context.newPage();
      try {
        await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(url).origin });
        await page.goto(url + '?mode=standalone');
        if (profile === 'r0') {
          await page.getByText('R0 workbench', { exact: true }).waitFor();
          await readyUI(page);
          assert.equal(await page.getByRole('heading', { name: 'JSON command console', exact: true }).count(), 0);
          await page.goto(url + '?mode=standalone&profile=r1');
          await page.getByText('R0 workbench', { exact: true }).waitFor();
          await readyUI(page);
          assert.equal(await page.getByRole('heading', { name: 'JSON command console', exact: true }).count(), 0);
          report.checks.push({ name: 'disabled-native-flag-keeps-r0-and-hides-console-even-with-r1-url', state: 'passed' });
        } else {
          phase = 'visible-console-full-workflow';
          record.workflow = await checkVisibleConsole(page, { onPhase: async value => {
            phase = value; const checkpoint = await safeDOMCheckpoint(page);
            report.progress = { phase, request: checkpoint.request, response: checkpoint };
            if (phase.endsWith('-response')) {
              report.commandCheckpointCount++;
              report.commandCheckpoints.push({ phase, ...checkpoint });
              if (report.commandCheckpoints.length > 64) report.commandCheckpoints.shift();
            }
            save();
          } });
          report.checks.push(...record.workflow.checks.map(check => ({ name: check.name, state: 'passed' })));
          phase = 'explicit-r0-navigation';
          const link = page.getByRole('link', { name: 'Open R0 workbench', exact: true });
          assert.equal(new URL(await link.getAttribute('href')).searchParams.get('profile'), 'r0');
          const opened = context.waitForEvent('page'); await link.click(); const r0 = await opened;
          try { await r0.getByText('R0 workbench', { exact: true }).waitFor(); await readyUI(r0); assert.equal(await r0.getByRole('heading', { name: 'JSON command console', exact: true }).count(), 0); }
          finally { await closePage(r0, 'explicit-r0'); }
          report.checks.push({ name: 'enabled-native-flag-defaults-r1-with-visible-console-and-explicit-r0-isolated', state: 'passed' });
        }
      } catch (error) {
        if (profile === 'r1') { try { record.failureCheckpoint = await safeDOMCheckpoint(page); } catch (failure) { record.failureCheckpoint = browserErrorMetadata(failure); } }
        throw error;
      } finally { await closePage(page, profile); save(); }
      if (profile === 'r1') {
        phase = 'touch-clipboard-api-unavailable-injected';
        const touchContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
        try {
          await observe(touchContext, new URL(url).origin, record);
          await touchContext.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); });
          const touch = await touchContext.newPage();
          try { await touch.goto(url + '?mode=standalone'); record.touch = await checkConsoleTouchFallback(touch); report.checks.push({ name: record.touch.name, state: 'passed' }); }
          finally { await closePage(touch, 'touch'); }
        } finally { await touchContext.close(); }
      }
      assert.deepEqual(report.cleanupFailures, []); save();
    });
  }
  report.sourceHashes = Object.fromEntries(files.map(file => [file, sha(readFileSync(file))]));
  report.caseCount = report.checks.length; report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = { phase, ...browserErrorMetadata(error) }; process.exitCode = 1; }
report.finishedAt = new Date().toISOString(); save();
