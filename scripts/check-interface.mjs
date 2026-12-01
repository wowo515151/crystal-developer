import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata, withHostedBrowser } from './hosted-browser.mjs';
import { checkWorkbenchInterface } from '../apps/web/tests/interface-checks.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const files = ['apps/web/src/main.tsx', 'apps/web/src/styles.css', 'apps/web/src/ui-profile.ts', 'apps/web/src/r1-tutorial.ts',
  'apps/web/src/scientific-views.tsx', 'apps/web/src/scientific-view-data.ts', 'apps/web/src/scientific-table.tsx',
  'apps/web/tests/interface-checks.mjs', 'interface-fixture/vite.config.mjs', 'scripts/check-interface.mjs', '.github/workflows/interface.yml'];
const report = { schema: 1, task: 'CD-045', state: 'running', startedAt: new Date().toISOString(),
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  profiles: {}, checks: [], cleanupFailures: [], intentionalLifecycleCancellations: [],
  limitations: ['Hosted Chromium production UI candidate at the repository prefix; no automatic Pages deployment or R1 public activation.',
    'Touch dispatch uses a Playwright hasTouch context, not a physical mobile/Safari/iOS claim.',
    'Fixture-only native build identity is bound to this exact source commit and generated SDK hash; it is not a published release identity.',
    'The clipboard-unavailable negative explicitly injects a missing browser API; it is not evidence of an actual browser permission denial.',
    'No source, emitted JavaScript, project export body, executable build tree or screenshots are included in the JSON artifact.'],
  primaryAPIs: ['https://playwright.dev/docs/api/class-browser#browser-new-context', 'https://playwright.dev/docs/api/class-browsercontext#browser-context-grant-permissions'] };
function save() {
  mkdirSync('interface-evidence', { recursive: true });
  const text = JSON.stringify(report, null, 2) + '\n';
  assert.ok(Buffer.byteLength(text) <= 4 * 1024 * 1024, 'bounded interface evidence');
  writeFileSync('interface-evidence/report.json', text);
}
let stage = 'preflight';
function diagnostic(ts, item, program) {
  const position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
  const relative = item.file ? path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/') : undefined;
  const file = relative && !relative.startsWith('/') && relative.split('/').every(part => /^[A-Za-z0-9_@.+-]+$/.test(part) && part !== '.' && part !== '..') ? relative : undefined;
  return { program, code: item.code, file, ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
}
function observe(context, origin, record, rawFailures) {
  context.on('page', page => {
    page.on('pageerror', error => { record.pageErrors.push(browserErrorMetadata(error, 'page')); save(); });
    page.on('console', message => { if (message.type() === 'error') { record.consoleErrors.push({ ...browserErrorMetadata(undefined, 'console'), argumentCount: message.args().length }); save(); } });
    page.on('requestfailed', request => { rawFailures.push({ url: request.url(), failure: request.failure() }); record.requestFailures.push({ category: 'request', code: 'REQUEST_FAILED', urlSHA256: sha(request.url()) }); save(); });
    page.on('response', response => { record.responses.push({ urlSHA256: sha(response.url()), status: response.status() }); });
  });
  return context.route('**/*', route => {
    const url = route.request().url();
    if (/^https?:/.test(url) && !url.startsWith(origin + '/crystal-developer/')) { record.externalRequests.push({ urlSHA256: sha(url) }); return route.abort('blockedbyclient'); }
    return route.continue();
  });
}
function classifyCancellations(record, rawFailures, start, phase, origin) {
  const candidates = rawFailures.slice(start);
  for (const failure of candidates) {
    const url = new URL(failure.url), relative = url.pathname.slice('/crystal-developer/'.length);
    assert.equal(url.origin, origin);
    assert.ok(record.assets.some(asset => asset.path === relative) && /\.(?:js|wasm)$/.test(relative), 'cancelled request must be a known owned executable asset');
    assert.equal(failure.failure?.errorText, 'net::ERR_ABORTED', 'only observed lifecycle aborts are classified');
    report.intentionalLifecycleCancellations.push({ phase, path: relative, failure: failure.failure.errorText });
    const index = record.requestFailures.findIndex(value => value.urlSHA256 === sha(failure.url));
    assert.ok(index >= 0); record.requestFailures.splice(index, 1);
  }
}

try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/); save();
  stage = 'strict-semantics';
  const { default: ts } = await import('typescript');
  const common = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true,
    allowSyntheticDefaultImports: true, jsx: ts.JsxEmit.ReactJSX, baseUrl: process.cwd(),
    paths: Object.fromEntries(['colors', 'GLViewer', 'GLShape', 'Label', 'specs', 'GLModel', 'WebGL', 'WebGL/*'].map(name => [name, ['node_modules/3dmol/build/types/' + name]])) };
  report.typeDiagnostics = [];
  for (const program of [
    { name: 'actual-ui-and-both-native-profiles', files: ['apps/web/src/main.tsx', 'tests/runtime/build-assets.d.ts'], types: ['vite/client', 'react', 'react-dom'], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] },
    { name: 'r0-worker', files: ['apps/headless/src/r0-runtime.worker.ts', 'tests/runtime/build-assets.d.ts'], types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.webworker.d.ts'] },
    { name: 'r1-worker', files: ['apps/headless/src/r1-runtime.worker.ts', 'tests/runtime/build-assets.d.ts'], types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.webworker.d.ts'] },
  ]) {
    const checked = ts.createProgram(program.files, { ...common, types: program.types, lib: program.lib });
    report.typeDiagnostics.push(...ts.getPreEmitDiagnostics(checked).map(item => diagnostic(ts, item, program.name)));
  }
  save(); assert.deepEqual(report.typeDiagnostics, [], 'actual UI and Worker strict semantics');
  for (const profile of ['r0', 'r1']) {
    process.env.CRYSTAL_INTERFACE_FIXTURE_PROFILE = profile;
    stage = profile + '-build-and-browser';
    const record = report.profiles[profile] = { cases: {}, pageErrors: [], consoleErrors: [], requestFailures: [], externalRequests: [], responses: [] };
    const rawFailures = []; // Ephemeral local matching only, never serialized.
    await withHostedBrowser({ configFile: 'interface-fixture/vite.config.mjs', dist: '.interface-dist-' + profile, port: profile === 'r0' ? 4188 : 4189, report: record, save, metadataOnlyErrors: true }, async ({ browser, context, url }) => {
      const origin = new URL(url).origin;
      context.on('page', page => { page.on('requestfailed', request => rawFailures.push({ url: request.url(), failure: request.failure() })); });
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
      const cases = profile === 'r0' ? ['standalone', 'monaco', 'headless'] : ['standalone', 'monaco'];
      const run = async (selectedContext, mode, touch, name, expectedClipboardFallback) => {
        stage = profile + ':' + name + ':navigation';
        const page = await selectedContext.newPage(); let start = 0;
        try {
          await page.goto(url + '?mode=' + mode + (profile === 'r1' ? '&profile=r1' : ''));
          const result = await checkWorkbenchInterface(page, { profile, mode, touch, r1Enabled: profile === 'r1', onPhase: phase => {
            stage = profile + ':' + name + ':' + phase;
            report.progress = { profile, case: name, phase }; save();
            if (phase === 'intentional-stop') start = rawFailures.length;
            if (phase === 'stop-complete') classifyCancellations(record, rawFailures, start, name + ':intentional-stop', origin);
          } });
          const clipboard = result.checks.find(item => item.name === 'clipboard-or-labelled-fallback');
          assert.equal(clipboard.copyFallback, expectedClipboardFallback); assert.equal(clipboard.pasteFallback, expectedClipboardFallback);
          record.cases[name] = result; report.checks.push({ name: profile + ':' + name, state: 'passed', checks: result.checks.length }); save();
        } finally {
          const cleanupStart = rawFailures.length;
          try { await page.evaluate(async () => { await window.crystalWorkbench?.dispose(); }); }
          catch (error) { report.cleanupFailures.push({ case: name, phase: 'session.dispose', ...browserErrorMetadata(error, 'cleanup') }); }
          try { await page.close(); classifyCancellations(record, rawFailures, cleanupStart, name + ':owned-session-cleanup', origin); }
          catch (error) { report.cleanupFailures.push({ case: name, phase: 'page.close', ...browserErrorMetadata(error, 'cleanup') }); }
          save();
        }
      };
      for (const mode of cases) await run(context, mode, false, mode + '-keyboard-pointer', false);
      if (profile === 'r0') {
        const page = await context.newPage();
        try { await page.goto(url + '?profile=r1&mode=standalone'); await page.waitForFunction(() => window.crystalWorkbench?.snapshot.ready); assert.notEqual(await page.evaluate(() => window.crystalWorkbench.snapshot.profile), 'r1'); report.checks.push({ name: 'disabled-native-flag-cannot-be-enabled-by-url', state: 'passed' }); }
        finally { await page.evaluate(async () => { await window.crystalWorkbench?.dispose(); }); await page.close(); }
      } else {
        const touchContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
        try {
          await observe(touchContext, origin, record, rawFailures);
          await touchContext.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); });
          await run(touchContext, 'standalone', true, 'narrow-touch-api-unavailable-injected', true);
        } finally { await touchContext.close(); }
      }
      assert.deepEqual(report.cleanupFailures, []);
    });
  }
  report.sourceHashes = Object.fromEntries(files.map(file => [file, sha(readFileSync(file))]));
  report.caseCount = report.checks.length; report.state = 'succeeded';
} catch (error) {
  report.state = 'failed'; report.failure = { stage, ...browserErrorMetadata(error, 'check') };
  process.exitCode = 1;
}
report.finishedAt = new Date().toISOString(); save();
