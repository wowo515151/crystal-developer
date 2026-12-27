import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { canonical } from '../../packages/imports/src/json.ts';
import { MemoryProjectBackend, ProjectStore, ProjectError } from '../../packages/projects/src/store.ts';
import { ResearchPackageError, sealResearchPackage } from '../../packages/projects/src/research-package.ts';
import { inspectImportedResearchPackageDependencies, inspectImportedResearchPackageDependencyTraces,
  inspectResearchPackageDeclaredIdentities } from '../../packages/projects/src/research-package-dependencies.ts';
import { createProjectResearchPackage, inspectProjectResearchPackageArtifacts, restoreProjectResearchPackageInert } from '../../apps/headless/src/project-research-package.ts';
import { projectFixture, projectRunFixture } from './cases.ts';

// Fixture-only contracts. Exact fixture values are accepted; these do not exercise generated schemas.
const hash = async value => createHash('sha256').update(value, 'utf8').digest('hex');
async function fixture(studyDomain = 'crystal') {
  const services = { hash, timestamp: () => '2026-12-01T00:00:00.000Z', contracts: {} };
  const document = await projectFixture(services);
  document.source.documentId = `document:${studyDomain}-package-fixture`;
  document.packs = document.packs.map(pack => ({ ...pack, id: `data:${studyDomain}:fixture` }));
  document.input.schemaId = `inputs:${studyDomain}-fixture`;
  document.input.inputs = { costScenarios: { baseline: { amount: '0.00000000000000000001' } } };
  document.input.hash = await hash(JSON.stringify(document.input.inputs));
  const data = { fixture: 'data' }, oldData = { fixture: 'old data' }, model = { fixture: 'model' };
  document.packs[0].manifestSHA256 = await hash(canonical(data));
  const oldPack = { ...document.packs[0], version: 'previous', manifestSHA256: await hash(canonical(oldData)) };
  const run = await projectRunFixture(services, { ...document, input: { ...document.input, inputs: { a: { fixture: true } } } });
  run.manifest.models = [{ id: `model:${studyDomain}:fixture`, version: '1', sha256: 'c'.repeat(64) }];
  run.input = document.input;
  run.manifest.inputHash = document.input.hash;
  run.projectRevision = 2;
  run.manifest.models[0].sha256 = await hash(canonical(model));
  run.manifest.scenarios = [{ id: 'fixture:baseline', inputPath: ['costScenarios', 'baseline'],
    inputHash: await hash(JSON.stringify(document.input.inputs.costScenarios.baseline)), normalizedHash: null }];
  // The store still checks all native hashes and cross-field bindings.
  const same = expected => value => JSON.stringify(value) === JSON.stringify(expected);
  services.contracts = { validateSourceSnapshot: same(document.source), validateInputSnapshot: same(document.input),
    validateRunBudget: same(run.manifest.budget) };
  const store = new ProjectStore(new MemoryProjectBackend(), services);
  await store.create('project:source', 'Synthetic fixture', { ...document, packs: [oldPack] });
  await store.save('project:source', 1, document);
  await store.finalize('project:source', 2, run);
  const native = await createProjectResearchPackage(store, 'project:source', {
    packageId: 'research:fixture', createdAt: services.timestamp(), producer: { id: 'fixture:producer', version: '1' }
  }, hash);
  return { services, document, run, data, oldData, oldPack, model, native };
}
async function refreshRights(entries, dependencies) {
  const nativeEntry = entries.find(entry => entry.id === 'entry:native-project');
  const project = JSON.parse(nativeEntry.data);
  const dataPins = [...project.revisions.flatMap(row => row.document.packs), ...project.runs.flatMap(run => run.packs)];
  const modelPins = project.runs.flatMap(run => run.manifest.models);
  const evidence = entries.find(entry => entry.id === 'entry:dependency-rights');
  if (!evidence) return;
  evidence.data = { basis: 'exporter-disclosure-only', dependencies: dependencies.map(({ kind, id, version, availability, unavailableReason }) => ({
    kind, id, version, availability, unavailableReason: unavailableReason ?? null,
    sourceDeclaredSHA256: [...new Set(kind === 'data' ? dataPins.filter(pin => pin.id === id && pin.version === version).map(pin => pin.manifestSHA256)
      : kind === 'model' ? modelPins.filter(pin => pin.id === id && pin.version === version).map(pin => pin.sha256) : [])].sort(),
    rightsStatus: 'unresolved', basis: 'not-assessed'
  })) };
  const text = canonical(evidence.data);
  evidence.bytes = new TextEncoder().encode(text).length;
  evidence.sha256 = await hash(text);
}
async function packageFor(f, mode) {
  const entries = f.native.manifest.entries.filter(e => ['entry:native-project', 'entry:source-snapshot', 'entry:input-snapshot'].includes(e.id))
    .map(e => ({ id: e.id, kind: e.kind, path: e.path, required: true, availability: 'included', data: e.data }));
  entries.push({ id: 'entry:events', kind: 'events', path: 'events/log.json', required: true, availability: 'included', data: [] });
  entries.push({ id: 'entry:license', kind: 'dependency', dependencyKind: 'license', path: 'deps/license.json', required: false,
    availability: 'included', data: { fixture: 'license' } });
  entries.push({ id: 'entry:rights', kind: 'evidence', path: 'evidence/rights.json', required: true,
    availability: 'included', data: { fixture: 'synthetic rights evidence only' } });
  const dependencies = [{ kind: 'license', id: 'license:fixture', version: '1', availability: 'included',
    entryId: 'entry:license', rightsStatus: 'evidence-recorded', rightsEvidenceEntryId: 'entry:rights' }];
  if (mode === 'rights-unresolved') {
    dependencies[0] = { kind: 'license', id: 'license:fixture', version: '1', availability: 'included',
      entryId: 'entry:license', rightsStatus: 'unresolved' };
  }
  if (mode === 'declared-missing') {
    dependencies.push({ kind: 'data', id: f.document.packs[0].id, version: f.document.packs[0].version,
      availability: 'unavailable', unavailableReason: 'not-accessible' });
    dependencies.push({ kind: 'data', id: f.oldPack.id, version: f.oldPack.version, availability: 'reference-only',
      sha256: await hash(canonical(f.oldData)), bytes: new TextEncoder().encode(canonical(f.oldData)).length });
  } else if (mode !== 'missing') {
    for (const [kind, id, version, value] of [
      ['data', f.document.packs[0].id, f.document.packs[0].version, f.data],
      ...(mode === 'history-missing' ? [] : [['data', f.oldPack.id, f.oldPack.version, f.oldData]]),
      ['model', f.run.manifest.models[0].id, f.run.manifest.models[0].version, mode === 'mismatch' ? { fixture: 'different model' } : f.model]
    ]) {
      if (mode === 'nonredistributable' && kind === 'model') {
        dependencies.push({ kind, id, version, availability: 'unavailable', unavailableReason: 'not-redistributable' });
      } else if (kind === 'data') {
        dependencies.push({ kind, id, version, availability: 'reference-only', sha256: await hash(canonical(value)),
          bytes: new TextEncoder().encode(canonical(value)).length });
      } else {
        const entryId = 'entry:' + kind + ':' + version;
        entries.push({ id: entryId, kind: 'dependency', dependencyKind: kind, path: 'deps/' + kind + '-' + version + '.json',
          required: false, availability: 'included', data: value });
        dependencies.push({ kind, id, version, availability: 'included', entryId });
      }
    }
  }
  await refreshRights(entries, dependencies);
  const sealed = await sealResearchPackage({ packageId: 'research:' + mode, createdAt: f.services.timestamp(),
    producer: { id: 'fixture:producer', version: '1' },
    completeness: { requestedState: ['declared-missing', 'rights-unresolved', 'nonredistributable'].includes(mode) ? 'incomplete' : 'complete',
      dependencyInventory: mode === 'declared-missing' ? 'incomplete' : 'complete', reasons: [] },
    replayCompatibility: ['declared-missing', 'rights-unresolved', 'nonredistributable'].includes(mode) || mode !== 'missing'
      ? { state: 'requires-dependencies' }
      : { state: 'declared-compatible', runtime: { id: 'runtime:fixture', version: '1', sha256: 'd'.repeat(64) } },
    entries, dependencies }, hash);
  const runtime = sealed.manifest.replayCompatibility.runtime;
  const inventory = { state: 'available', identities: [...(runtime ? [{ kind: 'runtime', ...runtime }] : []),
    ...sealed.manifest.dependencies.map(d => ({ kind: d.kind, id: d.id, version: d.version, sha256: d.sha256 }))] };
  return { sealed, inventory };
}
test('capability-bound packages retain legacy readability and reject unsupported variants before storage', async () => {
  const f = await fixture();
  const reseal = async manifest => {
    const body = { ...manifest }; delete body.integrity;
    const text = canonical(body);
    return canonical({ ...body, integrity: { sha256: await hash(text), bytes: new TextEncoder().encode(text).length } });
  };
  const modern = structuredClone(f.native.manifest);
  assert.equal(modern.formatCapability, undefined);
  const dependency = modern.dependencies.find(d => d.availability === 'unavailable');
  assert.ok(dependency);
  dependency.unavailableReason = 'not-redistributable';
  await refreshRights(modern.entries, modern.dependencies);
  modern.formatCapability = 'unavailable-reason:not-redistributable@1';
  const markedText = await reseal(modern);
  const legacy = structuredClone(modern); delete legacy.formatCapability;
  const legacyText = await reseal(legacy);
  for (const [index, text] of [f.native.text, legacyText, markedText].entries()) {
    const backend = new MemoryProjectBackend(), store = new ProjectStore(backend, f.services);
    const result = await restoreProjectResearchPackageInert(store, text, { newProjectId: 'project:version-' + index,
      packs: f.document.packs, input: f.document.input, signal: new AbortController().signal }, hash, null);
    assert.equal(result.importedInert, true); assert.equal(result.executed, false); assert.equal(result.replayPerformed, false);
  }
  for (const [index, mutate] of [
    m => { m.formatCapability = 'unavailable-reason:future@1'; },
    m => { m.packageVersion = 99; },
    m => { m.dependencies.find(d => d.availability === 'unavailable').unavailableReason = 'future-reason'; }
  ].entries()) {
    const bad = structuredClone(modern); mutate(bad);
    const backend = new MemoryProjectBackend(), store = new ProjectStore(backend, f.services), id = 'project:unsupported-' + index;
    await assert.rejects(restoreProjectResearchPackageInert(store, await reseal(bad), { newProjectId: id,
      packs: f.document.packs, input: f.document.input, signal: new AbortController().signal }, hash, null),
      error => error instanceof ResearchPackageError && error.code === 'VALIDATION_FAILED');
    assert.equal(await backend.get(id), undefined);
  }
  const stripped = JSON.parse(markedText); delete stripped.formatCapability;
  const backend = new MemoryProjectBackend(), store = new ProjectStore(backend, f.services);
  await assert.rejects(restoreProjectResearchPackageInert(store, canonical(stripped), { newProjectId: 'project:stripped',
    packs: f.document.packs, input: f.document.input, signal: new AbortController().signal }, hash, null),
    error => error instanceof ResearchPackageError && error.code === 'INTEGRITY_MISMATCH');
  assert.equal(await backend.get('project:stripped'), undefined);
});

test('exported source pins remain distinguishable from absent payloads and conflicting declarations', async () => {
  const f = await fixture();
  const pins = inspectResearchPackageDeclaredIdentities(f.native.manifest);
  for (const [kind, id, version, basis, sha256] of [
    ['data', f.document.packs[0].id, f.document.packs[0].version, 'pack-manifest', f.document.packs[0].manifestSHA256],
    ['data', f.oldPack.id, f.oldPack.version, 'pack-manifest', f.oldPack.manifestSHA256],
    ['model', f.run.manifest.models[0].id, f.run.manifest.models[0].version, 'model-declaration', f.run.manifest.models[0].sha256]
  ]) {
    const row = pins.find(p => p.kind === kind && p.id === id && p.version === version);
    assert.deepEqual(row.declared, [{ basis, sha256 }]);
    assert.equal(row.availability, 'unavailable'); assert.equal(row.conflict, false);
    assert.equal(f.native.manifest.dependencies.find(d => d.kind === kind && d.id === id && d.version === version).sha256, null);
  }
  const altered = structuredClone(f.native.manifest), entry = altered.entries.find(e => e.id === 'entry:native-project');
  const history = JSON.parse(entry.data);
  history.revisions[0].document.packs.push({ ...f.oldPack, manifestSHA256: 'f'.repeat(64) });
  entry.data = JSON.stringify(history);
  const conflict = inspectResearchPackageDeclaredIdentities(altered).find(p => p.kind === 'data' && p.id === f.oldPack.id && p.version === f.oldPack.version);
  assert.equal(conflict.conflict, true); assert.equal(conflict.declared.length, 2);
  entry.data = '{}';
  assert.throws(() => inspectResearchPackageDeclaredIdentities(altered), error => error.code === 'VALIDATION_FAILED');
  // The projection is not validation or authority; the altered package is never imported.
});

test('molecular and crystal package imports retain native hashes beside named omissions', async () => {
 for (const studyDomain of ['molecular', 'crystal']) {
  const f = await fixture(studyDomain);
  for (const mode of ['missing', 'history-missing', 'declared-missing', 'nonredistributable', 'rights-unresolved', 'mismatch', 'matching']) {
    const { sealed, inventory } = await packageFor(f, mode);
    const inspected = await inspectProjectResearchPackageArtifacts(sealed.text, f.services, hash);
    assert.deepEqual(inspected.dependencyTraces, inspectImportedResearchPackageDependencyTraces(sealed.manifest),
      'Inspection must expose dependency identity diagnostics before restore or commit');
    const target = new ProjectStore(new MemoryProjectBackend(), f.services);
    const restored = await restoreProjectResearchPackageInert(target, sealed.text, {
      newProjectId: 'project:' + mode, packs: f.document.packs, input: f.document.input, signal: new AbortController().signal
    }, hash, inventory);
    assert.equal(restored.importedInert, true);
    assert.equal(restored.executed, false);
    assert.equal(restored.replayPerformed, false);
    assert.deepEqual(inspectImportedResearchPackageDependencies(sealed.manifest), restored.missingDependencies,
      'The inspection must match the native committed result exactly');
    assert.deepEqual(restored.dependencyTraces, inspectImportedResearchPackageDependencyTraces(sealed.manifest),
      'Reopened dependency traces must use the same validated package source');
    assert.deepEqual(restored.state.project.runs[0].manifest.models, f.run.manifest.models);
    assert.equal(restored.replayReadiness.status, 'blocked', mode);
    if (mode === 'missing') {
      assert.ok(restored.replayBlockers.includes('DATA_IDENTITY_UNAVAILABLE'));
      assert.ok(restored.replayBlockers.includes('MODEL_IDENTITY_UNAVAILABLE'));
      const keys = restored.missingDependencies.map(({ kind, id, version }) => [kind, id, version].join(':')).sort();
      assert.deepEqual(keys, [
        ['data', f.document.packs[0].id, f.document.packs[0].version],
        ['data', f.oldPack.id, f.oldPack.version],
        ['model', f.run.manifest.models[0].id, f.run.manifest.models[0].version]
      ].map(parts => parts.join(':')).sort(), 'Omitted native dependencies must be reported exactly once');
      for (const item of restored.missingDependencies) {
        assert.equal(item.availability, 'unavailable');
        assert.equal(item.unavailableReason, 'not-retained');
        assert.equal(item.sha256, null);
        assert.equal(item.bytes, null);
      }
      for (const pin of [
        ['data', f.document.packs[0].id, f.document.packs[0].version, f.document.packs[0].manifestSHA256, 'pack-manifest'],
        ['model', f.run.manifest.models[0].id, f.run.manifest.models[0].version, f.run.manifest.models[0].sha256, 'model-declaration']
      ]) {
        const trace = restored.dependencyTraces.find(row => row.dependency.kind === pin[0] && row.dependency.id === pin[1] && row.dependency.version === pin[2]);
        assert.deepEqual(trace.sourceDeclarations, [{ basis: pin[4], sha256: pin[3] }]);
      assert.equal(trace.sourceIdentityStatus, 'declared');
        assert.equal(trace.sourceIdentityConflict, false);
      }
    }
    if (mode === 'mismatch') assert.ok(restored.replayBlockers.includes('MODEL_IDENTITY_MISMATCH'));
    if (mode === 'rights-unresolved') {
      assert.equal(restored.replayReadiness.status, 'blocked');
      assert.ok(restored.replayBlockers.includes('RIGHTS_EVIDENCE_MISSING'));
      assert.deepEqual(restored.missingDependencies.slice(0, 1), [sealed.manifest.dependencies[0]]);
      assert.equal(restored.missingDependencies[0].availability, 'included');
      assert.equal(restored.missingDependencies[0].rightsStatus, 'unresolved');
      assert.ok(sealed.manifest.entries.some(entry => entry.id === 'entry:license' && entry.availability === 'included'));
    }
    if (mode === 'history-missing') {
      assert.ok(restored.replayBlockers.includes('DATA_IDENTITY_UNAVAILABLE'));
      assert.deepEqual(restored.missingDependencies.map(({ kind, id, version }) => ({ kind, id, version })),
        [{ kind: 'data', id: f.document.packs[0].id, version: f.document.packs[0].version },
          { kind: 'data', id: f.oldPack.id, version: f.oldPack.version }]);
    }
    if (mode === 'declared-missing') {
      const declared = sealed.manifest.dependencies.filter(item => item.availability !== 'included');
      assert.deepEqual(restored.missingDependencies.slice(0, declared.length), declared);
      assert.equal(restored.missingDependencies.length, declared.length + 1);
      assert.deepEqual(restored.missingDependencies.at(-1), { kind: 'model', id: f.run.manifest.models[0].id,
        version: f.run.manifest.models[0].version, availability: 'unavailable', sha256: null, bytes: null, unavailableReason: 'not-retained' });
    }
    if (mode === 'nonredistributable') {
      const dependency = restored.missingDependencies.find(item => item.kind === 'model');
      const trace = restored.dependencyTraces.find(row => row.dependency.kind === 'model');
      assert.equal(dependency?.unavailableReason, 'not-redistributable');
      assert.equal(sealed.manifest.formatCapability, 'unavailable-reason:not-redistributable@1');
      assert.deepEqual(trace?.sourceDeclarations, [{ basis: 'model-declaration', sha256: f.run.manifest.models[0].sha256 }]);
      assert.equal(trace?.sourceIdentityStatus, 'declared');
      assert.equal(trace?.sourceIdentityConflict, false);
      assert.equal(restored.executed, false); assert.equal(restored.replayPerformed, false);
    }
    if (mode === 'matching') {
      assert.ok(restored.replayBlockers.includes('DATA_DEPENDENCY_NOT_INCLUDED'));
      assert.deepEqual(restored.missingDependencies.map(({ kind, id, version }) => ({ kind, id, version })), [
        { kind: 'data', id: f.document.packs[0].id, version: f.document.packs[0].version },
        { kind: 'data', id: f.oldPack.id, version: f.oldPack.version }
      ]);
      assert.ok(restored.missingDependencies.every(item => item.availability === 'reference-only'));
    }
  }
 }
});

test('failed restore names the omitted native pack and leaves the target store empty', async () => {
  const f = await fixture();
  const backend = new MemoryProjectBackend(); let writes = 0;
  const counted = { durability: 'memory', get: id => backend.get(id),
    compareAndSwap: async (...args) => { writes++; return backend.compareAndSwap(...args); } };
  const target = new ProjectStore(counted, f.services);
  const dependency = f.document.packs[0];
  await assert.rejects(() => restoreProjectResearchPackageInert(target, f.native.text, {
    newProjectId: 'project:missing-pack', packs: [], input: f.document.input, signal: new AbortController().signal
  }, hash, null), error => error?.code === 'DEPENDENCY_UNAVAILABLE'
    && error.message.includes(`${dependency.id}@${dependency.version}`));
  assert.equal(writes, 0, 'Compatibility failure must happen before the store CAS');
  await assert.rejects(() => target.open('project:missing-pack'), error => error instanceof ProjectError && error.code === 'NOT_FOUND');
});

test('unrepresentable native missing-dependency inventory rejects before storage', async () => {
  const services = { hash, timestamp: () => '2026-12-01T00:00:00.000Z', contracts: {} };
  const document = await projectFixture(services);
  document.input.inputs = { costScenarios: { baseline: { amount: 'fixture' } } };
  document.input.hash = await hash(JSON.stringify(document.input.inputs));
  const same = expected => value => JSON.stringify(value) === JSON.stringify(expected);
  services.contracts = { validateSourceSnapshot: same(document.source), validateInputSnapshot: same(document.input) };
  const source = new ProjectStore(new MemoryProjectBackend(), services);
  const revision = n => ({ ...document, packs: Array.from({ length: 16 }, (_, i) => ({
    id: 'fixture:pack-' + n + '-' + i, version: '1', manifestSHA256: 'b'.repeat(64)
  })) });
  await source.create('project:source', 'Bounded fixture', revision(0));
  for (let n = 1; n < 17; n++) await source.save('project:source', n, revision(n));
  const native = await source.export('project:source');
  const sealed = await sealResearchPackage({ packageId: 'research:bounded', createdAt: services.timestamp(),
    producer: { id: 'fixture:producer', version: '1' },
    completeness: { requestedState: 'incomplete', dependencyInventory: 'unknown', reasons: [] },
    replayCompatibility: { state: 'requires-dependencies' }, dependencies: [],
    entries: [
      { id: 'entry:native-project', kind: 'evidence', path: 'project/native.json', required: true, availability: 'included', data: native },
      { id: 'entry:source-snapshot', kind: 'source', path: 'source/snapshot.json', required: true, availability: 'included', data: JSON.stringify(document.source) },
      { id: 'entry:input-snapshot', kind: 'inputs', path: 'inputs/snapshot.json', required: true, availability: 'included', data: JSON.stringify(document.input) },
      { id: 'entry:events', kind: 'events', path: 'events/log.json', required: true, availability: 'included', data: [] }
    ] }, hash);
  const backend = new MemoryProjectBackend(); let writes = 0;
  const target = new ProjectStore({ durability: 'memory', get: id => backend.get(id),
    compareAndSwap: async (...args) => { writes++; return backend.compareAndSwap(...args); } }, services);
  assert.throws(() => inspectImportedResearchPackageDependencies(sealed.manifest),
    error => error instanceof ResearchPackageError && error.code === 'RESOURCE_LIMIT');
  await assert.rejects(() => restoreProjectResearchPackageInert(target, sealed.text, { newProjectId: 'project:bounded',
    packs: revision(16).packs, input: document.input, signal: new AbortController().signal }, hash, null),
  error => error instanceof ResearchPackageError && error.code === 'RESOURCE_LIMIT');
  assert.equal(writes, 0);
  await assert.rejects(() => target.open('project:bounded'), error => error instanceof ProjectError && error.code === 'NOT_FOUND');
});
