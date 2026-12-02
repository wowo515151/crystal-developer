import { bounded, canonical, digest, freeze, integer, modelLimits, obj, reject, txt, type AnyModelManifest } from './manifest.ts';
import { modelData, type AdmittedModel } from './admission.ts';
import { featuresData, type NativeFeatures } from './features.ts';

/** Sidecar contract for an exported sklearn-onnx graph. It is deliberately separate
 * from ModelAuthority: the current admitted runtime only supports native affine/RBF
 * packs. Passing this adapter is export/runtime compatibility evidence, not admission. */
export interface SklearnOnnxPackV1 {
  schemaVersion: 1; id: string; version: string; sourceModelSHA256: string; sourceManifestSHA256: string; featureSHA256: string; splitSHA256: string;
  datasetSHA256s: string[]; artifact: { sha256: string; bytes: number };
  input: { name: string; dtype: 'float32'; layout: 'batch-major'; preprocessing: 'manifest-standardized-v1'; featureIds: string[] };
  outputs: { name: string; dtype: 'float32'; layout: 'batch-major'; ids: string[]; units: string[] };
  exporter: { name: 'sklearn-onnx'; version: string; opsetImports: { domain: string; version: number }[];
    operators: { domain: string; name: string }[]; capabilityEvidenceSHA256: string };
  runtime: { name: 'onnxruntime-web'; version: string; executionProvider: 'wasm' };
  rights: { weights: 'permitted'; data: 'permitted'; features: 'permitted' };
  uncertainty: 'source-manifest-only';
}

export const onnxPackLimits = Object.freeze({ artifactBytes: modelLimits.coefficientBytes, operators: 128, opsets: 16, batch: modelLimits.batch });
export interface OperatorCapability { domain: string; version: number; operators: readonly string[] }
export interface RuntimeOperatorCapabilities { runtime: string; version: string; executionProvider: 'wasm'; evidenceSHA256: string; tensorTypes: readonly ('float32')[]; domains: readonly OperatorCapability[] }
export interface OnnxBytesHash { (bytes: Uint8Array): Promise<string> }
export interface ParsedSklearnOnnxPack { readonly status: 'deployment-unqualified'; readonly id: string }
interface ParsedData { readonly pack: Readonly<SklearnOnnxPackV1>; readonly model: AdmittedModel; readonly manifest: Readonly<AnyModelManifest>; readonly sourceManifestSHA256: string }
const issuedPacks = new WeakMap<object, ParsedData>();
function packData(token: ParsedSklearnOnnxPack): ParsedData { const data = token && issuedPacks.get(token); if (!data) reject('onnx.pack', 'MODEL_NOT_ADMITTED'); return data; }
export interface OrtWebSession { run(feeds: Record<string, unknown>): Promise<Record<string, unknown>>; release?(): Promise<void> | void }
export interface OrtWebRuntime {
  readonly name: 'onnxruntime-web'; readonly version: string; readonly executionProvider: 'wasm'; readonly capabilityEvidenceSHA256: string;
  readonly Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => unknown;
  readonly InferenceSession: { create(bytes: Uint8Array, options: { executionProviders: ['wasm'] }): Promise<OrtWebSession> };
}

function exactVersion(value: unknown, field: string): asserts value is string {
  txt(value, field, 48); if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(value)) reject(field, 'UNSUPPORTED_MODEL');
}
function domainName(value: unknown, field: string): asserts value is string { if (typeof value !== 'string' || value.length > 128) reject(field); }

/** Validate an ONNX sidecar against the existing feature/output/provenance contract.
 * Capabilities are supplied by the reviewed workflow from a pinned official runtime
 * support inventory. This function does not parse ONNX protobufs or implement inference. */
export async function validateSklearnOnnxPack(raw: unknown, model: AdmittedModel, artifact: Uint8Array,
  hashBytes: OnnxBytesHash, capabilities: RuntimeOperatorCapabilities): Promise<ParsedSklearnOnnxPack> {
  bounded(raw, modelLimits.manifestBytes);
  const snapshot: unknown = JSON.parse(JSON.stringify(raw));
  const admitted = modelData(model), manifest = admitted.manifest, packData = obj(snapshot, ['schemaVersion', 'id', 'version', 'sourceModelSHA256', 'sourceManifestSHA256', 'featureSHA256', 'splitSHA256', 'datasetSHA256s', 'artifact', 'input', 'outputs', 'exporter', 'runtime', 'rights', 'uncertainty']);
  if (packData.schemaVersion !== 1) reject('onnx.schemaVersion', 'UNSUPPORTED_MODEL'); txt(packData.id, 'onnx.id'); exactVersion(packData.version, 'onnx.version');
  const sourceManifestSHA256 = await admitted.hash(canonical(manifest)); digest(sourceManifestSHA256);
  for (const [key, value] of [['sourceModelSHA256', packData.sourceModelSHA256], ['sourceManifestSHA256', packData.sourceManifestSHA256], ['featureSHA256', packData.featureSHA256], ['splitSHA256', packData.splitSHA256]] as const) digest(value);
  if (packData.sourceModelSHA256 !== model.sha256 || packData.sourceManifestSHA256 !== sourceManifestSHA256 || packData.featureSHA256 !== manifest.features.sha256 || packData.splitSHA256 !== manifest.training.split.sha256) reject('onnx.sourceBinding', 'INTEGRITY_MISMATCH');
  if (canonical(packData.datasetSHA256s) !== canonical(manifest.training.datasets.map(dataset => dataset.sha256))) reject('onnx.datasets', 'INTEGRITY_MISMATCH');
  if (['data', 'coefficients', 'descriptors', 'references'].some(key => manifest.rights[key as keyof typeof manifest.rights] !== 'permitted')) reject('onnx.sourceAdmission', 'MODEL_NOT_ADMITTED');

  const artifactData = obj(packData.artifact, ['sha256', 'bytes']); digest(artifactData.sha256); integer(artifactData.bytes, 1, onnxPackLimits.artifactBytes);
  if (!(artifact instanceof Uint8Array) || artifact.byteLength !== artifactData.bytes) reject('onnx.artifact', 'INTEGRITY_MISMATCH');
  if (await hashBytes(new Uint8Array(artifact)) !== artifactData.sha256) reject('onnx.artifact', 'INTEGRITY_MISMATCH');
  const input = obj(packData.input, ['name', 'dtype', 'layout', 'preprocessing', 'featureIds']); txt(input.name, 'onnx.input.name');
  if (input.dtype !== 'float32' || input.layout !== 'batch-major' || input.preprocessing !== 'manifest-standardized-v1'
      || canonical(input.featureIds) !== canonical(manifest.features.specs.map(feature => feature.id))) reject('onnx.inputSchema', 'UNSUPPORTED_MODEL');
  const outputs = obj(packData.outputs, ['name', 'dtype', 'layout', 'ids', 'units']); txt(outputs.name, 'onnx.output.name');
  if (outputs.dtype !== 'float32' || outputs.layout !== 'batch-major' || canonical(outputs.ids) !== canonical(manifest.outputs.map(output => output.id))
      || canonical(outputs.units) !== canonical(manifest.outputs.map(output => output.unit))) reject('onnx.outputSchema', 'UNSUPPORTED_MODEL');

  const exporter = obj(packData.exporter, ['name', 'version', 'opsetImports', 'operators', 'capabilityEvidenceSHA256']);
  if (exporter.name !== 'sklearn-onnx') reject('onnx.exporter', 'UNSUPPORTED_MODEL'); exactVersion(exporter.version, 'onnx.exporter.version'); digest(exporter.capabilityEvidenceSHA256);
  const runtime = obj(packData.runtime, ['name', 'version', 'executionProvider']);
  if (runtime.name !== 'onnxruntime-web' || runtime.executionProvider !== 'wasm') reject('onnx.runtime', 'UNSUPPORTED_MODEL'); exactVersion(runtime.version, 'onnx.runtime.version');
  if (capabilities.runtime !== runtime.name || capabilities.version !== runtime.version || capabilities.executionProvider !== runtime.executionProvider
      || capabilities.evidenceSHA256 !== exporter.capabilityEvidenceSHA256) reject('onnx.runtimeEvidence', 'UNSUPPORTED_MODEL');
  if (!capabilities.tensorTypes.includes('float32')) reject('onnx.tensorType.unsupported', 'UNSUPPORTED_MODEL');
  const imports = exporter.opsetImports as unknown[]; if (!Array.isArray(imports)) reject('onnx.opsets');
  if (imports.length < 1 || imports.length > onnxPackLimits.opsets) reject('onnx.opsets'); const imported = new Map<string, number>();
  for (const item of imports) { const value = obj(item, ['domain', 'version']); domainName(value.domain, 'onnx.opset.domain'); integer(value.version, 1, 1000); if (imported.has(value.domain as string)) reject('onnx.opset.duplicate'); imported.set(value.domain as string, value.version as number);
    const covered = capabilities.domains.some(cap => cap.domain === value.domain && cap.version === (value.version as number)); if (!covered) reject('onnx.opset.unsupported', 'UNSUPPORTED_MODEL'); }
  if (!Array.isArray(exporter.operators) || exporter.operators.length < 1 || exporter.operators.length > onnxPackLimits.operators) reject('onnx.operators'); const seen = new Set<string>();
  for (const item of exporter.operators) { const op = obj(item, ['domain', 'name']); domainName(op.domain, 'onnx.operator.domain'); txt(op.name, 'onnx.operator.name', 128); const key = `${op.domain}:${op.name}`; if (seen.has(key)) reject('onnx.operator.duplicate'); seen.add(key);
    const opsetVersion = imported.get(op.domain as string), cap = capabilities.domains.find(row => row.domain === op.domain && opsetVersion !== undefined && row.version === opsetVersion);
    if (!cap || !cap.operators.includes(op.name)) reject('onnx.operator.unsupported', 'UNSUPPORTED_MODEL'); }
  const rights = obj(packData.rights, ['weights', 'data', 'features']); if (rights.weights !== 'permitted' || rights.data !== 'permitted' || rights.features !== 'permitted') reject('onnx.rights', 'MODEL_NOT_ADMITTED');
  if (packData.uncertainty !== 'source-manifest-only') reject('onnx.uncertainty', 'UNSUPPORTED_MODEL');
  const token = Object.freeze({ status: 'deployment-unqualified' as const, id: packData.id as string });
  issuedPacks.set(token, Object.freeze({ pack: freeze(snapshot as SklearnOnnxPackV1), model, manifest, sourceManifestSHA256 })); return token;
}

/** Convert already-standardized first-party feature rows to ORT's float32 batch input.
 * This performs only bounded dtype/layout adaptation, no feature generation or model math. */
export function makeOnnxInput(pack: ParsedSklearnOnnxPack, rows: readonly (readonly number[])[]): { name: string; data: Float32Array; dims: [number, number] } {
  const data = packData(pack), packManifest = data.pack;
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > onnxPackLimits.batch) reject('onnx.batch', 'RESOURCE_LIMIT');
  const width = packManifest.input.featureIds.length, values = new Float32Array(rows.length * width);
  rows.forEach((row, r) => { if (!Array.isArray(row) || row.length !== width) reject('onnx.input.dimensions'); row.forEach((value, c) => { if (typeof value !== 'number' || !Number.isFinite(value)) reject('onnx.input.numeric'); const cast = Math.fround(value); if (!Number.isFinite(cast)) reject('onnx.input.float32Range'); values[r * width + c] = cast; }); });
  return { name: packManifest.input.name, data: values, dims: [rows.length, width] };
}

/** Normalize ORT output shape/value checks only. Bounds and empirical uncertainty remain
 * owned by the admitted source manifest/evaluator and cannot be invented in this adapter. */
export function readOnnxOutput(pack: ParsedSklearnOnnxPack, raw: unknown, batchSize: number): { name: string; values: number[][]; uncertainty: readonly unknown[] } {
  const dataPack = packData(pack); integer(batchSize, 1, onnxPackLimits.batch); const name = dataPack.pack.outputs.name;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) reject('onnx.output.object'); const tensor = (raw as Record<string, unknown>)[name];
  if (!tensor || typeof tensor !== 'object' || Array.isArray(tensor)) reject('onnx.output.tensor');
  // ORT Tensor is a class instance with additional public fields/methods; project only its documented ABI.
  const projected = tensor as { type?: unknown; data?: unknown; dims?: unknown };
  if (projected.type !== 'float32' || !(projected.data instanceof Float32Array) || !Array.isArray(projected.dims)
      || projected.dims.length !== 2 || projected.dims[0] !== batchSize || projected.dims[1] !== dataPack.manifest.outputs.length) reject('onnx.output.shape', 'UNSUPPORTED_MODEL');
  const valuesFlat = Array.from(projected.data); if (valuesFlat.length !== batchSize * dataPack.manifest.outputs.length || valuesFlat.some(value => !Number.isFinite(value))) reject('onnx.output.numeric');
  const values = Array.from({ length: batchSize }, (_, r) => valuesFlat.slice(r * dataPack.manifest.outputs.length, (r + 1) * dataPack.manifest.outputs.length));
  if (values.some(row => row.some((value, c) => value < dataPack.manifest.outputs[c].bounds.min || value > dataPack.manifest.outputs[c].bounds.max))) reject('onnx.output.bounds');
  // Calibration remains untrusted until exact exported artifact parity has separate review.
  return { name, values, uncertainty: dataPack.manifest.outputs.map(() => ({ kind: 'unknown', reasons: ['EXPORTED_ONNX_PARITY_UNREVIEWED'] })) };
}

/** Call the exact injected ONNX Runtime Web WASM session; no tree/linear inference is
 * implemented here. Host supplies the runtime dependency. Results remain tagged as
 * deployment predictions only; scientific admission remains owned by ModelAuthority. */
export async function runSklearnOnnxPackDiagnostic(pack: ParsedSklearnOnnxPack, model: AdmittedModel, artifact: Uint8Array, features: readonly NativeFeatures[],
  runtime: OrtWebRuntime, hashBytes: OnnxBytesHash): Promise<{ status: 'diagnostic-unqualified'; scope: AdmittedModel['scope']; reasons: readonly string[]; deployment: { packId: string; artifactSHA256: string; sourceManifestSHA256: string; runtime: string; version: string; provider: 'wasm' }; values: number[][]; uncertainty: readonly unknown[] }> {
  const dataPack = packData(pack), packManifest = dataPack.pack;
  if (dataPack.model !== model || packManifest.sourceModelSHA256 !== model.sha256) reject('onnx.modelIdentity', 'MODEL_NOT_ADMITTED');
  if (runtime.name !== packManifest.runtime.name || runtime.version !== packManifest.runtime.version || runtime.executionProvider !== packManifest.runtime.executionProvider
      || runtime.capabilityEvidenceSHA256 !== packManifest.exporter.capabilityEvidenceSHA256) reject('onnx.runtimeVersion', 'UNSUPPORTED_MODEL');
  if (!(artifact instanceof Uint8Array) || artifact.byteLength !== packManifest.artifact.bytes) reject('onnx.artifact', 'INTEGRITY_MISMATCH');
  const artifactSnapshot = new Uint8Array(artifact);
  if (await hashBytes(artifactSnapshot) !== packManifest.artifact.sha256) reject('onnx.artifact', 'INTEGRITY_MISMATCH');
  if (!Array.isArray(features) || features.length < 1 || features.length > onnxPackLimits.batch) reject('onnx.batch', 'RESOURCE_LIMIT');
  const rows = features.map(token => featuresData(model, token).values), batch = makeOnnxInput(pack, rows), session = await runtime.InferenceSession.create(artifactSnapshot, { executionProviders: ['wasm'] });
  try {
    const result = await session.run({ [batch.name]: new runtime.Tensor('float32', batch.data, batch.dims) });
    const output = readOnnxOutput(pack, result, rows.length);
    return { status: 'diagnostic-unqualified', scope: model.scope, reasons: ['EXPORTED_ARTIFACT_PARITY_NOT_APPROVED', 'NO_ONNX_MODEL_ADMISSION'], deployment: { packId: packManifest.id, artifactSHA256: packManifest.artifact.sha256,
      sourceManifestSHA256: dataPack.sourceManifestSHA256, runtime: packManifest.runtime.name, version: runtime.version, provider: 'wasm' },
      values: output.values, uncertainty: output.uncertainty };
  } finally { await session.release?.(); }
}
