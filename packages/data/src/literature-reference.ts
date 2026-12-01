import type { Composition, JsonRecord, Phase, Provenance, SourceRef, Specimen } from '../../contracts/generated/dtos.js';
import { inspectJson } from '../../contracts/src/json.ts';
import { normalizeComposition, type CompositionContracts } from '../../core/src/composition.ts';
import type { RationalArithmetic } from '../../core/src/rational.ts';
import { validateReaction, type NativeReaction } from '../../core/src/reaction.ts';
import { validateProcessRecipe, validateProductSpec, assessRecipeProduct, type NativeRecipe, type NativeProductSpec, type ProcessContext, type ProcessContracts, type ProcessProductState } from '../../core/src/process.ts';
import { validatePropertyRecord, type PropertyRecord, type PropertyValidators } from '../../core/src/properties.ts';
import facts from '../../../literature-pipeline/facts.json' with { type: 'json' };
import sourceSpecification from '../../../literature-pipeline/sources.json' with { type: 'json' };

export interface AdoptedLiteraturePin {
  readonly schema: 1; readonly state: 'adopted'; readonly id: string;
  readonly source: { readonly url: string; readonly doi: string; readonly sha256: string; readonly bytes: number; readonly retrievedAt: string };
  readonly facts: { readonly sha256: string };
}
export interface LiteratureContracts extends CompositionContracts, PropertyValidators {
  validatePhase(value: unknown): boolean; validateSpecimen(value: unknown): boolean;
}
export interface LiteratureReferenceRecord {
  readonly schema: 1; readonly id: string; readonly kind: 'literature-reference-study'; readonly content: 'real';
  readonly sourceLabel: 'HP1' | 'HP2'; readonly sourceFactSet: string; readonly sourceSnapshotSHA256: string; readonly factsSHA256: string;
  readonly specimenId: string; readonly phaseId: string; readonly compositionId: string; readonly densityRecordId: string;
  readonly historyIds: readonly string[]; readonly reported: JsonRecord; readonly provenance: Provenance;
}
export interface NativeLiteratureReference {
  readonly record: LiteratureReferenceRecord;
  readonly targetId: string; readonly desiredProduct: NativeProductSpec;
  readonly reaction: NativeReaction; readonly recipe: NativeRecipe; readonly context: ProcessContext;
  readonly assessment: ReturnType<typeof assessRecipeProduct>;
  readonly summary: JsonRecord;
}
export interface LiteratureDataset {
  readonly source: SourceRef; readonly compositions: readonly Composition[]; readonly phases: readonly Phase[];
  readonly specimens: readonly Specimen[]; readonly properties: readonly PropertyRecord[]; readonly recipes: readonly LiteratureReferenceRecord[];
}
export class LiteratureReferenceError extends Error {
  readonly code = 'DATA_CORRUPT';
  constructor(message: string) { super(message); this.name = 'LiteratureReferenceError'; }
}
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
function freeze<T>(value: T): T { if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); } return value; }
function fail(message: string): never { throw new LiteratureReferenceError(message); }
function canonical(value: unknown): string { if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'; if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical((value as Record<string, unknown>)[key])).join(',') + '}'; return JSON.stringify(value) as string; }
function json(value: unknown): JsonRecord { inspectJson(value, { maxBytes: 65536, maxDepth: 48, maxNodes: 20000 }); return copy(value) as JsonRecord; }
function pinSource(pin: AdoptedLiteraturePin): SourceRef {
  inspectJson(pin, { maxBytes: 65536, maxDepth: 16, maxNodes: 4096 });
  const retrievedAt = pin.source.retrievedAt;
  if (pin.schema !== 1 || pin.state !== 'adopted' || pin.id !== sourceSpecification.id || pin.source.url !== sourceSpecification.pdfURL
    || pin.source.doi !== sourceSpecification.doi || !/^[a-f0-9]{64}$/.test(pin.source.sha256) || !/^[a-f0-9]{64}$/.test(pin.facts.sha256)
    || !Number.isSafeInteger(pin.source.bytes) || pin.source.bytes < 1024 || pin.source.bytes > sourceSpecification.acquisition.maximumBytes
    || typeof retrievedAt !== 'string' || !Number.isFinite(Date.parse(retrievedAt))) fail('An exact adopted literature source pin is required');
  return { id: sourceSpecification.id, url: pin.source.url, doi: pin.source.doi, originalRecord: 'Named HP1/HP2 specimens; Table 1 and Sections 2/3',
    snapshotVersion: 'pdf-sha256:' + pin.source.sha256, snapshotHash: pin.source.sha256,
    license: sourceSpecification.license, retrievedAt };
}
function provenance(source: SourceRef, method: string, phaseMatch: Provenance['phaseMatch'], extraction: Provenance['extraction'] = 'direct_record'): Provenance {
  return { origin: 'experimental', extraction, review: 'reviewed_source', phaseMatch, sources: [copy(source)], methodId: method, methodVersion: '1',
    inputIds: extraction === 'derived' ? [source.id] : [], limitations: ['Source-reported literature specimen only; no independent experimental reproduction or JARVIS identity transfer.',
      'Reported phase identity is separate from chemical purity, conversion, recovery and acceptance.'] };
}
function unknown(reason: string) { return { status: 'unknown' as const, reasons: [reason] }; }
function known<T>(value: T) { return { status: 'known' as const, value }; }

/** Deterministic factual normalization; only the separately adopted pin is accepted. */
export function buildLiteratureDataset(pin: AdoptedLiteraturePin, contracts: LiteratureContracts, createArithmetic: () => RationalArithmetic): LiteratureDataset {
  const source = pinSource(pin), nominal = provenance(source, 'literature:ma14247674:nominal-formula', 'unresolved', 'derived');
  const makeComposition = (name: string, formulaLabel: string, amounts: Composition['elements']) => normalizeComposition({ id: 'literature:ma14247674:composition:' + name,
    kind: 'composition', formulaLabel, basis: 'nominal formula unit', basisStatus: 'exact', elements: amounts, provenance: nominal }, contracts, createArithmetic());
  const compositions = [makeComposition('mgo', 'MgO', [{ element: 'Mg', amount: '1' }, { element: 'O', amount: '1' }]),
    makeComposition('alpha-alumina', 'Al2O3', [{ element: 'Al', amount: '2' }, { element: 'O', amount: '3' }]),
    makeComposition('spinel', 'MgAl2O4', [{ element: 'Mg', amount: '1' }, { element: 'Al', amount: '2' }, { element: 'O', amount: '4' }])];
  const phases: Phase[] = [], specimens: Specimen[] = [], properties: PropertyRecord[] = [], recipes: LiteratureReferenceRecord[] = [];
  for (const sample of facts.samples) {
    if (sample.sourceLabel !== 'HP1' && sample.sourceLabel !== 'HP2') fail('Only reviewed HP1 and HP2 references are supported');
    const p = provenance(source, 'literature:ma14247674:xrpd-rietveld', 'exact');
    const phase: Phase = { id: sample.phaseId, kind: 'phase', compositionId: compositions[2].id, formulaLabel: 'MgAl2O4', structureIds: [],
      label: 'Source-reported spinel in ' + sample.sourceLabel + '; XRPD/Rietveld, not a JARVIS structure', provenance: p };
    const specimen: Specimen = { id: sample.id, kind: 'specimen', phaseId: sample.phaseId, form: 'ceramic-body', processingHistoryIds: [...sample.historyIds],
      conditions: { sourceLabel: sample.sourceLabel, reportedForm: sample.reportedForm, chemicalPurity: unknown('Not reported; XRD phase purity is not chemical assay.'),
        sourceSpecimenMass: sample.reportedSpecimenMass, sourceTableHeight: sample.reportedSpecimenHeight,
        measurementTemperature: unknown('Not reported for the density measurement.'), measurementPressure: unknown('Not reported for the density measurement.') }, provenance: p };
    if (!contracts.validatePhase(phase) || !contracts.validateSpecimen(specimen)) fail('Literature identity failed its existing generated schema');
    const densityRecordId = 'literature:ma14247674:density:' + sample.sourceLabel.toLowerCase();
    const property = validatePropertyRecord({ id: densityRecordId, subject: { kind: 'specimen', id: specimen.id }, propertyId: 'density', unit: 'g/cm3',
      conditions: { form: 'ceramic-body', measurementMethod: 'Archimedes' }, method: { id: 'literature:ma14247674:archimedes', version: '1' },
      value: { kind: 'scalar', value: known(Number(sample.reportedBulkDensity.value)) }, uncertainty: { kind: 'unknown', reasons: ['No measurement uncertainty was reported.'] },
      provenance: provenance(source, 'literature:ma14247674:archimedes', 'exact'), applicability: { requiredConditions: ['temperature', 'pressure', 'form'],
        limitations: ['Density measurement temperature and pressure are not supplied. No implicit room-temperature or ambient-pressure value is inserted.',
          'Relative-density statements conflict with other reported quantities; this record retains Table 1 bulk density without repair.'] } }, contracts);
    const reference: LiteratureReferenceRecord = { schema: 1, id: 'literature:ma14247674:reference:' + sample.sourceLabel.toLowerCase(), kind: 'literature-reference-study', content: 'real',
      sourceLabel: sample.sourceLabel, sourceFactSet: facts.id, sourceSnapshotSHA256: source.snapshotHash, factsSHA256: pin.facts.sha256,
      specimenId: specimen.id, phaseId: phase.id, compositionId: compositions[2].id, densityRecordId, historyIds: [...sample.historyIds],
      reported: json({ sample, startingMaterials: facts.startingMaterials, nominalReaction: facts.nominalReaction, sharedProcess: facts.sharedProcess,
        phaseIdentification: facts.phaseIdentification, discrepancies: facts.discrepancies, unknowns: facts.unknowns }), provenance: p };
    phases.push(phase); specimens.push(specimen); properties.push(property); recipes.push(reference);
  }
  return freeze({ source, compositions, phases, specimens, properties, recipes });
}

/** Full record equality binds wire facts to the reviewed normalization; no DTO flag issues authority. */
export function readLiteratureReference(raw: unknown, pin: AdoptedLiteraturePin, contracts: LiteratureContracts, createArithmetic: () => RationalArithmetic,
  checkpoint: (stage: 'factual-record-binding' | 'nominal-reaction' | 'partial-process-recipe' | 'desired-product' | 'process-assessment' | 'reference-summary') => void = () => {}): NativeLiteratureReference {
  checkpoint('factual-record-binding');
  inspectJson(raw, { maxBytes: 65536, maxDepth: 48, maxNodes: 20000 });
  const dataset = buildLiteratureDataset(pin, contracts, createArithmetic), candidate = raw as Partial<LiteratureReferenceRecord>;
  const reference = dataset.recipes.find(value => value.id === candidate.id);
  if (!reference || canonical(raw) !== canonical(reference)) fail('Literature reference differs from the reviewed source facts, identities or pin');
  const sample = facts.samples.find(value => value.sourceLabel === reference.sourceLabel)!;
  const source = dataset.source, processProvenance = provenance(source, 'literature:ma14247674:reported-reactive-hotpress', 'exact');
  const experimental = { status: 'experimental' as const, references: [source.id, reference.id], provenance: processProvenance,
    limitations: ['Reported phase-producing treatment for this named specimen only; quantity, yield, purity and capacity are not established.'] };
  const species = dataset.compositions.map((composition, index) => ({ speciesId: 'literature:ma14247674:species:' + ['mgo', 'alpha-alumina', reference.sourceLabel.toLowerCase() + '-spinel'][index],
    composition, state: { status: 'known' as const, value: 'solid' as const }, charge: { status: 'known' as const, value: '0' },
    ...(index === 2 ? { phaseId: reference.phaseId } : {}), role: 'material' as const }));
  const reaction: NativeReaction = { id: reference.id + ':nominal-reaction', basis: 'nominal formula-entity reaction',
    reactants: species.slice(0, 2).map(value => ({ kind: 'material' as const, species: value, coefficient: '1' })), products: [{ kind: 'material', species: species[2], coefficient: '1' }],
    direction: 'forward', reverse: { status: 'not-authorized' }, phaseSpecificity: 'unresolved',
    conditions: { id: reference.id + ':reported-chamber-conditions', atmosphere: 'vacuum',
      temperature: { lower: { value: 1450, unit: 'degC', basis: 'reported hot-press temperature' }, upper: { value: 1450, unit: 'degC', basis: 'reported hot-press temperature' } },
      pressure: { lower: { value: 20, unit: 'Pa', basis: 'chamber gas pressure' }, upper: { value: 20, unit: 'Pa', basis: 'chamber gas pressure' } },
      limitations: ['Applied uniaxial pressure is separately reported as 30 MPa and is not the chamber gas pressure.', 'Nominal neutral formula entities and exact coefficients do not prove conversion, phase feasibility, measured charge state or isolated yield.'] },
    evidence: { references: [source.id, reference.id], provenance: provenance(source, 'literature:ma14247674:nominal-reaction', 'unresolved', 'derived') } };
  checkpoint('nominal-reaction');
  const balanced = validateReaction(reaction, contracts, createArithmetic());
  if (!balanced.record || balanced.status !== 'nominal-exact') fail('Reviewed nominal oxide reaction did not independently balance');
  const states: ProcessProductState[] = species.map((value, index) => ({ id: reference.id + ':state:' + index, speciesId: value.speciesId,
    identity: index === 2 ? known({ compositionId: value.composition.id, phaseId: reference.phaseId }) : known({ compositionId: value.composition.id }),
    form: known(index === 2 ? 'ceramic-body' : 'powder'), grade: unknown('No measured grade specification supplied.'), dimensions: unknown('No complete dimension envelope supplied.'),
    purity: unknown('Supplier purity basis or final chemical assay is not established.'), propertyConditions: {},
    evidence: index === 2 ? experimental : unknown('Source names nominal powders; phase/assay qualification of an actual charged lot is not established.') }));
  const pc: ProcessContracts = { validateProvenance: contracts.validateProvenance, validateReaction: value => validateReaction(value, contracts, createArithmetic()) };
  checkpoint('partial-process-recipe');
  const recipe = validateProcessRecipe({ id: reference.id + ':nominal-hotpress-boundary', states, inputs: states.slice(0, 2).map(value => value.id), outputs: [states[2].id],
    steps: [{ id: reference.id + ':hotpress-step', operation: 'chemical-conversion', inputs: states.slice(0, 2).map(value => ({ stateId: value.id, amount: unknown('Actual charged quantity is not reported.') })),
      outputs: [{ stateId: states[2].id, amount: unknown('Final specimen mass does not establish total recovered or accepted output.') }], reactionId: reaction.id, reservoirSpeciesIds: [],
      equipment: { classId: 'equipment:literature-reactive-hotpress', capacity: unknown('Equipment load/capacity is not reported.') }, batchLoad: unknown('Initial batch mass is not reported.'),
      conditions: { temperature: reaction.conditions.temperature, pressure: reaction.conditions.pressure, atmosphere: known('vacuum') },
      elapsedSeconds: unknown('Only dwell is reported; ramp/free-cooling durations are not known.'), activeLaborSeconds: unknown('Not reported.'),
      resources: [{ id: reference.id + ':hotpress-energy', kind: 'energy', amount: unknown('Not reported.'), evidence: unknown('No resource consumption evidence.') }],
      fractions: { conversion: unknown('Not reported.'), recovery: unknown('Not reported.'), acceptance: unknown('Not reported.'), purity: unknown('Phase identification does not establish chemical purity.') },
      compatibility: { status: 'supported', evidence: experimental, limitations: ['Reported reference treatment only. Preceding milling/activation remain separate history facts, not a fabricated complete flow.', 'Applied uniaxial pressure requirement is 30 MPa; capacity/operating qualification is not inferred.'] } }], evidence: experimental }, pc);
  checkpoint('desired-product');
  const desiredProduct = validateProductSpec({ id: reference.id + ':desired-product', target: { compositionId: reference.compositionId, phaseId: reference.phaseId, phaseMatchPolicy: 'exact' },
    form: known('ceramic-body'), grade: unknown('No requested grade selected.'), dimensions: [], minimumPurity: '0',
    acceptedQuantity: unknown('An explicit subsequent planning request must choose its desired mass.'), propertyConditions: {} });
  const context: ProcessContext = { equipment: unknown('No independently qualified equipment envelope or capacity supplied.'), reactionRecords: new Map([[reaction.id, balanced.record]]) };
  checkpoint('process-assessment');
  const assessment = assessRecipeProduct(recipe, desiredProduct, states[2].id, context, pc);
  if (assessment.checks.productQuality.status === 'pass' || assessment.checks.capacity.status === 'pass' || assessment.checks.acceptedQuantity.status === 'pass') fail('Incomplete literature reference cannot establish quantified product/capacity acceptance');
  const targetId = reference.id + ':desired-target';
  checkpoint('reference-summary');
  const summary = json({ id: reference.id, kind: reference.kind, sourceLabel: reference.sourceLabel, specimenId: reference.specimenId, phaseId: reference.phaseId,
    compositionId: reference.compositionId, densityRecordId: reference.densityRecordId, historyIds: reference.historyIds, provenance: reference.provenance,
    reported: reference.reported, nominalReaction: { id: reaction.id, equation: facts.nominalReaction.equation, status: balanced.status, conservation: balanced.conservation },
    processAssessment: assessment, targetTemplate: { id: targetId, productSpec: desiredProduct,
      declaration: 'Desired-target template only. minimumPurity 0 means no lower-bound purity requirement selected; it is not reported purity or assay. Amount, grade, dimensions and conditions remain requested/unspecified.' },
    scenarioInstructions: { acceptedTargetIds: [targetId], requiredExplicitSelections: ['currency', 'priceDate'],
      costs: 'Use unknown cost categories, absent stock quotes and explicit unknown production/location until separately supported or labelled assumptions are supplied.',
      sourcePricesOrYields: false, defaultInputsChanged: false },
    evaluation: { route: 'missing_data', cost: 'unavailable', executableProducer: false, reason: 'Starting quantity, conditional yield/quality factors, equipment capacity and costs are not established.' },
    sourceDwellSeconds: sample.hotPressDwellSeconds, elapsedSeconds: unknown('Dwell is not full elapsed time.') });
  freeze(context.equipment); freeze(summary);
  return Object.freeze({ record: reference, targetId, desiredProduct, reaction: balanced.record, recipe, context: Object.freeze(context), assessment, summary });
}
