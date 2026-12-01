import { arr, bounded, canonical, clone, decode, digest, featureContent, finite, freeze, identifier, integer, member, modelLimits, obj, parseManifest, reject, STATIC_TREATMENT, textBytes, txt, uniqueTexts, type ModelManifest } from './manifest.ts';
export type HashText = (text: string) => Promise<string>;
export interface ModelApproval { manifestSHA256: string; coefficientsSHA256: string; receiptSHA256: string; scope: 'synthetic-fixture' | 'independently-observed' }
export interface NativeApprovalPins { models: readonly ModelApproval[]; tables: readonly { sha256: string; rightsSHA256: string }[] }
export interface ValidationReceipt {
  schemaVersion: 1; scope: ModelApproval['scope']; modelContentSHA256: string; coefficientsSHA256: string; featuresSHA256: string; splitSHA256: string; datasetSHA256s: string[]; criteriaSHA256: string;
  splitAudit: { membershipSHA256: string; rows: number; sampleOverlaps: number; chemistryOverlaps: number; prototypeOverlaps: number; duplicateOverlaps: number };
  heldOut: { samples: number; minimumSamples: number; outputs: { id: string; unit: string; mae: number; maximumMAE: number; coverage: number | null; minimumCoverage: number | null }[] };
  equivalence: { fixtureSHA256: string; offlineRuntimeSHA256: string; browsers: { engine: 'chromium' | 'firefox' | 'webkit'; runtimeSHA256: string; cases: number; featureMaxAbsError: number; featureTolerance: number; predictionMaxAbsError: number; predictionTolerance: number; initializationMs: number; inferenceMs: number; peakBytes: number | null }[] };
}
export interface Coefficients { schemaVersion: 1; featuresSHA256: string; outputIds: string[]; weights: number[][]; intercepts: number[] }
export interface AdmittedModel { readonly id: string; readonly version: string; readonly sha256: string; readonly scope: ModelApproval['scope'] }
export interface AdmittedTable { readonly id: string; readonly version: string; readonly sha256: string }
export interface FeatureTable { schemaVersion: 1; id: string; version: string; rightsSHA256: string; fields: { id: string; unit: string }[]; elements: { element: string; values: number[] }[] }
export interface ModelData { readonly manifest: Readonly<ModelManifest>; readonly coefficients: Readonly<Coefficients>; readonly receipt: Readonly<ValidationReceipt>; readonly authority: ModelAuthority; readonly hash: HashText }
const issuedModels = new WeakMap<object, ModelData>(), issuedTables = new WeakMap<object, { authority: ModelAuthority; table: FeatureTable }>();
export function modelData(token: AdmittedModel): ModelData { const data = token && issuedModels.get(token); if (!data) reject('native.model', 'MODEL_NOT_ADMITTED'); return data; }
export function tableData(model: AdmittedModel, token?: AdmittedTable): Readonly<FeatureTable> | undefined {
  const data = modelData(model), expected = data.manifest.features.tableSHA256;
  if (expected === null) { if (token) reject('native.unusedTable'); return undefined; }
  const table = token && issuedTables.get(token); if (!table || table.authority !== data.authority || token!.sha256 !== expected) reject('native.table', 'MODEL_NOT_ADMITTED'); return table.table;
}
export function modelContent(manifest: ModelManifest | Readonly<ModelManifest>): Omit<ModelManifest, 'validationReceiptSHA256'> { const { validationReceiptSHA256: _receipt, ...content } = manifest; return content; }
function parseReceipt(raw: unknown): ValidationReceipt {
  bounded(raw, modelLimits.manifestBytes); const data = obj(raw, ['schemaVersion', 'scope', 'modelContentSHA256', 'coefficientsSHA256', 'featuresSHA256', 'splitSHA256', 'datasetSHA256s', 'criteriaSHA256', 'splitAudit', 'heldOut', 'equivalence']);
  if (data.schemaVersion !== 1) reject('receipt.schemaVersion', 'UNSUPPORTED_MODEL'); member(data.scope, ['synthetic-fixture', 'independently-observed'], 'receipt.scope');
  for (const name of ['modelContentSHA256', 'coefficientsSHA256', 'featuresSHA256', 'splitSHA256', 'criteriaSHA256']) digest(data[name]); uniqueTexts(data.datasetSHA256s, 16); for (const value of data.datasetSHA256s) digest(value);
  const audit = obj(data.splitAudit, ['membershipSHA256', 'rows', 'sampleOverlaps', 'chemistryOverlaps', 'prototypeOverlaps', 'duplicateOverlaps']); digest(audit.membershipSHA256); integer(audit.rows, 4, 10000000); for (const key of ['sampleOverlaps', 'chemistryOverlaps', 'prototypeOverlaps', 'duplicateOverlaps']) if (audit[key] !== 0) reject('receipt.splitOverlap');
  const held = obj(data.heldOut, ['samples', 'minimumSamples', 'outputs']); integer(held.samples, 1, 10000000); integer(held.minimumSamples, 1, 10000000); if (held.samples < held.minimumSamples) reject('receipt.samples'); arr(held.outputs, 1, 8); const ids = new Set<string>();
  for (const raw of held.outputs) { const output = obj(raw, ['id', 'unit', 'mae', 'maximumMAE', 'coverage', 'minimumCoverage']); identifier(output.id); if (ids.has(output.id)) reject('receipt.outputDuplicate'); ids.add(output.id); txt(output.unit, 'receipt.unit'); finite(output.mae); finite(output.maximumMAE); if (output.mae < 0 || output.maximumMAE < 0 || output.mae > output.maximumMAE) reject('receipt.accuracy');
    if (output.coverage === null || output.minimumCoverage === null) { if (output.coverage !== null || output.minimumCoverage !== null) reject('receipt.coverage'); }
    else { finite(output.coverage); finite(output.minimumCoverage); if (output.coverage < output.minimumCoverage || output.coverage > 1 || output.minimumCoverage < 0) reject('receipt.coverage'); }
  }
  const equivalence = obj(data.equivalence, ['fixtureSHA256', 'offlineRuntimeSHA256', 'browsers']); digest(equivalence.fixtureSHA256); digest(equivalence.offlineRuntimeSHA256); arr(equivalence.browsers, 1, 3); const browsers = new Set<string>();
  for (const raw of equivalence.browsers) { const b = obj(raw, ['engine', 'runtimeSHA256', 'cases', 'featureMaxAbsError', 'featureTolerance', 'predictionMaxAbsError', 'predictionTolerance', 'initializationMs', 'inferenceMs', 'peakBytes']); member(b.engine, ['chromium', 'firefox', 'webkit'], 'receipt.browser'); if (browsers.has(b.engine)) reject('receipt.browserDuplicate'); browsers.add(b.engine); digest(b.runtimeSHA256); integer(b.cases, 1, 100000); for (const key of ['featureMaxAbsError', 'featureTolerance', 'predictionMaxAbsError', 'predictionTolerance', 'initializationMs', 'inferenceMs']) { finite(b[key]); if (b[key] < 0) reject('receipt.measurement'); } if ((b.featureMaxAbsError as number) > (b.featureTolerance as number) || (b.predictionMaxAbsError as number) > (b.predictionTolerance as number)) reject('receipt.equivalence'); if (b.peakBytes !== null) integer(b.peakBytes, 1, 1073741824); }
  if (data.scope === 'independently-observed' && browsers.size !== 3) reject('receipt.supportedBrowsers');
  return freeze(clone(raw as ValidationReceipt));
}
/** Native owner supplies reviewed pins and its hash implementation. Neither can originate in model JSON.
 * Parsing/measurement checks are not independent scientific review; exact approved receipt pins are required.
 */
export class ModelAuthority {
  #pins: NativeApprovalPins; #hash: HashText;
  constructor(pins: NativeApprovalPins, hash: HashText) {
    if (typeof hash !== 'function') reject('native.hash'); bounded(pins, 131072); const p = obj(pins, ['models', 'tables']); arr(p.models, 0, 64); arr(p.tables, 0, 16);
    const models = new Set<string>(), tables = new Set<string>();
    for (const raw of p.models) { const pin = obj(raw, ['manifestSHA256', 'coefficientsSHA256', 'receiptSHA256', 'scope']); digest(pin.manifestSHA256); digest(pin.coefficientsSHA256); digest(pin.receiptSHA256); member(pin.scope, ['synthetic-fixture', 'independently-observed'], 'approval.scope'); if (models.has(pin.manifestSHA256)) reject('approval.duplicate'); models.add(pin.manifestSHA256); }
    for (const raw of p.tables) { const pin = obj(raw, ['sha256', 'rightsSHA256']); digest(pin.sha256); digest(pin.rightsSHA256); if (tables.has(pin.sha256)) reject('approval.tableDuplicate'); tables.add(pin.sha256); }
    this.#pins = freeze(clone(pins)); this.#hash = hash;
  }
  async admit(manifestText: string, coefficientText: string, receiptText: string): Promise<AdmittedModel> {
    const manifest = parseManifest(decode(manifestText, modelLimits.manifestBytes)), coefficientsRaw = decode(coefficientText, modelLimits.coefficientBytes), receipt = parseReceipt(decode(receiptText, modelLimits.manifestBytes));
    const sha256 = await this.#hash(manifestText), coefficientsSHA256 = await this.#hash(coefficientText), receiptSHA256 = await this.#hash(receiptText); for (const h of [sha256, coefficientsSHA256, receiptSHA256]) digest(h);
    const pin = this.#pins.models.find(pin => pin.manifestSHA256 === sha256); if (!pin) reject('approval.model', 'MODEL_NOT_ADMITTED');
    if (pin.coefficientsSHA256 !== coefficientsSHA256 || manifest.coefficients.sha256 !== coefficientsSHA256 || pin.receiptSHA256 !== receiptSHA256 || manifest.validationReceiptSHA256 !== receiptSHA256 || receipt.coefficientsSHA256 !== coefficientsSHA256 || receipt.modelContentSHA256 !== await this.#hash(canonical(modelContent(manifest))) || receipt.featuresSHA256 !== manifest.features.sha256 || manifest.features.sha256 !== await this.#hash(canonical(featureContent(manifest.features))) || receipt.splitSHA256 !== manifest.training.split.sha256 || canonical(receipt.datasetSHA256s.slice().sort()) !== canonical(manifest.training.datasets.map(dataset => dataset.sha256).sort())) reject('approval.binding', 'INTEGRITY_MISMATCH');
    if (pin.scope !== receipt.scope || (manifest.purpose === 'synthetic-fixture') !== (receipt.scope === 'synthetic-fixture') || manifest.purpose === 'candidate-prediction' && manifest.training.datasets.some(dataset => dataset.targetKind === 'synthetic-fixture')) reject('approval.scope');
    // The exact reviewed manifest/content/receipt pins above already bind output methods,
    // versions, static treatment and dataset digests. Source IDs alone confer no authority.
    if (manifest.domain.context.thermodynamicTreatment === STATIC_TREATMENT && manifest.training.datasets.some(dataset => dataset.targetKind !== (pin.scope === 'synthetic-fixture' ? 'synthetic-fixture' : 'computed-method-specific'))) reject('approval.staticTargetKind');
    for (const key of ['data', 'coefficients', 'descriptors', 'references'] as const) if (manifest.rights[key] !== 'permitted') reject('rights.' + key, 'MODEL_NOT_ADMITTED');
    if (textBytes(coefficientText, modelLimits.coefficientBytes) !== manifest.coefficients.bytes) reject('coefficients.bytes', 'INTEGRITY_MISMATCH');
    if (receipt.splitAudit.rows !== Object.values(manifest.training.split.partitions).reduce((sum, part) => sum + part.count, 0) || receipt.heldOut.samples !== manifest.training.split.partitions.evaluation.count) reject('receipt.partitionCounts');
    const coefficients = obj(coefficientsRaw, ['schemaVersion', 'featuresSHA256', 'outputIds', 'weights', 'intercepts']); if (coefficients.schemaVersion !== 1 || coefficients.featuresSHA256 !== manifest.features.sha256 || canonical(coefficients.outputIds) !== canonical(manifest.outputs.map(output => output.id))) reject('coefficients.shape');
    arr(coefficients.weights, manifest.outputs.length, manifest.outputs.length); arr(coefficients.intercepts, manifest.outputs.length, manifest.outputs.length);
    for (const row of coefficients.weights) { arr(row, manifest.features.specs.length, manifest.features.specs.length); for (const value of row) finite(value); } for (const value of coefficients.intercepts) finite(value);
    if (receipt.heldOut.outputs.length !== manifest.outputs.length) reject('receipt.outputs');
    for (const output of manifest.outputs) { const actual = receipt.heldOut.outputs.find(item => item.id === output.id); if (!actual || actual.unit !== output.unit || output.uncertainty.kind === 'empirical-interval' && (actual.coverage === null || actual.minimumCoverage === null || actual.coverage < output.uncertainty.coverage || output.uncertainty.calibrationSHA256 !== manifest.training.split.partitions.calibration.sha256)) reject('receipt.outputBinding'); }
    const token = freeze({ id: manifest.id, version: manifest.version, sha256, scope: pin.scope }); issuedModels.set(token, { authority: this, hash: this.#hash, manifest, coefficients: freeze(clone(coefficientsRaw as Coefficients)), receipt }); return token;
  }
  async admitTable(text: string): Promise<AdmittedTable> {
    const raw = decode(text, modelLimits.tableBytes), data = obj(raw, ['schemaVersion', 'id', 'version', 'rightsSHA256', 'fields', 'elements']); if (data.schemaVersion !== 1) reject('table.schemaVersion', 'UNSUPPORTED_MODEL'); identifier(data.id); txt(data.version, 'table.version'); digest(data.rightsSHA256);
    const sha256 = await this.#hash(text); digest(sha256); const pin = this.#pins.tables.find(pin => pin.sha256 === sha256 && pin.rightsSHA256 === data.rightsSHA256); if (!pin) reject('approval.table', 'MODEL_NOT_ADMITTED');
    arr(data.fields, 1, modelLimits.tableFields); const fields = new Set<string>(); for (const raw of data.fields) { const f = obj(raw, ['id', 'unit']); identifier(f.id); txt(f.unit, 'table.unit', 64); if (fields.has(f.id)) reject('table.fieldDuplicate'); fields.add(f.id); }
    arr(data.elements, 1, modelLimits.elements); const elements = new Set<string>(); for (const raw of data.elements) { const e = obj(raw, ['element', 'values']); if (typeof e.element !== 'string' || !/^[A-Z][a-z]?$/.test(e.element) || elements.has(e.element)) reject('table.element'); elements.add(e.element); arr(e.values, data.fields.length, data.fields.length); for (const value of e.values) finite(value); }
    const token = freeze({ id: data.id, version: data.version, sha256 }); issuedTables.set(token, { authority: this, table: freeze(clone(raw as FeatureTable)) }); return token;
  }
}
