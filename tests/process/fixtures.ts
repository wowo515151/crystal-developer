import type { NativeProductSpec, NativeRecipe, NativeProcessStep, ProcessEvidence, ProcessContext, ProcessFraction, ProcessProductState, ProcessContracts, FractionRole, QuantityInterval } from '../../packages/core/src/process.ts';
import { conditionalFractionBasis } from '../../packages/core/src/process.ts';
import type { NativeReaction } from '../../packages/core/src/reaction.ts';
import { material, reaction } from '../reactions/fixtures.ts';

/** Deliberately synthetic metadata, not a synthesis procedure or real equipment capability. */
type KnownProcessEvidence = Exclude<ProcessEvidence, { readonly status: 'unknown' }>;
export const processEvidence: KnownProcessEvidence = {
  status: 'supported-model', references: ['fixture:process-source'], limitations: ['Synthetic conformance metadata only'],
  provenance: { origin: 'synthetic_fixture', extraction: 'direct_record', review: 'independently_tested', phaseMatch: 'exact',
    sources: [{ id: 'fixture:process-source', url: 'https://example.invalid/process-fixture', originalRecord: 'Hand-authored algebra and metadata fixture', snapshotVersion: '1', snapshotHash: '0'.repeat(64), license: 'CC0-1.0', retrievedAt: '2026-11-30T12:00:00Z' }],
    methodId: 'fixture:process-metadata', methodVersion: '1', inputIds: [], limitations: ['Not measured material, experimental process or operational advice'] },
};
export const unknown = { status: 'unknown' as const, reasons: ['Not supplied in synthetic fixture'] };
export const known = <T>(value: T) => ({ status: 'known' as const, value });
export const kg = (value: number, basis = 'offered-batch') => ({ value, unit: 'kg', basis });
export const capacity: QuantityInterval = { lower: kg(0.1), upper: kg(10) };
export function processFraction(role: FractionRole, value = '1'): Mutable<ProcessFraction> { return { status: 'known', value, basis: conditionalFractionBasis[role], evidence: clone(processEvidence) }; }
export function fixtureReaction(): NativeReaction { return reaction([material('fixture:hydrogen', { H: '2' }, '1', { phaseId: 'phase:hydrogen' }), material('fixture:oxygen', { O: '1' }, '1', { phaseId: 'phase:oxygen' })], [material('fixture:product', { H: '2', O: '1' }, '1', { phaseId: 'phase:product' })], { id: 'reaction:process-fixture', phaseSpecificity: 'explicit' }); }
export function productState(id: string, speciesId: string, phaseId: string, form = 'powder'): Mutable<ProcessProductState> {
  return { id, speciesId, identity: known({ compositionId: 'composition:' + speciesId, phaseId }), form: known(form), grade: known('fixture-grade'), dimensions: known([]), purity: processFraction('purity'), propertyConditions: { temperature: { value: 300, unit: 'K' } }, evidence: clone(processEvidence) };
}
export function processStep(): Mutable<NativeProcessStep> {
  return { id: 'step:conversion', operation: 'chemical-conversion', inputs: [{ stateId: 'state:hydrogen', amount: known(kg(1, 'fixture:hydrogen')) }, { stateId: 'state:oxygen', amount: known(kg(1, 'fixture:oxygen')) }],
    outputs: [{ stateId: 'state:product', amount: known(kg(1, 'accepted-product')) }], reactionId: 'reaction:process-fixture', reservoirSpeciesIds: [], equipment: { classId: 'fixture:equipment', capacity: known(capacity) }, batchLoad: known(kg(2)),
    conditions: { temperature: { lower: { value: 300, unit: 'K', basis: 'absolute-temperature' }, upper: { value: 310, unit: 'K', basis: 'absolute-temperature' } }, pressure: { lower: { value: 100, unit: 'kPa', basis: 'absolute-pressure' }, upper: { value: 110, unit: 'kPa', basis: 'absolute-pressure' } }, atmosphere: known('fixture:atmosphere') },
    elapsedSeconds: known(60), activeLaborSeconds: known(10), resources: [], fractions: { conversion: processFraction('conversion'), recovery: processFraction('recovery'), acceptance: processFraction('acceptance'), purity: processFraction('purity') }, compatibility: { status: 'supported', evidence: clone(processEvidence), limitations: ['Finite synthetic compatibility profile'] } };
}
export function processRecipe(): Mutable<NativeRecipe> {
  return { id: 'recipe:synthetic', states: [productState('state:hydrogen', 'fixture:hydrogen', 'phase:hydrogen'), productState('state:oxygen', 'fixture:oxygen', 'phase:oxygen'), productState('state:product', 'fixture:product', 'phase:product')], inputs: ['state:hydrogen', 'state:oxygen'], outputs: ['state:product'], steps: [processStep()], evidence: clone(processEvidence) };
}
export function productSpec(): Mutable<NativeProductSpec> { return { id: 'product:synthetic', target: { compositionId: 'composition:fixture:product', phaseId: 'phase:product', phaseMatchPolicy: 'exact' }, form: known('powder'), grade: known('fixture-grade'), dimensions: [], minimumPurity: '0.99', acceptedQuantity: known(kg(1, 'accepted-product')), propertyConditions: { temperature: { value: 300, unit: 'K' } } }; }
export function processContext(): ProcessContext { return { reactionRecords: new Map([['reaction:process-fixture', fixtureReaction()]]), equipment: known([{ classId: 'fixture:equipment', capacity: known(capacity), temperature: { lower: { value: 250, unit: 'K', basis: 'absolute-temperature' }, upper: { value: 400, unit: 'K', basis: 'absolute-temperature' } }, pressure: { lower: { value: 0, unit: 'Pa', basis: 'absolute-pressure' }, upper: { value: 200000, unit: 'Pa', basis: 'absolute-pressure' } }, atmospheres: known(['fixture:atmosphere']), evidence: processEvidence }]) }; }
type Mutable<T> = T extends readonly (infer I)[] ? Mutable<I>[] : T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T;
export const clone = <T>(value: T): Mutable<T> => JSON.parse(JSON.stringify(value)) as Mutable<T>;
export function assertProcessFixtureContracts(contracts: ProcessContracts): void { if (!contracts.validateProvenance(processEvidence.provenance)) throw new Error('Synthetic provenance fixture rejected'); }
