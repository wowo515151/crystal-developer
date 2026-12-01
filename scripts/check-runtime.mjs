import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { runGuest, validateRuntimeRequest } from '../packages/runner/src/runtime-core.ts';
import { runtimeCases } from '../tests/runtime/runtime-core.test.ts';
const sha = value => createHash('sha256').update(value).digest('hex');

export async function runRuntimeChecks(onFixture = () => {}) {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  const { default: ts } = await import('typescript');
  const common = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false,
    allowImportingTsExtensions: true, resolveJsonModule: true, allowSyntheticDefaultImports: true, types: [] };
  const typeChecks = [
    { name: 'core-client', files: ['packages/runner/src/types.ts','packages/runner/src/runtime-core.ts','packages/runner/src/runtime-client.ts','tests/runtime/runtime-core.test.ts'], lib: ['lib.es2022.d.ts','lib.esnext.disposable.d.ts','lib.dom.d.ts'] },
    { name: 'worker', files: ['packages/runner/src/runtime.worker.ts','tests/runtime/build-assets.d.ts'], lib: ['lib.es2022.d.ts','lib.esnext.disposable.d.ts','lib.webworker.d.ts'] }
  ];
  for (const check of typeChecks) {
    const program = ts.createProgram(check.files.map(file => path.resolve(file)), { ...common, lib: check.lib });
    const diagnostics = ts.getPreEmitDiagnostics(program);
    assert.deepEqual(diagnostics.map(d => ({ file: d.file?.fileName, code: d.code, message: ts.flattenDiagnosticMessageText(d.messageText,'\n') })), [], 'runtime strict semantic type check failed: ' + check.name);
  }
  const { newQuickJSWASMModuleFromVariant } = await import('quickjs-emscripten-core');
  const { default: variant } = await import('@jitl/quickjs-wasmfile-release-sync');
  const sdkMethods = JSON.parse(readFileSync('packages/contracts/registry.json','utf8')).methods.filter(method => method.surface === 'sdk').map(method => method.name);
  const request = (name, javascript, budget) => ({ protocolVersion: 1, runId: 'runtime:' + name, javascript,
    source: { hash: sha(javascript), revision: 1 }, inputs: { nested: { value: 42 } }, seed: 1, ...(budget ? { budget } : {}) });
  const observations = [];
  for (const fixture of runtimeCases) {
    let turns = 0;
    const module = await newQuickJSWASMModuleFromVariant(variant);
    const result = await runGuest(module, request(fixture.name, fixture.javascript, fixture.budget), {
      now: () => performance.now(), yieldControl: () => new Promise(resolve => setTimeout(resolve,0)), sdkMethods,
      isCancelled: () => fixture.cancelAfterTurns !== undefined && turns >= fixture.cancelAfterTurns,
      onTurn: () => { turns++; }
    });
    const observation = { name: fixture.name, expectedState: fixture.expectedState, result };
    observations.push(observation); onFixture(observation);
    assert.equal(result.state, fixture.expectedState, fixture.name);
    if (fixture.errorCode) assert.equal(result.error?.code, fixture.errorCode, fixture.name);
    if (fixture.errorContains) assert.ok(result.error?.message.toLowerCase().includes(fixture.errorContains.toLowerCase()), fixture.name + ': ' + result.error?.message);
    assert.equal(result.stats.disposed, true, fixture.name + ' did not dispose the VM');
    assert.equal(result.stats.cleanupError, undefined, fixture.name);
    if (fixture.name === 'guest-error-stack') assert.match(result.error.rawStack, /research\.js/);
    if (fixture.name === 'heap-memory-limit') {
      assert.equal(result.error?.resourceHint, 'engine-memory', 'finite oversized allocation did not produce the engine memory signature');
      assert.equal(result.stats.limits.memoryBytes, 2 * 1024 * 1024);
    }
    const fresh = await runGuest(await newQuickJSWASMModuleFromVariant(variant), request('recovery-' + fixture.name, 'export default async function main(){await Promise.resolve();}'), {
      now: () => performance.now(), yieldControl: () => new Promise(resolve => setTimeout(resolve,0)), sdkMethods
    });
    assert.equal(fresh.state, 'succeeded', 'fresh runtime failed after ' + fixture.name);
    assert.equal(fresh.stats.disposed, true);
  }
  const invalid = request('invalid-json','export default async function main(){}');
  let accessorCalls = 0;
  invalid.inputs = Object.defineProperty({},'value',{enumerable:true,get(){accessorCalls++;return 1;}});
  assert.throws(() => validateRuntimeRequest(invalid));
  assert.equal(accessorCalls,0,'wire guard executed an accessor');
  const circular = {}; circular.self = circular; invalid.inputs = circular;
  assert.throws(() => validateRuntimeRequest(invalid));
  invalid.inputs = { value: Number.NaN }; assert.throws(() => validateRuntimeRequest(invalid));
  invalid.inputs = {}; invalid.javascript=' '.repeat(262145); assert.throws(() => validateRuntimeRequest(invalid));
  return { typeChecks: typeChecks.map(check => ({ name: check.name, state: 'passed' })), observations,
    validation: { accessorCalls, circularRejected: true, nonFiniteRejected: true, sourceLimitRejected: true } };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = { schema: 1, task: 'CD-014', sourceRepository: process.env.GITHUB_REPOSITORY, sourceRef: process.env.GITHUB_REF,
    workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
    sourceCommit: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID,
    runAttempt: process.env.GITHUB_RUN_ATTEMPT, runner: { imageOS: process.env.ImageOS, imageVersion: process.env.ImageVersion }, observations: [], state: 'running' };
  mkdirSync('runtime-evidence',{recursive:true});
  const save = () => {
    const bytes = JSON.stringify(report,null,2)+'\n';
    assert.ok(Buffer.byteLength(bytes) <= 4 * 1024 * 1024, 'runtime evidence exceeded bounded report size');
    writeFileSync('runtime-evidence/core.json',bytes);
  };
  save();
  try { Object.assign(report, await runRuntimeChecks(observation => { report.observations.push(observation); save(); })); report.state='succeeded'; }
  catch(error) { report.state='failed'; report.error={message:error.message,stack:error.stack}; console.error(error); process.exitCode=1; }
  save();
}
