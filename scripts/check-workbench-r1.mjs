import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { withHostedBrowser } from './hosted-browser.mjs';
const files = ['apps/headless/src/workbench-session.ts', 'apps/headless/src/r1-workbench.ts', 'apps/headless/src/r1-bootstrap.ts', 'apps/headless/src/project-session.ts', 'apps/headless/src/project-manifest.ts', 'tests/runtime/build-assets.d.ts', 'workbench-r1-fixture/main.ts', 'workbench-r1-fixture/index.html', 'workbench-r1-fixture/vite.config.mjs', 'scripts/check-workbench-r1.mjs'];
const report = { schema: 1, task: 'CD-043-044-opt-in-workbench', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA,
  sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [], modes: {},
  limitations: ['Explicit native candidate R1 profile only; global public R1 registry remains unchanged.', 'Hosted Chromium loopback fixture opts in through native bootstrap origin guard; production default remains HTTPS.', 'Actual synthetic reference/controller/Worker/compiler/Dexie integration; no experimental accuracy or completed R1 renderer claim.', 'Portable/emitted/executable payloads stay in browser memory/storage; report includes hashes, counts and outcomes only.', 'Real quota exhaustion/physical devices/missing published dependency replay are not established by this fixture.'] };
function save() { mkdirSync('workbench-r1-evidence', { recursive: true }); const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) < 2 * 1024 * 1024); writeFileSync('workbench-r1-evidence/report.json', text); }
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  const { default: ts } = await import('typescript');
  const common = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false,
    allowImportingTsExtensions: true, resolveJsonModule: true, allowSyntheticDefaultImports: true };
  const programs = [ts.createProgram(['workbench-r1-fixture/main.ts'], { ...common, types: ['vite/client'], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] }),
    ts.createProgram(['apps/headless/src/r1-runtime.worker.ts', 'tests/runtime/build-assets.d.ts'], { ...common, types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.webworker.d.ts'] })];
  report.typeDiagnostics = programs.flatMap(program => ts.getPreEmitDiagnostics(program)).map(item => ({ code: item.code, file: item.file?.fileName,
    ...(item.file && item.start !== undefined ? (() => { const p = item.file.getLineAndCharacterOfPosition(item.start); return { line: p.line + 1, column: p.character + 1 }; })() : {}), message: ts.flattenDiagnosticMessageText(item.messageText, '\n') }));
  save(); assert.deepEqual(report.typeDiagnostics, [], 'strict actual workbench and Worker programs');
  await withHostedBrowser({ configFile: 'workbench-r1-fixture/vite.config.mjs', dist: '.workbench-r1-dist', port: 4186, report, save }, async ({ context, url }) => {
    for (const mode of ['headless', 'standalone', 'monaco']) {
      const page = await context.newPage(); report.modes[mode] = { pageErrors: [], cleanupFailures: [] };
      page.on('pageerror', error => { report.modes[mode].pageErrors.push(error.message.slice(0, 4000)); save(); });
      let primaryFailure;
      try {
        await page.goto(url + '?mode=' + mode); await page.waitForFunction(() => Boolean(window.workbenchR1Probe));
        for (const name of ['execute', 'reopen', 'importedInert', 'captureStopAndRecover', 'disposeActiveAndReopen']) {
          const observation = await page.evaluate(async name => window.workbenchR1Probe[name](), name);
          report.modes[mode][name] = observation; report.checks.push({ mode, name, state: 'passed' }); save();
        }
        assert.equal(report.modes[mode].execute.runHash, report.modes[mode].reopen.runHash, 'Reopen changed immutable run');
        assert.equal(report.modes[mode].execute.artifactHash, report.modes[mode].reopen.artifactHash, 'Reopen changed native-authorized artifact');
      } catch (error) { primaryFailure = error; }
      finally {
        try { await page.evaluate(async () => { if (window.workbenchR1Probe) await window.workbenchR1Probe.close(); }); }
        catch (error) { report.modes[mode].cleanupFailures.push({ phase: 'probe.close', message: String(error.message).slice(0, 4000) }); }
        try { await page.close(); }
        catch (error) { report.modes[mode].cleanupFailures.push({ phase: 'page.close', message: String(error.message).slice(0, 4000) }); }
        save();
      }
      if (primaryFailure) throw primaryFailure;
      assert.deepEqual(report.modes[mode].pageErrors, [], mode + ' emitted unexpected page errors, including cleanup');
      assert.deepEqual(report.modes[mode].cleanupFailures, [], mode + ' cleanup failed');
    }
  });
  report.sourceHashes = Object.fromEntries(files.map(file => [file, createHash('sha256').update(readFileSync(file)).digest('hex')])); report.caseCount = report.checks.length; report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = { message: String(error.message).slice(0, 8192), stack: String(error.stack).slice(0, 8192) }; process.exitCode = 1; }
save();
