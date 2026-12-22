import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const phases = ['GUARDS', 'IDENTITY', 'FIXTURE', 'CONTROLLER', 'COMPILE', 'RUN', 'VERIFY', 'PASS'];
let phase = 'GUARDS';
const mark = name => {
  assert.ok(phases.includes(name)); phase = name;
  appendFileSync(process.env.GITHUB_OUTPUT, 'phase=' + name + '\n');
};
try {
  mark('GUARDS'); assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/); assert.equal(process.version, 'v24.22.3');
  assert.ok(!process.env.NODE_OPTIONS && !process.env.NODE_PATH);
  mark('IDENTITY');
  const sdk = readFileSync('packages/sdk/generated/crystal.d.ts');
  const manifestBytes = readFileSync('packages/contracts/generated/manifest.json'), manifest = JSON.parse(manifestBytes);
  assert.equal(sha(sdk), manifest.outputHashes['packages/sdk/generated/crystal.d.ts']);
  const sourceText = readFileSync('apps/web/src/r1-thermoelectric-leg-study.ts', 'utf8');
  const [{ default: Fraction }, { default: Decimal }, { newQuickJSWASMModuleFromVariant }, { default: variant },
    { loadCompilerPolicyInputs }, { compileResearch }, { RunController, defaultRunBudget }, { runGuest },
    { createR1NativeRun }, { ArtifactStore, MemoryArtifactBackend }, { capabilityToken },
    { createThermoelectricLegFixture }, validators] = await Promise.all([
    import('fraction.js'), import('decimal.js'), import('quickjs-emscripten-core'), import('@jitl/quickjs-wasmfile-release-sync'),
    import('./check-compiler-policy.mjs'), import('../packages/compiler/src/research-policy.ts'),
    import('../packages/runner/src/run-controller.ts'), import('../packages/runner/src/runtime-core.ts'),
    import('../apps/headless/src/r1-native.ts'), import('../packages/artifacts/src/store.ts'),
    import('../packages/runner/src/bridge.ts'), import('../tests/r1-native/thermoelectric-leg-contract.mjs'),
    import('../packages/contracts/generated/validators.mjs')]);
  mark('FIXTURE');
  const compiler = await loadCompilerPolicyInputs();
  assert.equal(compiler.ts.version, '5.9.3'); assert.equal(sha(compiler.sdkDeclarations), sha(sdk));
  const contracts = { ...validators, elements: JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum };
  const fixture = await createThermoelectricLegFixture({ validators: contracts, Fraction, Decimal });
  let native, store;
  const controller = new RunController({
    validate(context) {
      store = new ArtifactStore({ projectId: 'project:leg-sdk', backend: new MemoryArtifactBackend(), validators: contracts, authorizeSelection: () => true });
      native = createR1NativeRun({ runId: context.run.runId, source: context.run.source, input: context.run.input,
        budget: context.run.budget, store, signal: context.signal, services: fixture.services,
        emitLog: () => { throw Error('Unexpected log'); } });
    },
    createCompiler() {
      let disposed = false, text = sourceText;
      return { mode: 'standalone', compilerVersion: compiler.ts.version, get disposed() { return disposed; },
        getCompilerVersion: () => compiler.ts.version, setEditorSource: source => { text = source; }, getSource: () => text,
        compile: async snapshot => { mark('COMPILE'); return compileResearch(compiler.ts, { ...compiler, snapshot }); },
        dispose: () => { disposed = true; } };
    },
    createRuntime(context) {
      let cancelled = false;
      return { async execute(request, options) {
        mark('RUN');
        const token = capabilityToken(), broker = native.createBroker(token);
        try {
          return await runGuest(await newQuickJSWASMModuleFromVariant(variant), request, {
            now: () => performance.now(), yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)),
            isCancelled: () => cancelled || context.signal.aborted, onPhase: options?.onPhase,
            bridge: { contracts: native.contracts, capabilityToken: token, send(req, complete, signal) {
              signal.addEventListener('abort', () => broker.cancel(req.requestId), { once: true });
              void broker.dispatch(req).then(complete);
            } },
          });
        } finally { broker.close(); }
      }, cancel() { cancelled = true; } };
    },
    finalize: async context => ({ artifacts: await native.finish(context.terminalState) }),
  });
  mark('CONTROLLER');
  const source = { documentId: 'document:leg-sdk', revision: 1, source: sourceText, hash: sha(sourceText) };
  try {
    const result = await controller.submit({ runId: 'run:leg-sdk', mode: 'headless', source,
      input: fixture.input, budget: { ...defaultRunBudget, wallTimeMs: 60000 }, seed: 17 }).completion;
    mark('VERIFY');
    assert.equal(result.state, 'succeeded'); assert.equal(result.compilation.accepted, true);
    assert.equal(result.runtime.stats.disposed, true); assert.equal(result.cleanup.compilerDisposed, true);
    assert.equal(result.cleanup.nativeDrained, true);
    const outcomes = result.runtime.bridge.outcomes;
    assert.deepEqual(outcomes.filter(x => x.state !== 'fulfilled').map(x => [x.method, x.error?.code]),
      [['synthesis.planThermoelectricLeg', 'VALIDATION_FAILED']]);
    assert.equal(outcomes.filter(x => x.method === 'synthesis.planThermoelectricLeg' && x.state === 'fulfilled').length, 2);
    assert.equal(outcomes.filter(x => x.method === 'synthesis.plan' && x.state === 'fulfilled').length, 1);
    const summary = result.artifacts.find(a => a.name === 'leg-consumer-summary'); assert.ok(summary);
    const value = store.read(await store.select(summary.id), { offset: 0, limit: 1 }).rows[0].value;
    assert.deepEqual(value, { scope: 'fictional-native-leg', summaries: [
      { kind: 'leg', routes: 2, evaluations: 2, views: 2 }, { kind: 'scaled', routes: 2, evaluations: 2, views: 2 },
      { kind: 'legacy', routes: 2, evaluations: 2, views: 2 }], invalidCode: 'VALIDATION_FAILED' });
    const views = native.views(); assert.equal(views.length, 12);
    assert.equal(views.filter(view => view.kind === 'routes').length, 6);
    for (const view of views.filter(view => view.kind === 'costs')) {
      const descriptor = store.read(await store.select(view.artifactId), { offset: 0, limit: 1 }).rows[0].value;
      const cost = descriptor.productCostContext;
      assert.equal(cost.scientificAdmission, false);
      if (view.id.startsWith('leg-study:leg:')) {
        assert.equal(cost.profile, 'processed-thermoelectric-leg'); assert.equal(cost.status, 'known');
        assert.equal(cost.basis.unit, 'CAD/piece'); assert.equal(cost.basis.basisEvidence.count.value, '4');
      } else if (view.id.startsWith('leg-study:scaled:')) {
        assert.equal(cost.status, 'unknown'); assert.ok(cost.reasons.includes('Explicit accepted-piece quantity is missing'));
      } else {
        assert.ok(view.id.startsWith('leg-study:legacy:')); assert.equal(cost.profile, 'densified-ceramic-mass');
        assert.equal(cost.basis.unit, 'CAD/kg');
      }
    }
    const identities = [source.hash, sha(result.compilation.emitted.javascript), sha(sdk), sha(manifestBytes), sha(JSON.stringify(value))];
    assert.ok(identities.every(x => /^[a-f0-9]{64}$/.test(x)));
    appendFileSync(process.env.GITHUB_OUTPUT, 'sourceIdentity=' + identities.slice(0, 3).join('-') + '\n');
    appendFileSync(process.env.GITHUB_OUTPUT, 'resultIdentity=' + identities.slice(3).join('-') + '\n');
    mark('PASS');
  } finally { await controller.dispose(); }
} catch {
  appendFileSync(process.env.GITHUB_OUTPUT, 'phase=' + phase + '_FAILED\n');
  throw new Error('CD066_SDK_RUNTIME_FIXED_CHECK_FAILED');
}
