import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ArtifactStore, MemoryArtifactBackend, canonicalJson } from '../../packages/artifacts/src/store.ts';
import { ProjectStore, MemoryProjectBackend } from '../../packages/projects/src/store.ts';
import { RunController, defaultRunBudget } from '../../packages/runner/src/run-controller.ts';
import { capabilityToken } from '../../packages/runner/src/bridge.ts';
import { runGuest } from '../../packages/runner/src/runtime-core.ts';
import { compileResearch } from '../../packages/compiler/src/research-policy.ts';
import { createR1NativeRun } from '../../apps/headless/src/r1-native.ts';
import { createProjectRunManifest } from '../../apps/headless/src/project-manifest.ts';
import { statusFailure, failureEvidence } from '../r1-native/evidence.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const copy = value => JSON.parse(JSON.stringify(value));
const uuid4 = /^cost:[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

function scientificDescription(value) {
  const normalized = copy(value);
  for (const audit of normalized.planningReferenceAudits ?? []) {
    assert.match(audit.cost.id, uuid4);
    delete audit.cost.id; // Engine-issued execution identity only; all native hashes/data remain exact.
  }
  return normalized;
}

function unpricedScenario(reference) {
  return {
    id: 'scenario:reference-sdk:hp1-unpriced', version: '1', label: 'base', currency: 'CAD', priceDate: '2026-12-01',
    location: { status: 'unknown', reasons: ['No source-supported manufacturing location or quotation.'] },
    acceptedTargetIds: [reference.targetId], inventoryValuation: 'replacement', stockPrices: [], categories: [], credits: [], fx: [],
    production: { scaleBasis: 'Unquantified desired reference product; no accepted output assumed', annualOutput: null,
      annualUnit: 'kg_accepted/year', utilization: null,
      evidence: { kind: 'user-assumption', reference: 'fixture:reference-sdk:currency-date',
        rationale: 'Agent-selected illustrative currency/date labels only; no source or human-supplied prices or physical yield.' } },
  };
}

async function artifactValue(store, summary) {
  const selected = await store.select(summary.id), metadata = store.inspect(selected);
  assert.equal(metadata.summary.hash, summary.hash);
  let offset = 0, text = '', chunks = 0;
  while (true) {
    const part = store.readChunk(selected, { offset, limit: 4096 });
    assert.equal(part.offset, offset); assert.ok(++chunks <= 512);
    text += part.text; offset = part.nextOffset;
    if (!part.truncated) { assert.equal(offset, part.total); break; }
  }
  const value = JSON.parse(text);
  assert.equal(canonicalJson(value), text);
  assert.equal(Buffer.byteLength(text), summary.bytes);
  return { value, metadata, chunks, valueSHA256: sha(text) };
}

/** All program/result/project bodies stay in this hosted process; returned observations are metadata only. */
export async function runReferenceSDKCases(built, environment, observe, checkpoint) {
  const { validators, ts, libraries, sdkDeclarations, createVM } = environment;
  let count = 0;
  const test = async (name, action) => { checkpoint(name); await action(); count++; observe({ name, state: 'passed' }); };
  const study = readFileSync('tests/reference-extension/study.ts', 'utf8');
  const source = { documentId: 'document:reference-sdk-study', revision: 1, source: study, hash: sha(study) };
  const hp1 = built.catalogue.referenceStudies().find(reference => reference.record.sourceLabel === 'HP1'); assert.ok(hp1);
  const scenario = built.createEconomics().scenario(unpricedScenario(hp1));
  // This explicit native-fixture input schema is not a claim of browser-session schema admission.
  const inputSchema = { $id: 'inputs:reference-sdk-native-fixture', type: 'object', required: ['costScenarios'],
    properties: { costScenarios: { type: 'object', required: ['hp1-unpriced'] } }, additionalProperties: false };
  const values = { costScenarios: { 'hp1-unpriced': scenario } };
  const input = { revision: 1, schemaId: inputSchema.$id, schemaVersion: '1', schemaHash: sha(JSON.stringify(inputSchema)), inputs: values, hash: sha(JSON.stringify(values)) };
  assert.equal(validators.validateInputSnapshot(input), true);
  const packs = [{ id: built.manifest.id, version: built.manifest.version, manifestSHA256: built.pointer.manifestSHA256 }];
  const backend = new MemoryArtifactBackend();
  let native, store, cancelled = false, result, compilerDisposed = false, brokerClosed = false;
  const calls = [];
  const controller = new RunController({
    validate: context => {
      store = new ArtifactStore({ projectId: 'project:reference-sdk', backend, validators, authorizeSelection: () => true });
      native = createR1NativeRun({
        runId: context.run.runId, source: context.run.source, input: context.run.input, budget: context.run.budget,
        store, signal: context.signal, presentation: 'headless',
        services: { ...built.services, contracts: built.contracts, createRational: built.createArithmetic,
          createMoney: built.createMoney, createEconomics: built.createEconomics, catalogues: built.registry },
        emitLog: payload => context.emit('log', payload),
      });
    },
    createCompiler: () => {
      let text = study;
      return {
        mode: 'standalone', compilerVersion: ts.version,
        get disposed() { return compilerDisposed; }, getCompilerVersion: () => ts.version,
        setEditorSource: value => { text = value; }, getSource: () => text,
        compile: async snapshot => compileResearch(ts, { snapshot, libraries, sdkDeclarations }),
        dispose: () => { compilerDisposed = true; },
      };
    },
    createRuntime: context => ({
      async execute(request, options) {
        const token = capabilityToken(), broker = native.createBroker(token);
        try {
          return await runGuest(await createVM(), request, {
            now: () => performance.now(), yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)),
            isCancelled: () => cancelled || context.signal.aborted, onPhase: options?.onPhase,
            bridge: { contracts: native.contracts, capabilityToken: token,
              send: (message, complete, signal) => {
                checkpoint('sdk-' + message.method.replaceAll('.', '-').toLowerCase());
                signal.addEventListener('abort', () => broker.cancel(message.requestId), { once: true });
                void broker.dispatch(message).then(response => {
                  calls.push({ method: message.method, ok: response.ok, code: response.ok ? null : response.error.code,
                    responseBytes: Buffer.byteLength(JSON.stringify(response)) });
                  complete(response);
                });
              } },
          });
        } finally { broker.close(); brokerClosed = true; }
      },
      cancel() { cancelled = true; },
    }),
    finalize: async context => ({ artifacts: await native.finish(context.terminalState) }),
  });
  const suppliedSource = copy(source), suppliedInput = copy(input);
  try {
    checkpoint('actual-sdk-controller-compile-and-quickjs');
    const handle = controller.submit({ runId: 'run:reference-sdk', mode: 'headless', source: suppliedSource,
      input: suppliedInput, budget: { ...defaultRunBudget, wallTimeMs: 60000 }, seed: 1 });
    suppliedSource.source = 'Changed after submission; never executed.';
    suppliedInput.inputs.costScenarios['hp1-unpriced'].priceDate = '2026-12-02';
    result = await handle.completion;
    if (result.state !== 'succeeded') {
      const error = result.runtime?.error;
      environment.onRuntimeFailure?.({
        name: ['CapabilityError', 'InternalError', 'Error', 'TypeError', 'RangeError', 'SyntaxError'].includes(error?.name) ? error.name : 'withheld',
        guestCode: ['RESOURCE_LIMIT', 'SERIALIZATION_INVALID', 'VALIDATION_FAILED', 'UNSUPPORTED', 'INTERNAL_ERROR', 'HANDLE_INVALID'].includes(error?.guestCode) ? error.guestCode : 'withheld',
        resourceHint: ['engine-memory', 'engine-stack'].includes(error?.resourceHint) ? error.resourceHint : 'none',
        calls: calls.slice(0, 16),
      });
      throw statusFailure('Reference run did not succeed.', result);
    }

    await test('actual-generated-sdk-strict-compiler-quickjs-and-native-broker', () => {
      assert.equal(result.state, 'succeeded'); assert.equal(result.compilation.accepted, true);
      assert.equal(result.compilation.compilerVersion, '5.9.3');
      assert.ok(result.runtime.stats.vmCreated && result.runtime.bridge.issued > 0);
      for (const method of ['catalog.open', 'catalog.describe', 'inputs.costScenario', 'materials.search', 'properties.select', 'results.page', 'output.json', 'output.table', 'view.table']) {
        assert.ok(calls.some(call => call.method === method && call.ok));
      }
      assert.ok(calls.every(call => call.ok));
    });
    const byName = new Map(result.artifacts.map(summary => [summary.name, summary]));
    checkpoint('read-reference-description-artifact');
    assert.ok(byName.has('reference-description'));
    const description = await artifactValue(store, byName.get('reference-description'));
    checkpoint('read-reference-selection-artifact');
    assert.ok(byName.has('reference-selection'));
    const selection = await artifactValue(store, byName.get('reference-selection'));
    await test('sdk-json-survives-complete-source-qualified-historical-and-audit-payload', () => {
      assert.deepEqual(scientificDescription(description.value), scientificDescription(built.catalogue.describe()));
      assert.equal(description.value.propertyReferences.length, 1);
      const reference = description.value.propertyReferences[0];
      assert.equal(reference.record.unit, 'degC_IPTS1948');
      assert.deepEqual(reference.record.value, { kind: 'scalar', value: { status: 'known', value: 2051 } });
      assert.deepEqual([reference.record.uncertainty.minus, reference.record.uncertainty.plus, reference.record.uncertainty.unit], [6, 6, 'delta_degC_IPTS1948']);
      assert.equal(reference.source.snapshotHash, built.reference.source.snapshotHash);
      assert.equal(reference.record.provenance.phaseMatch, 'unresolved');
      const audit = description.value.planningReferenceAudits[0];
      assert.equal(audit.cost.knownSubtotal, '0.912840385');
      assert.equal(audit.independent.nominalProductKg, '0.142264077');
      assert.equal(audit.cost.financiallyRankable, false); assert.equal(audit.cost.acceptedMassKg.status, 'unknown');
      assert.ok(audit.cost.actualFlowEvaluations >= 2);
    });
    await test('unknown-material-collection-retains-native-binding-for-property-selection', async () => {
      const value = selection.value;
      assert.equal(value.matchedMaterials, 0); assert.equal(value.unknownMaterials, 1);
      assert.deepEqual(value.subjectIds, [built.reference.phase.id]);
      const subjects = await artifactValue(store, byName.get('reference-unknown-subjects'));
      assert.equal(subjects.value.length, 1); assert.equal(subjects.value[0].subject.id, built.reference.phase.id);
      assert.equal(subjects.value[0].catalogHash, description.value.hash);
      assert.ok(subjects.value[0].properties.observationIds.includes(built.reference.property.id));
      assert.equal(value.selectedProperties, 0); assert.equal(value.unknownTypedProperties, 0);
      assert.equal(value.propertyCoverage.status, 'partial'); assert.ok(value.propertyCoverage.reasons.length > 0);
      const unsupported = value.diagnostics.filter(diagnostic => diagnostic.code === 'PROPERTY_WIRE_UNIT_UNSUPPORTED');
      assert.equal(unsupported.length, 1); assert.deepEqual(unsupported[0].evidenceIds, [built.reference.property.id]);
      assert.ok(unsupported[0].message.includes('catalog.describe()'));
      assert.equal((await artifactValue(store, byName.get('reference-typed-selected'))).value.length, 0);
      assert.equal((await artifactValue(store, byName.get('reference-typed-unknown'))).value.length, 0);
    });
    const nativeData = native.manifestData();
    await test('immutable-source-input-pack-and-scenario-hash-bindings', () => {
      assert.deepEqual(result.run.source, source); assert.deepEqual(result.run.input, input);
      assert.equal(sha(result.run.source.source), source.hash); assert.equal(sha(JSON.stringify(result.run.input.inputs)), input.hash);
      assert.equal(nativeData.catalogues.length, 1); assert.equal(nativeData.catalogues[0].manifestSHA256, packs[0].manifestSHA256);
      assert.equal(nativeData.catalogues[0].ref.hash, description.value.hash);
      assert.equal(nativeData.scenarios.length, 1); assert.deepEqual(nativeData.scenarios[0].inputPath, ['costScenarios', 'hp1-unpriced']);
      assert.equal(nativeData.scenarios[0].normalizedHash, selection.value.scenario.hash);
      assert.equal(nativeData.partial, true); assert.equal(nativeData.coveragePartial, true); assert.equal(nativeData.executionPartial, false);
      assert.equal(nativeData.nativeComputations.routes, 0); assert.equal(nativeData.nativeComputations.evaluations, 0);
    });
    const exported = [];
    await test('bounded-inert-artifact-reads-preserve-full-science-source-and-data-only-view', async () => {
      for (const summary of result.artifacts) {
        const artifact = await artifactValue(store, summary);
        assert.deepEqual(artifact.metadata.source, source);
        assert.equal(artifact.metadata.summary.hash, summary.hash);
        exported.push({ summary: copy(summary), value: artifact.value });
      }
      assert.equal(selection.value.view.renderStatus, 'not_requested');
      const descriptor = exported.find(item => item.summary.id === selection.value.view.descriptorArtifactId);
      assert.ok(descriptor); assert.equal(descriptor.value.renderStatus, 'not_requested');
      assert.equal(descriptor.value.dataArtifact.id, byName.get('reference-unknown-subjects').id);
      const inert = canonicalJson({ schema: 1, kind: 'reference-sdk-scientific-data', source: { documentId: source.documentId, revision: source.revision, hash: source.hash },
        input: { revision: input.revision, schemaId: input.schemaId, schemaVersion: input.schemaVersion, schemaHash: input.schemaHash, hash: input.hash },
        packs, native: nativeData, artifacts: exported });
      const decoded = JSON.parse(inert);
      assert.equal(decoded.source.hash, source.hash); assert.equal(decoded.input.hash, input.hash);
      assert.deepEqual(decoded.packs, packs);
      assert.deepEqual(decoded.artifacts.find(item => item.summary.name === 'reference-description').value, description.value);
    });
    let projectText, manifest;
    await test('actual-project-manifest-and-portable-export-preserve-all-hashes', async () => {
      manifest = await createProjectRunManifest({ result,
        identity: { releaseId: 'hosted-reference-sdk-candidate', sourceCommit: process.env.GITHUB_SHA,
          sdkVersion: 'sdk-v1-sha256:' + sha(sdkDeclarations), runtimeVersion: environment.runtimeVersion },
        packs, nativeData, hash: async text => sha(text) });
      assert.equal(manifest.sourceHash, source.hash); assert.equal(manifest.inputHash, input.hash);
      assert.equal(manifest.emittedHash, sha(result.compilation.emitted.javascript));
      assert.equal(manifest.scenarios[0].inputHash, sha(JSON.stringify(input.inputs.costScenarios['hp1-unpriced'])));
      assert.equal(manifest.scenarios[0].normalizedHash, selection.value.scenario.hash);
      const projects = new ProjectStore(new MemoryProjectBackend(), { contracts: validators, hash: async text => sha(text), timestamp: () => new Date().toISOString() });
      const document = { source, input, packs, priceOverrides: {}, authoredRecords: [], preferences: {} };
      await projects.create('project:reference-sdk', 'Native reference SDK verification', document);
      await projects.finalize('project:reference-sdk', 1, { runId: result.run.runId, projectRevision: 1, source, input, packs,
        state: result.state, emittedJavaScript: result.compilation.emitted.javascript, manifest, artifacts: [...result.artifacts] });
      projectText = await projects.export('project:reference-sdk');
      const saved = JSON.parse(projectText);
      assert.deepEqual(saved.runs[0].source, source); assert.deepEqual(saved.runs[0].input, input);
      assert.deepEqual(saved.runs[0].manifest, manifest); assert.deepEqual(saved.runs[0].packs, packs);
    });
    await test('portable-import-is-inert-and-tampered-hash-is-refused', async () => {
      const previousCalls = calls.length, previousNative = copy(native.manifestData());
      const imported = new ProjectStore(new MemoryProjectBackend(), { contracts: validators, hash: async text => sha(text), timestamp: () => new Date().toISOString() });
      const saved = await imported.import(projectText, 'project:reference-sdk-import');
      assert.equal(saved.durability, 'memory'); assert.equal(saved.project.runs.length, 1);
      assert.deepEqual(saved.project.runs[0].manifest, manifest);
      assert.equal(calls.length, previousCalls); assert.deepEqual(native.manifestData(), previousNative);
      const tampered = JSON.parse(projectText); tampered.runs[0].manifest.packs[0].manifestSHA256 = 'f'.repeat(64);
      await assert.rejects(imported.import(JSON.stringify(tampered), 'project:reference-sdk-tampered'), error => error?.code === 'DATA_CORRUPT');
    });
    await test('actual-compiler-vm-broker-and-native-drain-cleanup', async () => {
      assert.equal(result.runtime.stats.disposed, true); assert.equal(brokerClosed, true);
      assert.equal(result.cleanup.compilerDisposed, true); assert.equal(result.cleanup.runtimeSettled, true);
      assert.equal(result.cleanup.finalizerSettled, true); assert.equal(result.cleanup.nativeDrained, true);
      await controller.dispose(); assert.equal(compilerDisposed, true);
    });
    assert.equal(count, 8);
    return {
      caseCount: count, sourceHash: source.hash, inputHash: input.hash, emittedHash: manifest.emittedHash,
      catalogueHash: description.value.hash, manifestSHA256: packs[0].manifestSHA256,
      scriptBytes: Buffer.byteLength(study), emittedBytes: Buffer.byteLength(result.compilation.emitted.javascript),
      artifacts: result.artifacts.map(summary => ({ id: summary.id, hash: summary.hash, bytes: summary.bytes })),
      projectExport: { bytes: Buffer.byteLength(projectText), sha256: sha(projectText), inertImport: true },
      methods: [...new Set(calls.map(call => call.method))].sort(), bridgeCalls: calls.length,
      unsupportedHistoricalRows: 1, actualNominalAuditFlowEvaluations: description.value.planningReferenceAudits[0].cost.actualFlowEvaluations,
    };
  } catch (error) {
    // Use a known safe status projection when available; never serialize the ControlledRunResult.
    environment.onSafeFailure?.(failureEvidence(error));
    throw error;
  } finally {
    await controller.dispose();
  }
}
