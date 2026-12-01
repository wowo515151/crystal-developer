import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { withHostedBrowser, browserErrorMetadata } from './hosted-browser.mjs';

const files = [
  'apps/headless/src/automation.ts', 'apps/headless/src/automation-state.ts',
  'apps/headless/src/automation-profile.mjs', 'apps/headless/src/automation-profile.d.mts',
  'apps/headless/src/workbench-automation.ts', 'apps/headless/src/workbench-session.ts',
  'apps/headless/src/r1-workbench.ts', 'apps/headless/src/project-session.ts',
  'apps/headless/src/project-research-package.ts', 'apps/headless/src/research-import-staging.ts',
  'apps/headless/src/import-package-archive.ts',
  'packages/projects/src/research-package.ts', 'packages/artifacts/src/store.ts',
  'packages/contracts/registry.json', 'packages/contracts/schemas/v1/ReadImportArchiveRequest.schema.json',
  'packages/contracts/schemas/v1/ReadImportArchiveResult.schema.json', 'packages/contracts/generated/manifest.json',
  'packages/contracts/generated/dtos.d.ts', 'packages/contracts/generated/validators.mjs',
  'automation-fixture/main.ts', 'automation-fixture/index.html', 'automation-fixture/vite.config.mjs',
  'tests/runtime/build-assets.d.ts', 'tests/contracts/r1-reference.ts',
  'scripts/check-automation.mjs', 'docs/automation.md', '.github/workflows/automation.yml',
];
const report = { schema: 1, task: 'CD-047-shared-in-page-automation', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA,
  sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID,
  workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [],
  limitations: [
    'R1 native candidate fixture only; default R0/global registry activation is unchanged.',
    'Same-page API and UI share the actual session/controller/compiler/Worker/project services.',
    'Source/emitted programs, maps, projects, artifact bodies, exception messages and stacks remain inside the hosted browser process/storage.',
    'Run/key retention is session-scoped and finite; durable project artifacts have separate native storage behavior.',
    'Browser provisioning checks browser binaries only; this caller does not install or verify OS-library presence.',
    'When a package import reports unsaved memory durability, cross-session native-history reopening is reported as unverified.',
    'Imported package archives are read as exact inert user data bound to the reopened native project; archive text is never uploaded.',
    'Package event capture preserves bounded live-session pages and their gap/truncation metadata; it does not claim complete historical events.',
  ],
};
const save = () => {
  const text = JSON.stringify(report, null, 2) + '\n';
  assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024);
  mkdirSync('automation-evidence', { recursive: true });
  writeFileSync('automation-evidence/report.json', text);
};
function observation(value) {
  const projected = {};
  for (const key of ['methods', 'sourceRevision', 'inputRevision', 'artifacts', 'rows', 'retained', 'latestSequence', 'retainedRuns',
    'transferBytes', 'packageEntries', 'packageBlockers', 'missingDependencies', 'retainedPayloads', 'unavailablePayloads',
    'payloadValueBytes', 'retainedEventPages', 'archiveBytes', 'archiveChunks']) {
    if (value[key] !== undefined) {
      assert.ok(Number.isSafeInteger(value[key]) && value[key] >= 0);
      projected[key] = value[key];
    }
  }
  for (const key of ['accepted', 'executed', 'errorProjection', 'r2Unavailable', 'gap', 'cancelled', 'recovered', 'importedInert',
    'packageExported', 'nativeHistoryVerified', 'packageRejected', 'activeProjectUnchanged', 'eventGap', 'historicalEventsPartial',
    'rightsUnresolved', 'runtimeBlocked', 'replayBlocked', 'noEviction', 'sharedController', 'archiveExact',
    'archiveWrongHashRejected', 'archiveTrustInert', 'archiveProjectBound', 'archiveUnavailableOnSourceProject']) {
    if (value[key] !== undefined) { assert.equal(typeof value[key], 'boolean'); projected[key] = value[key]; }
  }
  for (const key of ['sourceHash', 'inputHash', 'artifactHash', 'transferHash', 'payloadHash', 'archiveHash']) {
    if (value[key] !== undefined) { assert.match(value[key], /^[a-f0-9]{64}$/); projected[key] = value[key]; }
  }
  return projected;
}
try {
  report.phase = 'guards';
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  report.sourceHashes = Object.fromEntries(files.map(file => [file, createHash('sha256').update(readFileSync(file)).digest('hex')]));
  report.dependencyHashes = Object.fromEntries(['package.json', 'package-lock.json', 'packages/contracts/generated/manifest.json']
    .map(file => [file, createHash('sha256').update(readFileSync(file)).digest('hex')])); save();
  const { default: ts } = await import('typescript');
  assert.equal(ts.version, '5.9.3'); report.phase = 'strict';
  const common = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false,
    allowImportingTsExtensions: true, resolveJsonModule: true, allowSyntheticDefaultImports: true };
  const programs = [
    ts.createProgram(['automation-fixture/main.ts'], { ...common, types: ['vite/client'],
      lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] }),
    ts.createProgram(['apps/headless/src/r1-runtime.worker.ts', 'tests/runtime/build-assets.d.ts'], {
      ...common, types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.webworker.d.ts'] }),
  ];
  // A TS diagnostic can quote an entire source literal. Evidence retains only
  // source coordinates/code, which identify a reviewable first-party source fix.
  report.typeDiagnostics = programs.flatMap(program => ts.getPreEmitDiagnostics(program)).slice(0, 100).map(item => ({
    code: item.code, file: item.file?.fileName,
    ...(item.file && item.start !== undefined ? (() => {
      const position = item.file.getLineAndCharacterOfPosition(item.start);
      return { line: position.line + 1, column: position.character + 1 };
    })() : {}),
  }));
  save(); assert.deepEqual(report.typeDiagnostics, []);
  report.phase = 'actual-browser-automation';
  await withHostedBrowser({ configFile: 'automation-fixture/vite.config.mjs', dist: '.automation-dist', port: 4192,
    report, save, metadataOnlyErrors: true, installOSDependencies: false, browserLaunchFailureHints: true }, async ({ context, url }) => {
    for (const mode of ['headless', 'standalone', 'monaco']) {
      const page = await context.newPage();
      let failure;
      try {
        await page.goto(url + '?mode=' + mode);
        await page.waitForFunction(() => Boolean(window.automationProbe));
        const names = mode === 'headless' ? ['discovery', 'sourceCas', 'inputCas', 'exactValidation', 'duplicateReference',
          'preservedArtifactsAndErrors', 'eventCursor', 'cancelAndRecover', 'rejectedPreparationRecovery',
          'projectExportImport', 'researchPackageExport', 'researchPackageImport', 'researchPackageRejects', 'retentionCapacity']
          : ['sharedUIPath', 'selectedAdapterValidationAndApiModes'];
        for (const name of names) {
          report.currentCase = mode + ':' + name; save();
          const value = await page.evaluate(name => window.automationProbe.run(name), name);
          report.checks.push({ mode, name, state: 'passed', observation: observation(value) }); save();
        }
      } catch (error) {
        failure = error;
        const metadata = await page.evaluate(() => window.automationProbe?.failureMetadata()).catch(() => undefined);
        if (metadata && /^[A-Z0-9_]{1,100}$/.test(metadata.checkpoint) && /^[A-Z0-9_]{1,64}$/.test(metadata.code)) {
          report.nativeFailure = { checkpoint: metadata.checkpoint, code: metadata.code,
            counts: Object.fromEntries(Object.entries(metadata.counts).filter(([key, value]) =>
              /^[a-zA-Z]{1,32}$/.test(key) && Number.isSafeInteger(value) && value >= 0).slice(0, 16)) };
        }
      }
      finally {
        try { await page.evaluate(() => window.automationProbe?.close()); }
        catch (error) { report.cleanupFailure = browserErrorMetadata(error, 'cleanup'); }
        await page.close().catch(error => { report.cleanupFailure = browserErrorMetadata(error, 'cleanup'); }); save();
      }
      if (failure) throw failure;
      assert.equal(report.cleanupFailure, undefined);
    }
  });
  report.caseCount = report.checks.length; report.state = 'succeeded';
} catch (error) {
  report.state = 'failed'; report.failure = browserErrorMetadata(error); process.exitCode = 1;
}
save();
