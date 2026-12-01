import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { withHostedBrowser, browserErrorMetadata } from './hosted-browser.mjs';
const files = ['apps/headless/src/r1-imports.ts', 'apps/headless/src/automation.ts', 'apps/headless/src/workbench-automation.ts', 'apps/headless/src/project-session.ts', 'apps/headless/src/r1-workbench.ts', 'apps/headless/src/r1-native.ts', 'apps/headless/src/r1-bootstrap.ts', 'apps/headless/src/workbench-session.ts', 'packages/projects/src/store.ts', 'packages/projects/src/dexie.ts', 'packages/imports/src/types.ts', 'packages/imports/src/ledger.ts', 'packages/imports/src/hypothesis.ts', 'tests/contracts/r1-reference.ts', 'tests/imports-project/persistence.ts', 'imports-project-fixture/main.ts', 'imports-project-fixture/index.html', 'imports-project-fixture/vite.config.mjs', 'scripts/check-imports-project.mjs'];
const report = { schema: 1, task: 'CD-050-native-project', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [], observations: {}, cleanupFailures: [], limitations: ['Candidate native adapter only; no public schema, UI or execution eligibility activation.', 'Actual hosted headless Workbench, TypeScript compiler, QuickJS Worker, verified catalogue and Dexie path; no experimental accuracy claim.', 'Explicit storage-rejection fixture verifies warned memory backup, not real device quota exhaustion.', 'Foreign-project portable evidence remains unavailable and never grants artifact or hypothesis authority.', 'Report contains fixed checks, codes, counts and hashes only; original scientific text, emitted code, project backup and artifact bodies stay in browser memory/storage.'] };
let activeCheck = 'hosted-policy';
function save() { mkdirSync('imports-project-evidence', { recursive: true }); const body = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(body) < 512 * 1024); writeFileSync('imports-project-evidence/report.json', body); }
function pass(name) { report.checks.push({ name, state: 'passed' }); save(); }
function diagnostic(item) {
  const relative = item.file && path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/'), file = relative && !relative.startsWith('../') && /^[A-Za-z0-9_.@/-]{1,512}$/.test(relative) ? relative : undefined;
  const position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
  return { code: item.code, ...(file ? { file } : {}), ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
}
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save(); activeCheck = 'strict-host-and-worker';
  const { default: ts } = await import('typescript');
  const common = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true, allowSyntheticDefaultImports: true };
  const programs = [ts.createProgram(['imports-project-fixture/main.ts', 'tests/imports-project/persistence.ts'], { ...common, types: ['vite/client'], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] }), ts.createProgram(['apps/headless/src/r1-runtime.worker.ts', 'tests/runtime/build-assets.d.ts'], { ...common, types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.webworker.d.ts'] })];
  report.typeDiagnostics = programs.flatMap(program => ts.getPreEmitDiagnostics(program)).map(diagnostic); save(); assert.deepEqual(report.typeDiagnostics, []); pass('strict native adapter and actual Worker graphs');
  activeCheck = 'native-persistence-setup';
  const validators = await import('../packages/contracts/generated/validators.mjs'), { default: Fraction } = await import('fraction.js'), { default: Decimal } = await import('decimal.js');
  const { RationalArithmetic } = await import('../packages/core/src/rational.ts'), { EconomicsEngine } = await import('../packages/economics/src/evaluate.ts'), { runPersistenceChecks } = await import('../tests/imports-project/persistence.ts');
  const contracts = { ...validators, elements: JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum }, services = { contracts, createRational: () => new RationalArithmetic(Fraction), economics: new EconomicsEngine(Decimal, Fraction, contracts), hash: async text => createHash('sha256').update(text).digest('hex'), timestamp: () => '2026-12-01T18:00:00.000Z' };
  await runPersistenceChecks(services, validators, async (name, work) => { activeCheck = name; await work(); pass(name); });
  activeCheck = 'build-actual-workbench';
  await withHostedBrowser({ configFile: 'imports-project-fixture/vite.config.mjs', dist: '.imports-project-dist', port: 4194, report, save, metadataOnlyErrors: true }, async ({ context, url }) => {
    const page = await context.newPage(); let primary;
    try {
      await page.goto(url); await page.waitForFunction(() => Boolean(window.importsProjectProbe));
      for (const name of ['execute', 'reopen', 'unsavedMemory', 'portableInert', 'queueRaces', 'facadeCrossWriter']) {
        activeCheck = name;
        if (name === 'reopen') { await page.reload(); await page.waitForFunction(() => Boolean(window.importsProjectProbe)); }
        const result = await page.evaluate(name => window.importsProjectProbe.invoke(name), name);
        if (!result.ok) { report.nativeFailure = result.failure; save(); }
        assert.equal(result.ok, true); report.observations[name] = result.observation; pass(name);
      }
      assert.equal(report.observations.execute.originalRunHash, report.observations.reopen.originalRunHash);
      assert.equal(report.observations.execute.receiptHash, report.observations.reopen.receiptHash);
      assert.equal(report.observations.execute.records, 2); assert.equal(report.observations.execute.failedCAS, 2);
      assert.equal(report.observations.unsavedMemory.unsaved, true); assert.equal(report.observations.portableInert.authorityGranted, false);
      assert.equal(report.observations.facadeCrossWriter.externalVisibleThroughSameFacade, true); assert.equal(report.observations.facadeCrossWriter.finalRecords, 4); assert.equal(report.observations.facadeCrossWriter.refreshedRetryAdmitted, true);
      assert.equal(report.observations.queueRaces.preferencesPreserved, true); assert.equal(report.observations.queueRaces.dependencyChangesRejected, 2);
    } catch (error) { primary = error; }
    finally {
      try { await page.evaluate(() => window.importsProjectProbe?.close()); } catch (error) { report.cleanupFailures.push({ phase: 'probe.close', ...browserErrorMetadata(error, 'cleanup') }); }
      try { await page.close(); } catch (error) { report.cleanupFailures.push({ phase: 'page.close', ...browserErrorMetadata(error, 'cleanup') }); } save();
    }
    if (primary) throw primary; activeCheck = 'explicit-browser-cleanup'; assert.deepEqual(report.cleanupFailures, []); pass('explicit cleanup succeeds without unexpected browser errors');
  });
  report.sourceHashes = Object.fromEntries(files.map(file => [file, createHash('sha256').update(readFileSync(file)).digest('hex')])); report.caseCount = report.checks.length; assert.equal(report.caseCount, 12); report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = { check: activeCheck, ...browserErrorMetadata(error), ...(typeof error?.field === 'string' && /^[A-Za-z0-9_.]{1,100}$/.test(error.field) ? { field: error.field } : {}) }; process.exitCode = 1; }
save();
