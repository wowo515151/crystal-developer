import { ModelAuthority, modelContent, type Coefficients, type HashText, type ModelApproval, type ModelApprovalV2, type NativeApprovalPins } from '../../packages/models/src/admission.ts';
import { compositionDescriptorNames, compositionDescriptorProfileSHA256 } from '../../packages/models/src/composition-descriptors.ts';
import { canonical, featureContent, type AnyModelManifest } from '../../packages/models/src/manifest.ts';
import { clone, fixture, makeStaticFixture, staticCandidate } from '../models/fixtures.ts';
import { v2Fixture } from '../models/v2-fixtures.ts';
import { nativeFixture } from '../models-rbf/fixtures.ts';

export function bridgeFeatures(manifest: AnyModelManifest, withTemperature = false): void {
  manifest.features.tableSHA256 = null;
  manifest.features.compositionProfileSHA256 = compositionDescriptorProfileSHA256;
  manifest.features.specs = compositionDescriptorNames.map(field => ({ id: 'descriptor:' + field, kind: 'composition_descriptor', field, unit: '1' }));
  manifest.features.means = compositionDescriptorNames.map((_name, i) => i / 4);
  manifest.features.scales = compositionDescriptorNames.map((_name, i) => 1 + i / 4);
  manifest.domain.featureBounds = compositionDescriptorNames.map(() => ({ min: 0, max: 118 }));
  manifest.domain.elements = ['H', 'C', 'O', 'Na', 'Cl', 'Og'];
  if (withTemperature) {
    manifest.features.specs.push({ id: 'feature:temperature', kind: 'condition', field: 'temperatureK', unit: 'K' });
    manifest.features.means.push(300); manifest.features.scales.push(10); manifest.domain.featureBounds.push({ min: 290, max: 310 });
    delete manifest.domain.context.thermodynamicTreatment; manifest.domain.conditionBounds.temperatureK = { min: 290, max: 310 };
  }
}
/** Invented coefficients and owner pins exercise software authority only. */
export async function bridgeFixture(hash: HashText, version: 1 | 2 = 1,
  mutate: (manifest: AnyModelManifest, coefficients: Coefficients) => void = () => {}) {
  const old = version === 1 ? await fixture(hash, (m, _r, c) => makeStaticFixture(m, c)) : await v2Fixture(hash);
  const manifest: AnyModelManifest = clone(old.manifest), receipt = clone(old.receipt), coefficients = clone(old.coefficients);
  bridgeFeatures(manifest); coefficients.weights = [Array(13).fill(0)]; coefficients.weights[0][7] = 0.1; coefficients.intercepts = [10];
  mutate(manifest, coefficients);
  manifest.features.sha256 = await hash(canonical(featureContent(manifest.features))); coefficients.featuresSHA256 = manifest.features.sha256;
  const coefficientText = JSON.stringify(coefficients); manifest.coefficients = { sha256: await hash(coefficientText), bytes: new TextEncoder().encode(coefficientText).length };
  receipt.modelContentSHA256 = await hash(canonical(modelContent(manifest))); receipt.coefficientsSHA256 = manifest.coefficients.sha256; receipt.featuresSHA256 = manifest.features.sha256;
  const receiptText = JSON.stringify(receipt); manifest.validationReceiptSHA256 = await hash(receiptText); const manifestText = JSON.stringify(manifest);
  const pin = clone(old.pins.models[0]) as ModelApproval | ModelApprovalV2;
  pin.manifestSHA256 = await hash(manifestText); pin.coefficientsSHA256 = manifest.coefficients.sha256; pin.receiptSHA256 = manifest.validationReceiptSHA256;
  const pins: NativeApprovalPins = { models: [pin], tables: [] }, authority = new ModelAuthority(pins, hash);
  return { manifest, coefficients, receipt, pins, manifestText, coefficientText, receiptText, authority, admit: () => authority.admit(manifestText, coefficientText, receiptText) };
}
export async function bridgeRbfFixture(hash: HashText) {
  const old = await nativeFixture(hash, 1, (manifest, coefficients) => {
    // Keep static treatment; the numerical envelope is still a fictional source declaration.
    manifest.domain.conditionBounds = {}; manifest.domain.context.thermodynamicTreatment = 'static-electronic-calculation-no-temperature-model';
    bridgeFeatures(manifest); const input = coefficients.model.input;
    input.dimensions = 13; input.means = clone(manifest.features.means); input.scales = clone(manifest.features.scales); input.supportBounds = clone(manifest.domain.featureBounds);
    coefficients.model.kernel.centres = [Array(13).fill(0), Array(13).fill(1)];
  });
  // The reusable table-based RBF fixture supplies a table; this bridge has no table
  // coordinates, so remove that fixture-only dependency and bind the final artifact.
  const manifest = clone(old.manifest), coefficients = clone(old.coefficients), receipt = clone(old.receipt);
  manifest.features.tableSHA256 = null; manifest.features.sha256 = await hash(canonical(featureContent(manifest.features))); coefficients.featuresSHA256 = manifest.features.sha256;
  const coefficientText = JSON.stringify(coefficients); manifest.coefficients = { sha256: await hash(coefficientText), bytes: new TextEncoder().encode(coefficientText).length };
  receipt.modelContentSHA256 = await hash(canonical(modelContent(manifest))); receipt.featuresSHA256 = manifest.features.sha256; receipt.coefficientsSHA256 = manifest.coefficients.sha256;
  const receiptText = JSON.stringify(receipt); manifest.validationReceiptSHA256 = await hash(receiptText); const manifestText = JSON.stringify(manifest);
  const pins: NativeApprovalPins = { models: [{ manifestSHA256: await hash(manifestText), coefficientsSHA256: manifest.coefficients.sha256, receiptSHA256: manifest.validationReceiptSHA256, scope: 'synthetic-fixture' }], tables: [] }, authority = new ModelAuthority(pins, hash);
  return { manifest, coefficients, receipt, manifestText, coefficientText, receiptText, pins, authority, admit: () => authority.admit(manifestText, coefficientText, receiptText) };
}
export function bridgeCandidate(projection: { basis: unknown; basisStatus: unknown; elements: unknown }) {
  const input = staticCandidate();
  return { ...input, composition: { ...input.composition, id: 'composition:synthetic-descriptor-bridge', formulaLabel: 'Synthetic explicit composition descriptor fixture', ...clone(projection) } };
}
