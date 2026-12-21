// Hosted-only authored SDK study using the actual candidate R1 broker and QuickJS.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const sha = value => createHash('sha256').update(value).digest('hex');
const phases = Object.freeze(['BOOTSTRAP', 'FIXTURE', 'COMPILE', 'EXECUTE', 'VERIFY']);
let phase = 'BOOTSTRAP', directory, validator, hook;
try {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
  assert.equal(process.version, 'v24.22.3');
  assert.ok(!process.env.NODE_OPTIONS && !process.env.NODE_PATH);
  const { generateNativeContracts } = await import('./generate-contracts-native.mjs');
  const files = generateNativeContracts();
  const { default: ts } = await import('typescript');
  const { default: Fraction } = await import('fraction.js');
  const { default: Decimal } = await import('decimal.js');
  const { newQuickJSWASMModuleFromVariant } = await import('quickjs-emscripten-core');
  const { default: variant } = await import('@jitl/quickjs-wasmfile-release-sync');
  assert.equal(ts.version, '5.9.3');
  directory = mkdtempSync(path.join(tmpdir(), 'crystal-authored-r1-'));
  validator = path.join(directory, 'validators.mjs');
  writeFileSync(validator, files['packages/contracts/generated/validators.mjs'], { flag: 'wx' });
  const target = path.join(root, 'packages/contracts/generated/validators.mjs');
  hook = registerHooks({ resolve(specifier, context, next) {
    if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
      const candidate = path.resolve(fileURLToPath(new URL(specifier, context.parentURL)));
      if (candidate === target) return { url: pathToFileURL(validator).href, shortCircuit: true };
    }
    return next(specifier, context);
  } });
  const [{ sourceFixture }, { createR1NativeRun }, { ArtifactStore, MemoryArtifactBackend },
    { capabilityToken }, { runGuest }, { compileResearch }, validators] = await Promise.all([
    import('../tests/r1-native/fixture.mjs'), import('../apps/headless/src/r1-native.ts'),
    import('../packages/artifacts/src/store.ts'), import('../packages/runner/src/bridge.ts'),
    import('../packages/runner/src/runtime-core.ts'), import('../packages/compiler/src/research-policy.ts'),
    import(pathToFileURL(validator).href)]);
  phase = 'FIXTURE';
  // Match the native R1 fixture contract: catalogue construction requires the
  // checked element enumeration alongside generated validators.
  const elements = JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum;
  assert.ok(Array.isArray(elements) && elements.every(symbol => validators.validateElement(symbol)));
  const fixture = await sourceFixture({ validators: { ...validators, elements }, Fraction, Decimal });
  const libraries = new Map();
  const libRoot = path.dirname(ts.getDefaultLibFilePath({ target: ts.ScriptTarget.ES2022 }));
  function collect(name) {
    if (libraries.has(name)) return;
    assert.match(name, /^lib\.(?:es(?:5|6|20(?:15|16|17|18|19|20|21|22))(?:\.[a-z0-9]+)*|decorators(?:\.legacy)?)\.d\.ts$/);
    assert.ok(!name.includes('.full.') && libraries.size < 100);
    const source = readFileSync(path.join(libRoot, name), 'utf8'); libraries.set(name, source);
    const parsed = ts.createSourceFile(name, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
    assert.equal(parsed.referencedFiles.length, 0); assert.equal(parsed.typeReferenceDirectives.length, 0);
    for (const ref of parsed.libReferenceDirectives) collect('lib.' + ref.fileName + '.d.ts');
  }
  collect('lib.es2022.d.ts');
  const source = `import type { StudyContext } from "@crystal/sdk";
export default async function main(ctx: StudyContext): Promise<void> {
  const catalog = await ctx.catalog.open("tutorial-solid-state@1");
  const found = await ctx.materials.search({catalog, properties:[{id:"zt",at:{temperatureK:500},minimum:0.5}],evidencePolicy:"tutorial-records",unknown:"separate",limit:100});
  const summaries: {temperatureK:number;selected:number;unknown:number;pageCount:number}[] = [];
  for (const temperatureK of [500, 600]) {
    const selected = await ctx.properties.select({catalog,subjects:found.matches,properties:[{id:"zt",at:{temperatureK}}],evidencePolicy:"tutorial-records",unknown:"separate",limit:100});
    const page = await ctx.results.page(selected.unknown,{offset:0,limit:100});
    summaries.push({temperatureK,selected:selected.selected.count,unknown:selected.unknown.count,pageCount:page.rows.length});
  }
  await ctx.output.json({name:"coverage-comparison",value:{scope:"synthetic-only",summaries}});
}`;
  phase = 'COMPILE';
  const snapshot = { documentId: 'document:authored-r1', revision: 1, source, hash: sha(source) };
  const compiled = compileResearch(ts, { snapshot, sdkDeclarations: files['packages/sdk/generated/crystal.d.ts'], libraries });
  assert.equal(compiled.accepted, true); assert.ok(compiled.emitted?.javascript && compiled.emitted?.sourceMap);
  phase = 'EXECUTE';
  const { defaultRunBudget } = await import('../packages/runner/src/run-budget.ts');
  const store = new ArtifactStore({ projectId: 'project:authored-r1', backend: new MemoryArtifactBackend(), validators, authorizeSelection: () => true });
  const runId = 'run:authored-r1', token = capabilityToken(), signal = new AbortController().signal;
  const native = createR1NativeRun({ runId, source: snapshot, input: fixture.input, budget: defaultRunBudget, store, signal,
    services: fixture.services, emitLog: () => { throw Error('Unexpected log'); } });
  const broker = native.createBroker(token);
  try {
    const module = await newQuickJSWASMModuleFromVariant(variant);
    const result = await runGuest(module, { protocolVersion: 1, runId, javascript: compiled.emitted.javascript,
      source: { hash: snapshot.hash, revision: 1 }, inputs: fixture.input.inputs, seed: 17,
      budget: { timeoutMs: 10000, memoryBytes: 64 * 1024 * 1024, stackBytes: 256 * 1024, maxJobs: 10000 } }, {
      now: () => performance.now(), yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)), isCancelled: () => false,
      bridge: { contracts: native.contracts, capabilityToken: token, send(request, complete, signal) {
        signal.addEventListener('abort', () => broker.cancel(request.requestId), { once: true });
        void broker.dispatch(request).then(complete);
      } },
    });
    phase = 'VERIFY';
    assert.equal(result.state, 'succeeded'); assert.equal(result.stats.disposed, true);
    assert.equal(result.bridge.issued, 7); assert.ok(result.bridge.outcomes.every(item => item.state === 'fulfilled'));
    const artifacts = await native.finish(result.state);
    assert.equal(artifacts.length, 1);
    const value = store.read(await store.select(artifacts[0].id), { offset: 0, limit: 1 }).rows[0].value;
    assert.deepEqual(value, { scope: 'synthetic-only', summaries: [
      { temperatureK: 500, selected: 2, unknown: 0, pageCount: 0 },
      { temperatureK: 600, selected: 0, unknown: 2, pageCount: 2 },
    ] });
    assert.equal(native.manifestData().partial, false);
    console.log('AUTHORED_R1_PASSED ' + sha(source) + ' ' + sha(compiled.emitted.javascript) + ' ' + sha(JSON.stringify(value)));
  } finally { broker.close(); }
} catch {
  console.log('AUTHORED_R1_PHASE_' + (phases.includes(phase) ? phase : 'BOOTSTRAP') + '_FAILED'); process.exitCode = 1;
} finally {
  hook?.deregister();
  if (validator) unlinkSync(validator);
  if (directory) rmdirSync(directory);
}
