import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { withHostedBrowser } from './hosted-browser.mjs';
import { installBoundaryInstrumentation } from '../tests/runtime-boundaries/browser-probe.ts';
import { boundaryCases, shortStudy, recoveryStudy, replacementOld, replacementNew, study, defaultBoundaryBudget } from '../tests/runtime-boundaries/fixtures.mjs';
import { tutorialStudy } from '../apps/web/src/tutorial.ts';

const sha = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 1, task: 'CD-022', kind: 'actual-workbench-runtime-boundaries', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  startedAt: new Date().toISOString(), cases: [], repetitions: [], renderers: [], checks: [],
  limitations: ['R0 synthetic/native foundation only; not a scientific-service acceptance claim.',
    'CDP task/script CPU durations and JS heap gauge describe the page target, not aggregate compiler/VM Worker or process memory.',
    'performance.memory availability is reported but never substituted for a missing measurement. Worker/WASM/QuickJS-handle/GPU heap byte totals are not measured.',
    'Listener counts cover registrations on live owned Workers; they do not enumerate all DOM subscriptions or prove garbage collection of retired JavaScript objects.',
    'QuickJS disposal and Worker termination are observed; independent internal handle counts are unavailable.',
    'Removed canvas DOM alone does not prove GPU reclamation; renderer checks require public context loss or an observed cleared WeakRef.'] };
const save = () => {
  const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 4 * 1024 * 1024);
  mkdirSync('runtime-boundary-evidence', { recursive: true }); writeFileSync('runtime-boundary-evidence/report.json', text);
};
async function bounded(promise, name, limit = 30000) {
  let timer; try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(name + ' exceeded host probe deadline')), limit); })]); }
  finally { clearTimeout(timer); }
}
async function cpu(cdp) {
  const result = await cdp.send('Performance.getMetrics');
  const values = Object.fromEntries(result.metrics.map(item => [item.name, item.value]));
  return { taskSeconds: values.TaskDuration ?? null, scriptSeconds: values.ScriptDuration ?? null, pageJsHeapUsedBytes: values.JSHeapUsedSize ?? null };
}
function cpuDelta(before, after) {
  return { pageTaskCpuMs: before.taskSeconds === null || after.taskSeconds === null ? null : (after.taskSeconds - before.taskSeconds) * 1000,
    pageScriptCpuMs: before.scriptSeconds === null || after.scriptSeconds === null ? null : (after.scriptSeconds - before.scriptSeconds) * 1000,
    pageJsHeapUsedBytes: after.pageJsHeapUsedBytes };
}
function verify(result, source, state) {
  assert.equal(result.state, state); assert.equal(result.snapshotState, state); assert.equal(result.busy, false);
  assert.equal(result.sourceHash, sha(source)); assert.equal(result.terminalEvents, 1); assert.equal(result.eventsNumbered, true);
  assert.equal(result.cleanup.nativeDrained, true); assert.equal(result.workersAfter.live, 0);
  assert.equal(result.workersAfter.liveWorkerListenerRegistrations, 0); assert.equal(result.workersAfter.postAfterTerminate, 0);
  if (result.runtimeStats) {
    assert.equal(result.runtimeStats.workerTerminated, true);
    if (!result.runtimeStats.hardStop) { assert.equal(result.runtimeStats.disposed, true); assert.equal(result.runtimeStats.cleanupError, undefined); }
  }
  for (const artifact of result.artifacts) {
    assert.equal(artifact.runId, result.runId); assert.equal(artifact.sourceHash, result.sourceHash);
    assert.equal(artifact.status, state === 'succeeded' ? 'complete' : 'partial'); assert.equal(artifact.storedStatus, artifact.status);
  }
}
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  assert.ok(process.argv.slice(2).every(argument => argument === '--existing-artifact'), 'Unknown boundary probe argument');
  assert.ok(existsSync('dist/release.json'), 'Build the reviewed R0 artifact before running this existing-artifact probe');
  const release = JSON.parse(readFileSync('dist/release.json', 'utf8'));
  assert.equal(release.source.commit, process.env.GITHUB_SHA); report.release = { releaseId: release.releaseId, source: release.source, releaseSHA256: sha(readFileSync('dist/release.json')) };
  report.acceptedReferences = ['runtime-20261130.json', 'async-bridge-20261130.json', 'foundations-20261130.json', 'standalone-adapter-20261130.json'].map(name => {
    const bytes = readFileSync('docs/verification/' + name), value = JSON.parse(bytes); assert.equal(value.state, 'verified');
    return { path: 'docs/verification/' + name, sha256: sha(bytes), runId: value.runId, sourceCommit: value.sourceCommit, artifactId: value.artifactId,
      coverage: name.startsWith('async') ? '23 core and23 actual-browser bridge cases: malformed/wrong-run/duplicate responses, cancellation and post-disposal completion fencing'
        : name.startsWith('runtime') ? '25 core runtime cases including host-global denial and owned VM cleanup'
          : name.startsWith('foundations') ? 'deterministic phase gates and exact job pre-entry quotas in both VM loops'
            : '78 actual plain/headless compiler cases with accepted Monaco diagnostic/emission reference' };
  });
  const { default: ts } = await import('typescript'); assert.equal(ts.version, '5.9.3');
  const program = ts.createProgram(['tests/runtime-boundaries/browser-probe.ts'], { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false,
    allowImportingTsExtensions: true, resolveJsonModule: true, allowSyntheticDefaultImports: true,
    lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'], types: ['vite/client'] });
  report.typeErrors = ts.getPreEmitDiagnostics(program).map(item => ({ code: item.code, file: item.file?.fileName, message: ts.flattenDiagnosticMessageText(item.messageText, '\n') }));
  save(); assert.deepEqual(report.typeErrors, [], 'boundary probe strict semantic check');
  await withHostedBrowser({ configFile: 'apps/web/vite.config.mjs', dist: 'dist', port: 4182, report, save, existingArtifact: true }, async ({ context, url }) => {
    await context.addInitScript(installBoundaryInstrumentation);
    const page = await context.newPage(); await page.goto(url + '?profile=r0&mode=headless');
    await page.waitForFunction(() => window.crystalWorkbench?.snapshot.ready, null, { timeout: 60000 });
    const cdp = await context.newCDPSession(page); await cdp.send('Performance.enable');
    const execute = async (source, budget, name) => {
      const before = await cpu(cdp);
      const result = await bounded(page.evaluate(options => window.runtimeBoundaryProbe.run(options), { source, budget: { ...defaultBoundaryBudget, ...budget } }), name);
      result.cpu = cpuDelta(before, await cpu(cdp)); return result;
    };
    let retainedPartial;
    for (const fixture of boundaryCases) {
      const observed = await execute(fixture.source, fixture.budget, fixture.name);
      report.cases.push({ name: fixture.name, expectedState: fixture.state, sourceBytes: Buffer.byteLength(fixture.source), ...observed }); save();
      verify(observed, fixture.source, fixture.state);
      if (fixture.code) assert.ok([observed.failure?.code, observed.runtimeError?.code].includes(fixture.code), fixture.name + ' failure code');
      if (fixture.state === 'timed_out') assert.equal(observed.diagnostics[0]?.code, fixture.code, fixture.name + ' primary diagnostic must retain the authoritative deadline');
      if (fixture.bridgeCode) assert.ok(observed.bridge?.outcomes.some(value => value.error?.code === fixture.bridgeCode), fixture.name + ' missing retained capability error');
      if (fixture.state === 'succeeded' && fixture.bridgeCode)
        assert.ok(observed.diagnostics.some(value => value.severity === 'warning' && String(value.code) === fixture.bridgeCode), fixture.name + ' recovered capability error is missing from UI diagnostics');
      if (fixture.memoryHint) assert.equal(observed.runtimeError?.resourceHint, 'engine-memory', fixture.name + ' did not exercise the configured guest heap');
      if (fixture.runtimeMessage) assert.ok(observed.runtimeError?.message.toLowerCase().includes(fixture.runtimeMessage), fixture.name + ' actual engine limit message changed');
      if (fixture.logs !== undefined) { assert.equal(observed.logs, fixture.logs); assert.equal(observed.logEvents, fixture.logs); }
      if (fixture.partial) { assert.ok(observed.artifacts.length >= 1, 'Output flood retained no committed partial'); retainedPartial = observed.artifacts[0]; }
      if (fixture.maxPending) assert.ok(observed.workersAfter.peakPending <= fixture.maxPending && observed.workersAfter.peakPending >= 1);
      if (fixture.compilerOnly) {
        assert.equal(observed.failure?.phase, 'compiling'); assert.equal(observed.runtimeStats, undefined); assert.deepEqual(observed.artifacts, []);
        assert.equal(observed.workersAfter.runtimeExecutePosts, observed.workersBefore.runtimeExecutePosts, 'Compiler bomb reached guest effects');
        assert.ok(observed.workersAfter.compilerCompilePosts > observed.workersBefore.compilerCompilePosts, 'Compiler work was never submitted before deadline');
        assert.ok(observed.workersAfter.kinds.compiler.terminated > observed.workersBefore.kinds.compiler.terminated, 'Compiler deadline did not terminate an owned Worker');
        assert.equal(observed.cleanup.compilerDisposed, true);
      }
      const recovery = await execute(recoveryStudy, undefined, fixture.name + ' recovery'); verify(recovery, recoveryStudy, 'succeeded');
      report.cases.push({ name: fixture.name + '-fresh-recovery', ...recovery }); save();
    }
    if (retainedPartial) {
      report.durablePartialAfterRecovery = await page.evaluate(id => window.runtimeBoundaryProbe.read(id), retainedPartial.id);
      assert.equal(report.durablePartialAfterRecovery.status, 'partial'); assert.equal(report.durablePartialAfterRecovery.hash, retainedPartial.hash); save();
    }
    const replaced = await bounded(page.evaluate(({ old, next }) => window.runtimeBoundaryProbe.replace(old, next), { old: replacementOld, next: replacementNew }), 'replacement after committed view');
    report.replacement = replaced; save(); verify(replaced, replacementNew, 'succeeded');
    assert.equal(replaced.lateViewsUnchanged, true); assert.notEqual(replaced.runId, replaced.oldRunId);
    assert.deepEqual(replaced.views.map(value => value.id), ['view:new']); assert.equal(replaced.retainedOldArtifact?.status, 'partial');
    assert.equal(replaced.retainedOldArtifact.runId, replaced.oldRunId); assert.equal(replaced.retainedOldArtifact.sourceHash, sha(replacementOld));
    const started = Date.now(), baseline = await page.evaluate(() => window.runtimeBoundaryProbe.metrics());
    for (let index = 0; index < 100; index++) {
      const result = await execute(shortStudy, undefined, 'short run ' + index); verify(result, shortStudy, 'succeeded');
      report.repetitions.push({ index, runId: result.runId, elapsedMs: result.elapsedMs, cpu: result.cpu,
        workersCreated: result.workersAfter.created - result.workersBefore.created, workersTerminated: result.workersAfter.terminated - result.workersBefore.terminated,
        live: result.workersAfter.live, liveWorkerListenerRegistrations: result.workersAfter.liveWorkerListenerRegistrations,
        vmDisposed: result.runtimeStats?.disposed, workerTerminated: result.runtimeStats?.workerTerminated }); save();
      if ((index + 1) % 25 === 0) {
        const cancelled = await bounded(page.evaluate(source => window.runtimeBoundaryProbe.cancel(source), study('while (true) {}')), 'repeated cancellation');
        report.cases.push({ name: 'repeat-' + index + '-cancel', ...cancelled }); save(); verify(cancelled, study('while (true) {}'), 'cancelled'); assert.ok(cancelled.stopElapsedMs < 5000);
        assert.equal(cancelled.diagnostics[0]?.code, 'CANCELLED', 'Stop primary diagnostic must retain cancellation');
        const failed = await execute(study('throw new Error("repeated boundary failure");'), undefined, 'repeated failure'); verify(failed, study('throw new Error("repeated boundary failure");'), 'failed');
        report.cases.push({ name: 'repeat-' + index + '-failure', ...failed });
        const recovery = await execute(shortStudy, undefined, 'repeat recovery'); verify(recovery, shortStudy, 'succeeded'); report.cases.push({ name: 'repeat-' + index + '-fresh-recovery', ...recovery }); save();
      }
    }
    report.repeatedCleanup = { shortRuns: report.repetitions.length, elapsedMs: Date.now() - started, baseline,
      final: await page.evaluate(() => window.runtimeBoundaryProbe.metrics()) }; assert.equal(report.repeatedCleanup.shortRuns, 100);
    const disposed = report.headlessDisposed = await page.evaluate(() => window.runtimeBoundaryProbe.dispose()); assert.equal(disposed.live, 0);
    assert.equal(await page.evaluate(() => window.runtimeBoundaryProbe.restore()), true); await page.close();
    const visual = await context.newPage(); await visual.goto(url + '?profile=r0&mode=standalone');
    await visual.waitForFunction(() => window.crystalWorkbench?.snapshot.ready, null, { timeout: 60000 });
    await bounded(visual.evaluate(source => window.runtimeBoundaryProbe.run({ source }), tutorialStudy), 'renderer fixture');
    for (let cycle = 0; cycle < 3; cycle++) {
      const before = await visual.evaluate(() => window.runtimeBoundaryProbe.metrics());
      const earlierIds = new Set(before.rendererContexts.map(value => value.id));
      await visual.getByRole('tab', { name: 'Crystal', exact: true }).click();
      await visual.waitForSelector('[data-testid="crystal-view"][data-render-status="rendered"]', { timeout: 30000 });
      const mounted = await visual.evaluate(() => window.runtimeBoundaryProbe.metrics());
      const ids = mounted.rendererContexts.filter(value => !earlierIds.has(value.id) && !value.collected && !value.lost).map(value => value.id);
      assert.ok(ids.length >= 1, 'No actual DOM/offscreen GL context created during the renderer interval');
      await visual.getByRole('tab', { name: 'Table', exact: true }).click(); await visual.waitForSelector('[data-testid="table-view"]');
      await visual.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const after = await visual.evaluate(() => window.runtimeBoundaryProbe.metrics());
      const retained = after.rendererContexts.filter(value => ids.includes(value.id));
      report.renderers.push({ cycle, contextIds: ids, after: retained, connectedCanvases: after.connectedCanvases,
        cleanupObserved: retained.every(value => value.collected || value.lost) }); save();
      assert.equal(after.connectedCanvases, before.connectedCanvases, 'Visible renderer canvas remained mounted');
      assert.ok(retained.filter(value => value.kind === 'dom').every(value => value.collected || value.connected === false), 'DOM renderer canvas remained mounted');
      assert.ok(retained.every(value => value.collected || value.lost), 'Unmounted renderer retains a live non-lost GL context; DOM removal is insufficient');
    }
    report.visualDisposed = await visual.evaluate(() => window.runtimeBoundaryProbe.dispose()); assert.equal(report.visualDisposed.live, 0);
    assert.equal(await visual.evaluate(() => window.runtimeBoundaryProbe.restore()), true); await visual.close();
  });
  report.checks = ['exact existing release identity and unchanged artifact inventory', 'bounded actual VM/Promise/stack/heap/array/string failures with fresh recovery',
    'output/log/RPC/pending quotas and durable partial retention', 'cyclic/accessor wire errors without host protocol widening',
    'actual compiler deadline terminates owned work before guest effects', 'replacement cannot overwrite later views; prior committed view remains partial',
    '100 actual short runs plus repeated cancel/failure/recovery with no live Worker/listener accumulation', 'observed public GL cleanup across repeated renderer mounts'];
  report.state = 'succeeded';
} catch (error) {
  report.state = 'failed'; report.failure = { message: String(error.message).slice(0, 8192), stack: String(error.stack).slice(0, 16384) };
  console.error(error); process.exitCode = 1;
}
report.finishedAt = new Date().toISOString(); save();
