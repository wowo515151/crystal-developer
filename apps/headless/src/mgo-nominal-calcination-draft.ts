import type { Provenance } from '../../../packages/contracts/generated/dtos.js';
import type { NativeSpecies } from '../../../packages/core/src/species.ts';
import type { ProcessFraction, ProcessProductState, FractionRole } from '../../../packages/core/src/process.ts';
import { conditionalFractionBasis } from '../../../packages/core/src/process.ts';
import { speciesAmountBasis } from '../../../packages/core/src/material-flow.ts';
import type { MgoProcessFlowDraft } from '../../../packages/data/src/mgo-process-flow-reference.ts';

export interface NominalCalcinationForm {
  readonly id: string; readonly feedMol: string; readonly requestedMol: string; readonly minimumPurity: string;
  readonly conversion: string; readonly recovery: string; readonly acceptance: string; readonly purity: string;
  readonly note: string; readonly acknowledged: boolean;
}
function requireInput(condition: unknown, message: string): asserts condition {
  if (!condition) throw Object.assign(new Error(message), { code: 'VALIDATION_FAILED' });
}
/** Translate explicit user declarations into the existing formula-level flow profile.
 * No source performance, phase, specimen, molar mass or equipment is inferred.
 */
export function createNominalMgoCalcinationDraft(form: NominalCalcinationForm): MgoProcessFlowDraft {
  requireInput(form.acknowledged === true, 'Acknowledge the nominal formula-level assumption.');
  requireInput(typeof form.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(form.id), 'Enter a bounded scenario name.');
  requireInput(typeof form.note === 'string' && form.note.trim().length > 0 && form.note.trim().length <= 1000,
    'Enter the rationale for the user assumptions.');
  const decimal = (value: string) => typeof value === 'string' && /^(?:0|[1-9]\d{0,8})(?:\.\d{1,12})?$/.test(value);
  for (const value of [form.feedMol, form.requestedMol]) {
    requireInput(decimal(value) && !/^0(?:\.0+)?$/.test(value), 'Enter positive feed and requested output in mol.');
  }
  const fraction = (value: string) => typeof value === 'string' && /^(?:0(?:\.\d{1,12})?|1(?:\.0{1,12})?)$/.test(value);
  requireInput(fraction(form.minimumPurity), 'Enter an explicit minimum product purity between 0 and 1.');
  for (const value of [form.conversion, form.recovery, form.acceptance, form.purity]) {
    requireInput(value === '' || fraction(value), 'Fractions must be blank or decimal values between 0 and 1.');
  }
  const unknown = (reason: string) => ({ status: 'unknown' as const, reasons: [reason] });
  const provenance = (): Provenance => ({
    origin: 'user_input', extraction: 'derived', review: 'unreviewed', phaseMatch: 'unresolved',
    sources: [], methodId: 'user:nominal-calcination', methodVersion: '1', inputIds: [],
    limitations: ['User-assumed formula-level bookkeeping only.', form.note.trim()],
  });
  const declared = (role: FractionRole): ProcessFraction => form[role] === ''
    ? unknown('No ' + role + ' fraction was declared.')
    : { status: 'known', value: form[role], basis: conditionalFractionBasis[role], evidence: {
      status: 'assumption', references: ['user:nominal-calcination'], provenance: provenance(),
      limitations: ['Conditional user assumption. No measured process performance is asserted.'],
    } };
  const species = (speciesId: string, id: string, formulaLabel: string, elements: readonly [string, string][]): NativeSpecies => ({
    speciesId, composition: { id, kind: 'composition', formulaLabel, basis: 'formula-unit', basisStatus: 'exact',
      elements: elements.map(([element, amount]) => ({ element, amount })), provenance: provenance() },
    state: { status: 'unknown', reason: 'Physical state is not asserted.' }, charge: { status: 'known', value: '0' },
  });
  const feed = species('species:mgoh2', 'composition:mgoh2', 'Mg(OH)2', [['Mg', '1'], ['O', '2'], ['H', '2']]);
  const oxide = species('species:mgo', 'composition:mgo', 'MgO', [['Mg', '1'], ['O', '1']]);
  const water = species('species:h2o', 'composition:h2o', 'H2O', [['H', '2'], ['O', '1']]);
  const state = (id: string, item: NativeSpecies): ProcessProductState => ({
    id, speciesId: item.speciesId, identity: { status: 'known', value: { compositionId: item.composition.id } },
    form: unknown('No physical form is asserted.'), grade: unknown('No product grade is supplied.'),
    dimensions: unknown('No dimensions are supplied.'), purity: item === feed ? declared('purity') : unknown('No product assay is supplied.'),
    propertyConditions: {}, evidence: unknown('No physical specimen is bound.'),
  });
  const input = state('state:feed', feed), product = state('state:oxide', oxide), byproduct = state('state:water', water);
  const reaction = { id: 'reaction:nominal-mgoh2', basis: 'user:one-formula-reaction',
    reactants: [{ kind: 'material' as const, species: feed, coefficient: '1' }],
    products: [{ kind: 'material' as const, species: oxide, coefficient: '1' }, { kind: 'material' as const, species: water, coefficient: '1' }],
    direction: 'forward' as const, reverse: { status: 'not-authorized' as const }, phaseSpecificity: 'unresolved' as const,
    conditions: { id: 'conditions:nominal', limitations: ['No temperature, atmosphere or physical feasibility is inferred.'] },
    evidence: { references: ['user:nominal-calcination'], provenance: provenance() } };
  const recipe = { id: 'recipe:nominal', states: [input, product, byproduct], inputs: [input.id], outputs: [product.id, byproduct.id],
    evidence: unknown('No process performance evidence is supplied.'),
    steps: [{ id: 'step:nominal', operation: 'thermal-treatment' as const, reactionId: reaction.id, reservoirSpeciesIds: [],
      inputs: [{ stateId: input.id, amount: unknown('Forward ledger supplies amounts.') }],
      outputs: [{ stateId: product.id, amount: unknown('Forward ledger supplies amounts.') }, { stateId: byproduct.id, amount: unknown('Forward ledger supplies amounts.') }],
      equipment: { classId: 'equipment:unknown', capacity: unknown('No capacity is supplied.') },
      batchLoad: unknown('No batch load is supplied.'), conditions: { atmosphere: unknown('No atmosphere is supplied.') },
      elapsedSeconds: unknown('No duration is supplied.'), activeLaborSeconds: unknown('No labor is supplied.'), resources: [],
      fractions: { conversion: declared('conversion'), recovery: declared('recovery'), acceptance: declared('acceptance'), purity: declared('purity') },
      compatibility: { status: 'unknown' as const, evidence: unknown('No compatibility evidence is supplied.'), limitations: [] } }] };
  return { scenario: { id: 'scenario:' + form.id,
    stocks: [{ id: 'lot:feed', origin: 'purchase', species: feed, state: input,
      offered: { value: form.feedMol, unit: 'mol-active-equivalent', basis: speciesAmountBasis(feed) } }],
    operations: [{ id: 'operation:nominal', recipe, reaction, extent: { value: form.feedMol, unit: 'mol-reaction', basis: reaction.basis },
      feeds: [{ stateId: input.id, lotId: 'lot:feed', amount: { value: form.feedMol, unit: 'mol', basis: speciesAmountBasis(feed) } }],
      outputs: [{ stateId: product.id, lotId: 'lot:oxide', disposition: 'inventory' }, { stateId: byproduct.id, lotId: 'lot:water', disposition: 'byproduct' }],
      unknownLosses: [] }],
    targets: [{ id: 'target:oxide', spec: { id: 'spec:oxide', target: { compositionId: oxide.composition.id, phaseMatchPolicy: 'composition_only' },
      form: unknown('No form is asserted.'), grade: unknown('No grade is asserted.'), dimensions: [], minimumPurity: form.minimumPurity,
      acceptedQuantity: unknown('No measured accepted quantity is established; requested allocation is separately declared.'), propertyConditions: {} },
      withdrawals: [{ lotId: 'lot:oxide', amount: { value: form.requestedMol, unit: 'mol', basis: speciesAmountBasis(oxide) } }] }] },
    context: { equipment: unknown('No equipment is supplied.') } };
}
