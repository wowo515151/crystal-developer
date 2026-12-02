import { canonical } from '../../packages/models/src/manifest.ts';
import { makeOnnxInput, readOnnxOutput, runSklearnOnnxPackDiagnostic, validateSklearnOnnxPack, type RuntimeOperatorCapabilities, type SklearnOnnxPackV1, type ParsedSklearnOnnxPack } from '../../packages/models/src/sklearn-onnx-adapter.ts';
import { featuresData, prepareHypotheticalFeatures } from '../../packages/models/src/features.ts';
import { assert, candidate, clone, fixture, rejects, type Observe } from './fixtures.ts';
import type { HashText } from '../../packages/models/src/admission.ts';
import type { NativeFeatureServices } from './features.test.ts';

/** Synthetic contract fixtures only: the runtime is injected, no ONNX package/model runs. */
async function setup(hash: HashText, services: NativeFeatureServices) {
  const f = await fixture(hash), manifest = f.manifest, model = await f.admit(), table = await f.authority.admitTable(f.tableText), prepared = await prepareHypotheticalFeatures(model, candidate(), { contracts: services.contracts, arithmetic: services.createArithmetic() }, table);
  assert(prepared.status === 'prepared'); const bytes = new Uint8Array([1, 2, 3]), hashBytes = async (value: Uint8Array) => hash(Array.from(value).join(',')), h = await hash('onnx-capability-doc-fixture');
  const capabilities: RuntimeOperatorCapabilities = { runtime: 'onnxruntime-web', version: '1.31.1', executionProvider: 'wasm', evidenceSHA256: h, tensorTypes: ['float32'],
    domains: [{ domain: '', version: 13, operators: ['Gemm'] }, { domain: 'ai.onnx.ml', version: 3, operators: ['LinearRegressor'] }] };
  const pack: SklearnOnnxPackV1 = { schemaVersion: 1, id: 'pack:synthetic-onnx', version: '1.0.0', sourceModelSHA256: model.sha256, sourceManifestSHA256: await hash(canonical(manifest)),
    featureSHA256: manifest.features.sha256, splitSHA256: manifest.training.split.sha256, datasetSHA256s: manifest.training.datasets.map(row => row.sha256),
    artifact: { sha256: await hashBytes(bytes), bytes: bytes.byteLength },
    input: { name: 'features', dtype: 'float32', layout: 'batch-major', preprocessing: 'manifest-standardized-v1', featureIds: manifest.features.specs.map(feature => feature.id) },
    outputs: { name: 'output:synthetic-density', dtype: 'float32', layout: 'batch-major', ids: manifest.outputs.map(output => output.id), units: manifest.outputs.map(output => output.unit) },
    exporter: { name: 'sklearn-onnx', version: '1.20.0', opsetImports: [{ domain: '', version: 13 }, { domain: 'ai.onnx.ml', version: 3 }],
      operators: [{ domain: '', name: 'Gemm' }, { domain: 'ai.onnx.ml', name: 'LinearRegressor' }], capabilityEvidenceSHA256: h },
    runtime: { name: 'onnxruntime-web', version: '1.31.1', executionProvider: 'wasm' }, rights: { weights: 'permitted', data: 'permitted', features: 'permitted' }, uncertainty: 'source-manifest-only' };
  return { f, model, prepared, manifest, bytes, hashBytes, capabilities, pack };
}

export async function runSklearnOnnxAdapterChecks(hash: HashText, services: NativeFeatureServices, test: Observe) {
  await test('sklearn ONNX sidecar binds source provenance, standardized feature order, output units, rights and exact WASM operator path', async () => {
    const s = await setup(hash, services), parsed = await validateSklearnOnnxPack(s.pack, s.model, s.bytes, s.hashBytes, s.capabilities);
    assert(parsed.status === 'deployment-unqualified' && parsed.id === s.pack.id);
    const input = makeOnnxInput(parsed, [featuresData(s.model, s.prepared).values, [1, -1]]); assert(input.name === 'features' && input.dims[0] === 2 && input.dims[1] === 2 && input.data instanceof Float32Array);
    const output = readOnnxOutput(parsed, { [s.pack.outputs.name]: { type: 'float32', data: new Float32Array([4, 5]), dims: [2, 1], location: 'cpu', size: 2 } }, 2);
    assert(output.values[0][0] === 4 && output.values[1][0] === 5 && (output.uncertainty[0] as { kind: string }).kind === 'unknown');
    s.pack.input.featureIds.reverse(); s.pack.input.name = 'mutated-input';
    const stillBound = makeOnnxInput(parsed, [featuresData(s.model, s.prepared).values]); assert(stillBound.dims[1] === 2 && stillBound.name === 'features');
    await rejects(() => makeOnnxInput({ status: 'deployment-unqualified', id: s.pack.id } as ParsedSklearnOnnxPack, [[0, 0]]), 'MODEL_NOT_ADMITTED');
  });
  await test('actual adapter calls injected ORT WASM session and never performs local estimator inference', async () => {
    const s = await setup(hash, services), parsed = await validateSklearnOnnxPack(s.pack, s.model, s.bytes, s.hashBytes, s.capabilities); let called = false, released = false;
    class Tensor {
      readonly type: string; readonly data: Float32Array; readonly dims: number[];
      constructor(type: string, data: Float32Array, dims: number[]) { this.type = type; this.data = data; this.dims = dims; }
    }
    const runtime = { name: 'onnxruntime-web' as const, version: '1.31.1', executionProvider: 'wasm' as const, capabilityEvidenceSHA256: s.pack.exporter.capabilityEvidenceSHA256, Tensor, InferenceSession: { create: async (bytes: Uint8Array, options: { executionProviders: ['wasm'] }) => {
      assert(bytes.byteLength === 3 && options.executionProviders[0] === 'wasm'); return { run: async (feeds: Record<string, unknown>) => {
        called = true; const tensor = feeds.features as InstanceType<typeof Tensor>; assert(tensor.type === 'float32' && tensor.dims[0] === 1 && tensor.dims[1] === 2);
        return { [s.pack.outputs.name]: { type: 'float32', data: new Float32Array([4]), dims: [1, 1] } };
      }, release: () => { released = true; } };
    } } };
    const result = await runSklearnOnnxPackDiagnostic(parsed, s.model, s.bytes, [s.prepared], runtime, s.hashBytes);
    assert(called && released && result.values[0][0] === 4 && result.scope === 'synthetic-fixture' && result.status === 'diagnostic-unqualified' && result.uncertainty[0] && result.deployment.provider === 'wasm' && result.deployment.artifactSHA256 === s.pack.artifact.sha256);
  });
  await test('unsupported graph ops, preprocessing drift, rights uncertainty and bad runtime outputs fail closed', async () => {
    const s = await setup(hash, services), badOp = clone(s.pack); badOp.exporter.operators[0].name = 'UnsupportedTreeOperator';
    await rejects(() => validateSklearnOnnxPack(badOp, s.model, s.bytes, s.hashBytes, s.capabilities), 'UNSUPPORTED_MODEL');
    const badFeature = clone(s.pack); badFeature.input.featureIds.reverse(); await rejects(() => validateSklearnOnnxPack(badFeature, s.model, s.bytes, s.hashBytes, s.capabilities), 'UNSUPPORTED_MODEL');
    const badRights = clone(s.pack); badRights.rights.weights = 'unknown' as 'permitted'; await rejects(() => validateSklearnOnnxPack(badRights, s.model, s.bytes, s.hashBytes, s.capabilities), 'MODEL_NOT_ADMITTED');
    const otherOpset = { ...s.capabilities, domains: s.capabilities.domains.map(row => ({ ...row, version: row.version + 1 })) };
    await rejects(() => validateSklearnOnnxPack(s.pack, s.model, s.bytes, s.hashBytes, otherOpset), 'UNSUPPORTED_MODEL');
    await rejects(() => validateSklearnOnnxPack(s.pack, s.model, s.bytes, s.hashBytes, { ...s.capabilities, tensorTypes: [] }), 'UNSUPPORTED_MODEL');
    const parsed = await validateSklearnOnnxPack(s.pack, s.model, s.bytes, s.hashBytes, s.capabilities);
    await rejects(() => Promise.resolve(readOnnxOutput(parsed, { [s.pack.outputs.name]: { type: 'float32', data: new Float32Array([101]), dims: [1, 1], location: 'cpu' } }, 1)));
    const baseRuntime = { name: 'onnxruntime-web' as const, version: '1.31.1', executionProvider: 'wasm' as const, capabilityEvidenceSHA256: s.pack.exporter.capabilityEvidenceSHA256, Tensor: class { constructor() {} } };
    let released = false; await rejects(() => runSklearnOnnxPackDiagnostic(parsed, s.model, s.bytes, [s.prepared], { ...baseRuntime, InferenceSession: { create: async () => ({ run: async () => ({ [s.pack.outputs.name]: { type: 'int64', data: new BigInt64Array([1n]), dims: [1, 1], extra: true } }), release: () => { released = true; } }) } }, s.hashBytes), 'UNSUPPORTED_MODEL');
    assert(released);
    await rejects(() => runSklearnOnnxPackDiagnostic(parsed, s.model, new Uint8Array([9]), [s.prepared], { ...baseRuntime, InferenceSession: { create: async () => ({ run: async () => ({} as Record<string, unknown>) }) } }, s.hashBytes), 'INTEGRITY_MISMATCH');
  });
}
