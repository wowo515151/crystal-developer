import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { withHostedBrowser, browserErrorMetadata } from './hosted-browser.mjs';
import { checkScientificImportsInterface } from '../apps/web/tests/imports-interface-checks.mjs';
const files = ['apps/web/src/scientific-imports.tsx', 'apps/web/src/scientific-imports.css', 'apps/web/src/main.tsx', 'apps/web/src/automation-console.tsx', 'apps/headless/src/automation.ts', 'apps/headless/src/workbench-automation.ts', 'apps/headless/src/workbench-session.ts', 'apps/headless/src/project-session.ts', 'apps/headless/src/r1-imports.ts', 'packages/imports/src/ledger.ts', 'packages/imports/src/hypothesis.ts', 'packages/contracts/generated/manifest.json', 'tests/contracts/r1-reference.ts', 'apps/web/tests/imports-interface-checks.mjs', 'interface-fixture/vite.config.mjs', 'scripts/check-imports-interface.mjs'];
const report = { schema: 1, task: 'CD-050-visible-native-imports', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [], cleanupFailures: [], limitations: ['Actual production UI entry at the existing native-R1-enabled loopback interface fixture, not a stub facade or public release activation.', 'All scientific operations use visible console/import/file/keyboard controls; page JavaScript is restricted to readonly DOM geometry and owned-session cleanup.', 'Reference and imported failed/partial reports are explicitly first-party synthetic fixtures, not actual experimental validation or physical material accuracy.', 'Hosted Chromium desktop and 390px keyboard layout only; no physical touch, Safari or accessibility certification claim.', 'Bounded real native 23-record page. The larger native corpus/persistence races are verified separately.', 'No raw exceptions, source/emission, scientific text, saved project body, result payload or screenshots are retained in the report.'] };
let activeCheck = 'hosted-policy';
function save() { mkdirSync('imports-interface-evidence', { recursive: true }); const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 512 * 1024); writeFileSync('imports-interface-evidence/report.json', text); }
function pass(name) { report.checks.push({ name, state: 'passed' }); save(); }
function diagnostic(item, program) {
  const relative = item.file && path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/'), file = relative && !relative.startsWith('../') && /^[A-Za-z0-9_.@/-]{1,512}$/.test(relative) ? relative : undefined, position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
  return { program, code: item.code, ...(file ? { file } : {}), ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
}
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save(); activeCheck = 'strict-production-ui-and-worker';
  const { default: ts } = await import('typescript');
  const common = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true, allowSyntheticDefaultImports: true, jsx: ts.JsxEmit.ReactJSX, baseUrl: process.cwd(), paths: Object.fromEntries(['colors', 'GLViewer', 'GLShape', 'Label', 'specs', 'GLModel', 'WebGL', 'WebGL/*'].map(name => [name, ['node_modules/3dmol/build/types/' + name]])) };
  report.typeDiagnostics = [];
  for (const entry of [{ name: 'production-ui', roots: ['apps/web/src/main.tsx', 'apps/web/src/scientific-imports.tsx'], types: ['vite/client', 'react', 'react-dom'], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] }, { name: 'actual-r1-worker', roots: ['apps/headless/src/r1-runtime.worker.ts', 'tests/runtime/build-assets.d.ts'], types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.webworker.d.ts'] }]) {
    const program = ts.createProgram(entry.roots, { ...common, types: entry.types, lib: entry.lib }); report.typeDiagnostics.push(...ts.getPreEmitDiagnostics(program).map(item => diagnostic(item, entry.name)));
  }
  save(); assert.deepEqual(report.typeDiagnostics, []); pass('strict actual production UI native panel and Worker graphs');
  activeCheck = 'build-real-native-interface'; process.env.CRYSTAL_INTERFACE_FIXTURE_PROFILE = 'r1';
  await withHostedBrowser({ configFile: 'interface-fixture/vite.config.mjs', dist: '.interface-dist-r1', port: 4195, report, save, metadataOnlyErrors: true }, async ({ context, url }) => {
    const page = await context.newPage(); let primary;
    try {
      await page.goto(url + '?profile=r1&mode=headless');
      report.interface = await checkScientificImportsInterface(page, { onPhase: phase => { assert.ok(/^[a-z-]{1,100}$/.test(phase)); activeCheck = phase; save(); }, observe: name => pass(name) });
    } catch (error) { primary = error; }
    finally {
      try { await page.evaluate(async () => { await window.crystalWorkbench?.dispose(); }); } catch (error) { report.cleanupFailures.push({ phase: 'session.dispose', ...browserErrorMetadata(error, 'cleanup') }); }
      try { await page.close(); } catch (error) { report.cleanupFailures.push({ phase: 'page.close', ...browserErrorMetadata(error, 'cleanup') }); } save();
    }
    if (primary) throw primary; activeCheck = 'explicit-owned-cleanup'; assert.deepEqual(report.cleanupFailures, []); pass('actual owned session and page cleanup without unexpected errors');
  });
  report.sourceHashes = Object.fromEntries(files.map(file => [file, createHash('sha256').update(readFileSync(file)).digest('hex')])); report.caseCount = report.checks.length; assert.equal(report.caseCount, 9); report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = { check: activeCheck, ...browserErrorMetadata(error) }; process.exitCode = 1; }
save();
