import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { runSchedulerCases, runtimeQuotaCases } from '../tests/scheduler/controller-cases.ts';
import { runGuest, validateRuntimeRequest } from '../packages/runner/src/runtime-core.ts';

const sha = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 1, task: 'CD-016', sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA,
  sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  state: 'running', startedAt: new Date().toISOString(), cases: [], typeChecks: [], checks: [],
  limitations: ['Controller phase tests use deterministic fake gates; actual compiler/runtime Worker integration has separate browser evidence.',
    'Promises do not move CPU work off the main thread. Large native CPU work requires a run-owned Worker and trusted hard-stop acknowledgment.',
    'Log/artifact/service-specific limits are enforced by the bound native services; the controller independently enforces snapshot, compiler, VM and scheduler limits.',
    'The existing 25-case runtime and bridge regressions run separately in the same hosted foundation workflow.'] };
const save = () => {
  const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024);
  mkdirSync('scheduler-evidence', { recursive: true }); writeFileSync('scheduler-evidence/report.json', text);
};
async function main() {
  try {
    assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
    const { default: ts } = await import('typescript');
    const common = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
      strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true,
      allowSyntheticDefaultImports: true, types: [] };
    for (const check of [
      { name: 'controller-scheduler-client', files: ['packages/runner/src/run-controller.ts', 'packages/runner/src/scheduler.ts',
        'packages/runner/src/runtime-client.ts', 'tests/scheduler/controller-cases.ts'], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] },
      { name: 'runtime-worker-phase-transport', files: ['packages/runner/src/runtime.worker.ts', 'tests/runtime/build-assets.d.ts'],
        lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.webworker.d.ts'] },
    ]) {
      const program = ts.createProgram(check.files, { ...common, lib: check.lib });
      const diagnostics = ts.getPreEmitDiagnostics(program).map(item => ({ code: item.code, file: item.file?.fileName,
        message: ts.flattenDiagnosticMessageText(item.messageText, '\n') }));
      if (diagnostics.length) { report.typeDiagnostics = diagnostics.slice(0, 40); save(); }
      assert.deepEqual(diagnostics, [], check.name); report.typeChecks.push({ name: check.name, state: 'passed' }); save();
    }
    let timeout;
    try {
      await Promise.race([runSchedulerCases(observation => { report.cases.push(observation); save(); }),
        new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Deterministic controller corpus did not settle within 30 seconds')), 30000); })]);
    } finally { clearTimeout(timeout); }
    const { newQuickJSWASMModuleFromVariant } = await import('quickjs-emscripten-core');
    const { default: variant } = await import('@jitl/quickjs-wasmfile-release-sync');
    for (const fixture of runtimeQuotaCases) {
      const module = await newQuickJSWASMModuleFromVariant(variant);
      const original = module.newRuntime.bind(module); let actualJobs = 0, overBudgetEntries = 0;
      module.newRuntime = (...args) => {
        const runtime = original(...args), execute = runtime.executePendingJobs.bind(runtime);
        runtime.executePendingJobs = (...values) => {
          if (actualJobs >= 7) overBudgetEntries++;
          const result = execute(...values); if (result.value) actualJobs += result.value; return result;
        }; return runtime;
      };
      const result = await runGuest(module, { protocolVersion: 1, runId: 'quota:' + fixture.name, javascript: fixture.javascript,
        source: { hash: sha(fixture.javascript), revision: 1 }, inputs: {}, seed: 1,
        budget: { maxJobs: 7, jobsPerTurn: 2, timeoutMs: 2000 } }, {
        now: () => performance.now(), yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)),
      });
      const observation = { name: fixture.name, result, actualJobs, overBudgetEntries }; report.cases.push(observation); save();
      assert.equal(result.state, 'failed'); assert.equal(result.error?.code, 'RESOURCE_LIMIT'); assert.equal(result.error?.phase, fixture.phase);
      assert.equal(result.stats.jobsExecuted, 7); assert.equal(actualJobs, 7); assert.equal(overBudgetEntries, 0);
      assert.equal(result.stats.disposed, true); assert.equal(result.stats.cleanupError, undefined);
    }
    const base = { protocolVersion: 1, runId: 'quota:invalid', javascript: 'export default async function main(){}', source: { hash: 'a'.repeat(64), revision: 1 }, inputs: {}, seed: 1 };
    assert.throws(() => validateRuntimeRequest({ ...base, bridgeLimits: { maxPending: 33 } }));
    assert.throws(() => validateRuntimeRequest({ ...base, bridgeLimits: { maxMessageBytes: 1048577 } }));
    assert.throws(() => validateRuntimeRequest({ ...base, bridgeLimits: 1 }));
    assert.throws(() => validateRuntimeRequest({ ...base, budget: 1 }));
    report.checks = ['strict semantic controller/client and Worker checks', 'Stop in every lifecycle phase',
      'deterministic validation/compiler/VM/finalization deadlines and fresh recovery', 'immutable snapshots, replacement cleanup and stale callbacks',
      'native concurrency, queue/cancel/deadline bounds and honest drain', 'immediate broker stop and phase identity fence',
      'native event stream shares sequence authority and rejects stale/unsafe lifecycle emissions',
      'exact pre-entry pending-job quota in both settlement and finalization loops', 'invalid runtime/bridge profiles rejected'];
    report.state = 'succeeded';
  } catch (error) {
    report.state = 'failed'; report.failure = { message: String(error.message).slice(0, 8192), stack: String(error.stack).slice(0, 16384) };
    console.error(error); process.exitCode = 1;
  }
  report.finishedAt = new Date().toISOString(); save();
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
