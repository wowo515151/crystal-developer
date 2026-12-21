// Hosted-only authored study. Guest code is executed only by the existing QuickJS
// runtime; the Node loader below adapts one production JSON import, never guest text.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

const sha = value => createHash('sha256').update(value).digest('hex');
const json = name => JSON.parse(readFileSync(name, 'utf8'));
let phase = 'BOOTSTRAP';
try {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(process.env.RUNNER_OS, 'Linux');
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
  assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
  assert.equal(process.version, 'v24.22.3');
  assert.ok(!process.env.NODE_OPTIONS && !process.env.NODE_PATH);
  const { default: ts } = await import('typescript');
  const { compile } = await import('json-schema-to-typescript');
  const { default: Ajv } = await import('ajv');
  const { default: standalone } = await import('ajv/dist/standalone/index.js');
  const { sdkDeclaration } = await import('./generate-contracts.mjs');
  const { declarations } = await import('./sdk-study-declarations.mjs');
  const { compileResearch } = await import('../packages/compiler/src/research-policy.ts');
  assert.equal(ts.version, '5.9.3');
  phase = 'SCHEMAS';
  const directory = 'packages/contracts/schemas/v1';
  const names = readdirSync(directory).sort();
  assert.equal(names.length, 249);
  assert.ok(names.every(name => /^[A-Za-z][A-Za-z0-9]*\.schema\.json$/.test(name)));
  const schemas = names.map(name => json(directory + '/' + name));
  const byId = new Map(schemas.map(schema => [schema.$id, schema]));
  assert.equal(byId.size, schemas.length);
  const registry = json('packages/contracts/registry.json');
  for (const method of registry.methods) assert.ok(byId.has(method.requestSchema) && byId.has(method.responseSchema));
  phase = 'DECLARATIONS';
  const dtos = await declarations(schemas, compile);
  const sdk = sdkDeclaration(dtos, registry, byId);
  const libraries = new Map();
  const libRoot = new URL('.', 'file://' + ts.getDefaultLibFilePath({ target: ts.ScriptTarget.ES2022 })).pathname;
  function collect(name) {
    if (libraries.has(name)) return;
    assert.match(name, /^lib\.(?:es(?:5|6|20(?:15|16|17|18|19|20|21|22))(?:\.[a-z0-9]+)*|decorators(?:\.legacy)?)\.d\.ts$/);
    assert.ok(!name.includes('.full.') && libraries.size < 100);
    const source = readFileSync(new URL(name, 'file://' + libRoot), 'utf8');
    libraries.set(name, source);
    const file = ts.createSourceFile(name, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
    assert.equal(file.referencedFiles.length, 0);
    assert.equal(file.typeReferenceDirectives.length, 0);
    for (const ref of file.libReferenceDirectives) collect('lib.' + ref.fileName + '.d.ts');
  }
  collect('lib.es2022.d.ts');
  const compileStudy = (source, revision) => compileResearch(ts, {
    snapshot: { documentId: 'document:sdk-guest', revision, hash: sha(source), source },
    sdkDeclarations: sdk, libraries,
  });
  const main = body => 'import type { StudyContext } from "@crystal/sdk";\n' +
    'export default async function main(ctx: StudyContext): Promise<void> { ' + body + ' }\n';
  phase = 'COMPILE';
  const source = main('const sample = ctx.random(); await ctx.log({level:"info",message:"authored",data:sample}); ' +
    'await ctx.output.json({name:"authored-result",value:{sample,scope:"synthetic"}});');
  const compiled = compileStudy(source, 1);
  assert.equal(compiled.accepted, true);
  assert.ok(compiled.emitted?.javascript && compiled.emitted?.sourceMap);
  const bad = compileStudy(main('await ctx.log({level:"debug",message:"invalid"});'), 2);
  assert.equal(bad.accepted, false);
  assert.equal(bad.emitted, undefined);
  const pending = compileStudy(main('await ctx.models.list();'), 3);
  assert.equal(pending.accepted, false);
  assert.equal(pending.emitted, undefined);
  // Exact Ajv configuration and standalone generation from generate-contracts.mjs.
  // Only the Node CJS-to-ESM wrapper differs from the maintained Vite bundle.
  phase = 'VALIDATORS';
  const ajv = new Ajv({ strict: true, strictNumbers: true, allErrors: false, validateSchema: true,
    code: { source: true, esm: false, optimize: true } });
  for (const schema of schemas) ajv.addSchema(schema);
  const exports = Object.fromEntries(schemas.map(schema => ['validate' + schema.title, schema.$id]));
  const raw = standalone(ajv, exports);
  writeFileSync('packages/contracts/generated/guest-standalone.cjs', raw, { flag: 'wx' });
  writeFileSync('packages/contracts/generated/validators.mjs', 'import validators from "./guest-standalone.cjs";\n' +
    Object.keys(exports).map(name => 'export const ' + name + ' = validators.' + name + ';').join('\n') + '\n', { flag: 'wx' });
  // The production R0 module's registry import lacks Node's required JSON
  // attribute. Only that exact parent/specifier is adapted to a data module.
  const nativeUrl = new URL('../apps/headless/src/r0-native.ts', import.meta.url).href;
  const registryUrl = new URL('../packages/contracts/registry.json', import.meta.url);
  const hook = registerHooks({ resolve(specifier, context, next) {
    if (context.parentURL === nativeUrl && specifier === '../../../packages/contracts/registry.json') {
      return { url: 'data:text/javascript,' + encodeURIComponent('export default ' + readFileSync(registryUrl, 'utf8')),
        shortCircuit: true };
    }
    return next(specifier, context);
  } });
  try {
    const { createR0NativeRun, r0Contracts } = await import('../apps/headless/src/r0-native.ts');
    const effectiveMethods = r0Contracts.registry.methods.filter(m => m.surface === 'sdk' && m.availability === 'implemented');
    assert.deepEqual(effectiveMethods.map(m => m.name).sort(), json('apps/headless/src/sdk-profiles.json').r0.slice().sort());
    const { ArtifactStore, MemoryArtifactBackend } = await import('../packages/artifacts/src/store.ts');
    const { runGuest } = await import('../packages/runner/src/runtime-core.ts');
    const { capabilityToken } = await import('../packages/runner/src/bridge.ts');
    const { defaultRunBudget } = await import('../packages/runner/src/run-budget.ts');
    const { tutorialStructure } = await import('../apps/web/src/tutorial.ts');
    const { newQuickJSWASMModuleFromVariant } = await import('quickjs-emscripten-core');
    const { default: variant } = await import('@jitl/quickjs-wasmfile-release-sync');
    const catalogHash = sha(JSON.stringify(tutorialStructure));
    const store = new ArtifactStore({ projectId: 'project:sdk-guest', backend: new MemoryArtifactBackend(),
      validators: r0Contracts.validators, authorizeSelection: () => true });
    async function execute(runId, isCancelled = false) {
      const events = [];
      const snapshot = { documentId: 'document:sdk-guest', revision: 1, source, hash: sha(source) };
      const native = createR0NativeRun({ runId, source: snapshot, catalogHash, budget: defaultRunBudget,
        store, signal: new AbortController().signal, emitLog: payload => {
          const event = { runId, sequence: events.length + 1, type: 'log', timestamp: new Date().toISOString(), payload };
          events.push(event); return event;
        } });
      const token = capabilityToken(), broker = native.createBroker(token);
      try {
        const module = await newQuickJSWASMModuleFromVariant(variant);
        const result = await runGuest(module, { protocolVersion: 1, runId, javascript: compiled.emitted.javascript,
          source: { hash: snapshot.hash, revision: snapshot.revision }, inputs: {}, seed: 17,
          budget: { timeoutMs: 5000, memoryBytes: 8 * 1024 * 1024, stackBytes: 256 * 1024, maxJobs: 10000 } }, {
          now: () => performance.now(), yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)),
          isCancelled: () => isCancelled, bridge: { contracts: r0Contracts, capabilityToken: token,
            send(request, complete, signal) {
              signal.addEventListener('abort', () => broker.cancel(request.requestId), { once: true });
              void broker.dispatch(request).then(complete);
            } } });
        const artifacts = await native.finish(result.state);
        return { result, artifacts, events, logs: native.logs() };
      } finally { broker.close(); }
    }
    phase = 'GUEST';
    const first = await execute('run:sdk-guest');
    assert.equal(first.result.state, 'succeeded');
    assert.equal(first.result.stats.disposed, true);
    assert.equal(first.result.bridge.issued, 2);
    assert.ok(first.result.bridge.outcomes.every(item => item.state === 'fulfilled'));
    assert.equal(first.logs.length, 1);
    assert.equal(first.events[0].payload.message, 'authored');
    assert.equal(first.artifacts.length, 1);
    const selection = await store.select(first.artifacts[0].id);
    const value = store.read(selection, { offset: 0, limit: 1 }).rows[0].value;
    assert.equal(value.scope, 'synthetic');
    assert.equal(value.sample, first.events[0].payload.data);
    assert.ok(value.sample >= 0 && value.sample < 1);
    phase = 'CANCEL';
    const cancelled = await execute('run:sdk-cancelled', true);
    assert.equal(cancelled.result.state, 'cancelled');
    assert.equal(cancelled.artifacts.length, 0);
    assert.equal(cancelled.logs.length, 0);
    phase = 'RECOVERY';
    const recovered = await execute('run:sdk-recovered');
    assert.equal(recovered.result.state, 'succeeded');
    assert.equal(recovered.logs[0].data, value.sample);
    assert.equal(recovered.result.stats.disposed, true);
    console.log('SDK_GUEST_PASSED ' + sha(dtos) + ' ' + sha(sdk) + ' ' + sha(compiled.emitted.javascript) +
      ' ' + sha(raw) + ' ' + sha(JSON.stringify(effectiveMethods)));
  } finally { hook.deregister(); }
} catch {
  console.log('SDK_GUEST_PHASE_' + phase + '_FAILED');
  process.exitCode = 1;
}
