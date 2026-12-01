import { ModelAuthority, modelContent, type FeatureTable, type HashText, type ModelApproval, type ModelApprovalV2, type NativeApprovalPins } from '../../packages/models/src/admission.ts';
import { canonical, featureContent, type AnyModelManifest } from '../../packages/models/src/manifest.ts';
import { nativeRbfFormat, type NativeRbfCoefficients } from '../../packages/models/src/native-rbf.ts';
import { rbfFormat, rbfObjective, rbfSelection, type NumericalRbfModel } from '../../packages/models/src/rbf.ts';
import { clone, fixture } from '../models/fixtures.ts';
import { v2Fixture } from '../models/v2-fixtures.ts';

export function numericalModel(dimensions: 1 | 2 = 2): NumericalRbfModel {
  return { schemaVersion: 1, format: rbfFormat, scope: 'synthetic-numerical-foundation', descriptorSemantics: 'unassigned-vector-no-physical-domain',
    input: { dimensions, means: dimensions === 2 ? [2, 300] : [2], scales: dimensions === 2 ? [2, 10] : [2], supportBounds: [{ min: 2, max: 6 }, { min: 290, max: 310 }].slice(0, dimensions) },
    kernel: { width: 1, centres: [Array(dimensions).fill(0), [2, 1].slice(0, dimensions)], selection: rbfSelection },
    affine: { means: [0.25, 0.5], scales: [0.5, 0.25], weights: [2, -0.3], intercept: 10 }, output: { dimensions: 1, unit: 'unassigned', minimum: 0.001, maximum: 100 },
    training: { rows: 4, uniqueVectors: 4, requestedLandmarks: 2, vectorSHA256: 'a'.repeat(64), fittingSHA256: 'b'.repeat(64), regularization: 0.1, baseline: 10, objective: rbfObjective, objectiveValue: 0, relativeResidual: 0 } };
}
/** Repinning occurs only in synthetic tests, simulating an owner-reviewed exact artifact. */
export async function nativeFixture(hash: HashText, version: 1 | 2 = 1,
  mutate: (manifest: AnyModelManifest, coefficients: NativeRbfCoefficients, table: FeatureTable) => void = () => {}, source?: NumericalRbfModel) {
  const old = version === 1 ? await fixture(hash) : await v2Fixture(hash), manifest: AnyModelManifest = clone(old.manifest), receipt = clone(old.receipt);
  manifest.format = nativeRbfFormat;
  const coefficients: NativeRbfCoefficients = { schemaVersion: 1, format: nativeRbfFormat, featuresSHA256: manifest.features.sha256,
    outputIds: [manifest.outputs[0].id], sourceModelSHA256: 'c'.repeat(64), model: clone(source ?? numericalModel(version === 1 ? 2 : 1)) };
  const table = JSON.parse(old.tableText) as FeatureTable; mutate(manifest, coefficients, table);
  const tableText = JSON.stringify(table); manifest.features.tableSHA256 = await hash(tableText);
  manifest.features.sha256 = await hash(canonical(featureContent(manifest.features))); coefficients.featuresSHA256 = manifest.features.sha256;
  coefficients.sourceModelSHA256 = await hash(canonical(coefficients.model));
  const coefficientText = JSON.stringify(coefficients); manifest.coefficients = { sha256: await hash(coefficientText), bytes: new TextEncoder().encode(coefficientText).length };
  receipt.modelContentSHA256 = await hash(canonical(modelContent(manifest))); receipt.coefficientsSHA256 = manifest.coefficients.sha256; receipt.featuresSHA256 = manifest.features.sha256;
  const receiptText = JSON.stringify(receipt); manifest.validationReceiptSHA256 = await hash(receiptText); const manifestText = JSON.stringify(manifest);
  const pin = clone(old.pins.models[0]) as ModelApproval | ModelApprovalV2;
  pin.manifestSHA256 = await hash(manifestText); pin.coefficientsSHA256 = manifest.coefficients.sha256; pin.receiptSHA256 = manifest.validationReceiptSHA256;
  const pins: NativeApprovalPins = { models: [pin], tables: [{ sha256: await hash(tableText), rightsSHA256: table.rightsSHA256 }] }, authority = new ModelAuthority(pins, hash);
  return { manifest, receipt, coefficients, manifestText, coefficientText, receiptText, tableText, pins, authority,
    admit: () => authority.admit(manifestText, coefficientText, receiptText) };
}
