import type { JsonValue } from '../../contracts/generated/dtos.js';
import { assessPropertyApplicability, convertQuantity, PropertyError, validatePropertyRecord, type PropertyRecord, type PropertyValidators, type Quantity } from '../../core/src/properties.ts';
import { validateSpecimen } from '../../core/src/structures.ts';
import { assessRecipeProduct, conditionalFractionBasis, validateConditionalFractionText, validateProcessRecipe } from '../../core/src/process.ts';
import { validateReaction } from '../../core/src/reaction.ts';
import { speciesAmountBasis, type MaterialFlowContext } from '../../core/src/material-flow.ts';
import type { ImportServices } from './services.ts';
import type { ComparisonEvidence, ExperimentalResult, ImportReason, Measurement, RegisteredHypothesis, ResourceObservation } from './types.ts';
import { canonical, copy, fail, hash, id, list, object, text } from './json.ts';
function reasons(value: unknown): void { list(value, 64); if (!value.length) fail('unknown.reasons'); for (const reason of value) text(reason, 'unknown.reasons', 2048); }
function knowledge(value: unknown): Record<string, unknown> { const data = object(value, ['status', 'value', 'reasons'], ['value', 'reasons']); if (data.status === 'known') object(data, ['status', 'value']); else { object(data, ['status', 'reasons']); if (data.status !== 'unknown') fail('knowledge.status'); reasons(data.reasons); } return data; }
function quantity(value: unknown, allowSeconds = false): Quantity { const data = object(value, ['value', 'unit', 'basis']); text(data.unit, 'quantity.unit'); text(data.basis, 'quantity.basis'); if (typeof data.value !== 'number' || !Number.isFinite(data.value) || data.value < 0) fail('quantity.value'); if (allowSeconds && data.unit === 's') return data as unknown as Quantity; return convertQuantity(data as unknown as Quantity, data.unit, data.basis); }
function measurement(value: unknown, basis: string | undefined, units: readonly string[] = ['kg', 'g'], field = 'mass', allowSeconds = false): Measurement {
  const data = object(value, ['value', 'uncertainty']), measured = knowledge(data.value), uncertainty = object(data.uncertainty, ['status', 'reasons', 'minus', 'plus'], ['reasons', 'minus', 'plus']);
  if (measured.status === 'known') { const q = quantity(measured.value, allowSeconds); if (!units.includes(q.unit) || basis !== undefined && q.basis !== basis) fail(field + '.unitOrBasis'); }
  if (uncertainty.status === 'unknown') { object(uncertainty, ['status', 'reasons']); reasons(uncertainty.reasons); }
  else { object(uncertainty, ['status', 'minus', 'plus']); if (uncertainty.status !== 'reported' || measured.status !== 'known') fail('mass.uncertainty'); const main = quantity(measured.value, allowSeconds); for (const side of ['minus', 'plus']) { const q = quantity(uncertainty[side], allowSeconds); if (q.basis !== main.basis) fail(field + '.uncertaintyBasis'); if (main.unit === 's' || q.unit === 's') { if (main.unit !== q.unit) fail(field + '.uncertaintyUnit'); } else convertQuantity(q, main.unit, main.basis); } }
  return copy(data as unknown as Measurement);
}
/** Validate a declared observation scope without assigning an undocumented process. */
function observationScope(value: unknown, experimentId: string, actualSteps: ReadonlySet<string> | undefined,
  field: string, unresolvedCode: string, problems: ImportReason[]): string | undefined {
  const scope = object(value, ['kind', 'id', 'reasons'], ['id', 'reasons']);
  if (scope.kind === 'experiment') {
    object(scope, ['kind', 'id']); id(scope.id); if (scope.id !== experimentId) fail(field + '.experiment');
    return 'experiment:' + experimentId;
  }
  if (scope.kind === 'step') {
    object(scope, ['kind', 'id']); id(scope.id);
    if (!actualSteps?.has(scope.id)) fail(field + '.actualStep');
    return 'step:' + scope.id;
  }
  object(scope, ['kind', 'reasons']); if (scope.kind !== 'unknown') fail(field + '.scope');
  reasons(scope.reasons); problems.push({ code: unresolvedCode, field }); return undefined;
}
function observedFractions(value: unknown, experimentId: string, actualSteps: ReadonlySet<string> | undefined,
  validators: PropertyValidators, problems: ImportReason[]): void {
  list(value, 64);
  const ids = new Set<string>();
  for (const entry of value) {
    const row = object(entry, ['id', 'role', 'basis', 'scope', 'value', 'provenance']);
    id(row.id); if (ids.has(row.id)) fail('observedFractions.duplicate'); ids.add(row.id);
    if (!['conversion', 'recovery', 'acceptance'].includes(row.role as string)) fail('observedFractions.role');
    const role = row.role as 'conversion' | 'recovery' | 'acceptance';
    if (row.basis !== conditionalFractionBasis[role]) fail('observedFractions.basis');
    if (!validators.validateProvenance(row.provenance)
      || !['experimental', 'user_input', 'synthetic_fixture'].includes((row.provenance as { origin: string }).origin)) fail('observedFractions.provenance');
    observationScope(row.scope, experimentId, actualSteps, 'observedFractions', 'ACTUAL_FRACTION_SCOPE_UNRESOLVED', problems);
    const fraction = knowledge(row.value);
    if (fraction.status === 'known') validateConditionalFractionText(fraction.value);
    else problems.push({ code: 'ACTUAL_FRACTION_UNKNOWN', field: 'observedFractions' });
  }
}
/** Validate reported resource observations without deriving usage from a recipe. */
function resourceObservations(value: unknown, experimentId: string, actualSteps: ReadonlySet<string> | undefined,
  validators: PropertyValidators, problems: ImportReason[]): readonly ResourceObservation[] {
  list(value, 64);
  const ids = new Set<string>();
  for (const entry of value) {
    const header = object(entry, ['id', 'kind', 'scope', 'provenance', 'measurement', 'resource', 'equipment'],
      ['measurement', 'resource', 'equipment']);
    id(header.id); if (ids.has(header.id)) fail('resourceObservations.duplicate'); ids.add(header.id);
    if (!validators.validateProvenance(header.provenance)
      || !['experimental', 'user_input', 'synthetic_fixture'].includes((header.provenance as { origin: string }).origin)) fail('resourceObservations.provenance');
    const basis = observationScope(header.scope, experimentId, actualSteps, 'resourceObservations', 'ACTUAL_RESOURCE_SCOPE_UNRESOLVED', problems);
    if (header.kind === 'equipment') {
      object(header, ['id', 'kind', 'scope', 'provenance', 'equipment']);
      const equipment = knowledge(header.equipment);
      if (equipment.status === 'known') id(equipment.value);
      else problems.push({ code: 'ACTUAL_EQUIPMENT_UNKNOWN', field: 'resourceObservations' });
    } else {
      const consumable = header.kind === 'consumable';
      if (!consumable && !['energy', 'elapsed-time', 'active-labor-time'].includes(header.kind as string)) fail('resourceObservations.kind');
      object(header, ['id', 'kind', 'scope', 'provenance', 'measurement', ...(consumable ? ['resource'] : [])]);
      if (consumable) {
        const resource = knowledge(header.resource);
        if (resource.status === 'known') id(resource.value);
        else problems.push({ code: 'ACTUAL_CONSUMABLE_UNKNOWN', field: 'resourceObservations' });
      }
      const seconds = header.kind === 'elapsed-time' || header.kind === 'active-labor-time';
      const measured = measurement(header.measurement, basis, seconds ? ['s'] : consumable ? ['kg', 'g', 'mol', 'mmol'] : ['J', 'eV'],
        'resourceObservations', seconds);
      if (measured.value.status === 'unknown') problems.push({ code: 'ACTUAL_RESOURCE_AMOUNT_UNKNOWN', field: 'resourceObservations' });
    }
  }
  return value as unknown as readonly ResourceObservation[];
}
/** An observation may fail its intended product checks and still be valid evidence. */
export function normalizeExperiment(value: unknown, hypothesis: RegisteredHypothesis, context: MaterialFlowContext, services: ImportServices): { record: ExperimentalResult; reasons: ImportReason[] } {
  const data = object(value, ['id', 'outcome', 'hypothesis', 'specimen', 'performedRecipe', 'performedOutputId', 'phaseIdentification', 'inputAmounts', 'recoveredMass', 'acceptedMass', 'observedProperties', 'provenance', 'attachments', 'notes', 'resourceObservations', 'observedFractions'], ['resourceObservations', 'observedFractions']); id(data.id);
  if (!['success', 'partial', 'failed', 'inconclusive', 'not_evaluated'].includes(data.outcome as string) || canonical(data.hypothesis) !== canonical(hypothesis.ref)) fail('experiment.hypothesisOrOutcome');
  if (!services.contracts.validateProvenance(data.provenance)) fail('experiment.provenance');
  const problems: ImportReason[] = [], specimen = knowledge(data.specimen), performed = knowledge(data.performedRecipe);
  let specimenId: string | null = null, actualSpecimen: ReturnType<typeof validateSpecimen> | null = null;
  if (specimen.status === 'known') { const actual = validateSpecimen(specimen.value, services.contracts); actualSpecimen = actual; specimenId = actual.id; if (actual.phaseId !== hypothesis.route.phaseId) problems.push({ code: 'ACTUAL_PHASE_DIFFERS', field: 'specimen.phaseId' }); }
  else problems.push({ code: 'ACTUAL_SPECIMEN_UNKNOWN', field: 'specimen' });
  const pc = { validateProvenance: services.contracts.validateProvenance, validateReaction: (value: unknown) => validateReaction(value, services.contracts, services.createRational()) };
  let actualSteps: ReadonlySet<string> | undefined;
  if (performed.status === 'known') {
    const recipe = validateProcessRecipe(performed.value, pc); id(data.performedOutputId);
    actualSteps = new Set(recipe.steps.map(step => step.id));
    if (!hypothesis.flow.operations.some(operation => canonical(operation.recipe) === canonical(recipe))) problems.push({ code: 'ACTUAL_PROCESS_DIFFERS', field: 'performedRecipe' });
    const assessment = assessRecipeProduct(recipe, hypothesis.route.product, data.performedOutputId, context, pc);
    for (const [check, state] of Object.entries(assessment.checks)) if (state.status !== 'pass') problems.push({ code: 'OBSERVED_PROCESS_' + state.status.toUpperCase(), field: 'performedRecipe.' + check });
    if (actualSpecimen && !actualSpecimen.processingHistoryIds.includes(recipe.id)) problems.push({ code: 'ACTUAL_HISTORY_UNRESOLVED', field: 'specimen.processingHistoryIds' });
  } else { if (data.performedOutputId !== null) fail('performedOutputId'); problems.push({ code: 'ACTUAL_PROCESS_UNKNOWN', field: 'performedRecipe' }); }
  const phase = object(data.phaseIdentification, ['status', 'reasons', 'method', 'basis', 'completeness', 'fractions', 'provenance'], ['reasons', 'method', 'basis', 'completeness', 'fractions', 'provenance']);
  if (phase.status === 'unknown') { object(phase, ['status', 'reasons']); reasons(phase.reasons); problems.push({ code: 'PHASE_IDENTIFICATION_UNKNOWN', field: 'phaseIdentification' }); }
  else {
    object(phase, ['status', 'method', 'basis', 'completeness', 'fractions', 'provenance']); if (phase.status !== 'reported' || !['mass-fraction', 'volume-fraction', 'mole-fraction'].includes(phase.basis as string) || !['complete', 'partial'].includes(phase.completeness as string) || !services.contracts.validateProvenance(phase.provenance)) fail('phaseIdentification');
    const method = object(phase.method, ['id', 'version']); id(method.id); text(method.version, 'phaseIdentification.method.version'); list(phase.fractions, 128); if (!phase.fractions.length) fail('phaseIdentification.fractions');
    const arithmetic = services.createRational(), ids = new Set<string>(); let total = arithmetic.signed('0');
    for (const entry of phase.fractions) { const part = object(entry, ['phaseId', 'value']); id(part.phaseId); if (ids.has(part.phaseId)) fail('phaseIdentification.duplicate'); ids.add(part.phaseId); const n = arithmetic.decimal(part.value as string); if (arithmetic.text(arithmetic.sub(n, arithmetic.signed('1'))).startsWith('-') === false && arithmetic.text(n) !== '1') fail('phaseIdentification.fraction'); total = arithmetic.add(total, n); }
    if (arithmetic.text(arithmetic.sub(total, arithmetic.signed('1'))).startsWith('-') === false && arithmetic.text(total) !== '1' || phase.completeness === 'complete' && arithmetic.text(total) !== '1') fail('phaseIdentification.total');
    if (phase.completeness === 'partial') problems.push({ code: 'PHASE_FRACTIONS_PARTIAL', field: 'phaseIdentification' });
  }
  list(data.inputAmounts, 128); const species = new Map(hypothesis.flow.stocks.map(stock => [stock.species.speciesId, stock.species])), inputs = new Set<string>();
  for (const entry of data.inputAmounts) { const input = object(entry, ['speciesId', 'amount']); id(input.speciesId); if (inputs.has(input.speciesId)) fail('inputAmounts.duplicate'); inputs.add(input.speciesId); const amount = quantity(input.amount); if (!['kg', 'g', 'mol'].includes(amount.unit)) fail('inputAmounts.unit'); const actual = species.get(input.speciesId); if (actual && amount.basis !== speciesAmountBasis(actual)) fail('inputAmounts.basis'); if (!actual) problems.push({ code: 'ACTUAL_INPUT_IDENTITY_UNRESOLVED', field: 'inputAmounts' }); }
  const basis = specimenId ? 'specimen:' + specimenId : 'experiment:' + data.id;
  const recovered = measurement(data.recoveredMass, basis), accepted = measurement(data.acceptedMass, basis);
  if (recovered.value.status !== 'known') problems.push({ code: 'RECOVERED_MASS_UNKNOWN', field: 'recoveredMass' }); if (accepted.value.status !== 'known') problems.push({ code: 'ACCEPTED_MASS_UNKNOWN', field: 'acceptedMass' });
  if (recovered.value.status === 'known' && accepted.value.status === 'known' && convertQuantity(accepted.value.value, 'kg', basis).value > convertQuantity(recovered.value.value, 'kg', basis).value) fail('acceptedMass.exceedsRecovered');
  list(data.observedProperties, 256); const observations = data.observedProperties.map(record => validatePropertyRecord(record, services.contracts)), propertyIds = new Set<string>();
  if (!observations.length) problems.push({ code: 'OBSERVATIONS_ABSENT', field: 'observedProperties' });
  for (const record of observations) {
    if (propertyIds.has(record.id) || hypothesis.predictions.some(prior => prior.id === record.id)) fail('observedProperties.identity'); propertyIds.add(record.id); if (!['experimental', 'user_input', 'synthetic_fixture'].includes(record.provenance.origin)) fail('observedProperties.origin');
    if (!actualSpecimen || record.subject.kind !== 'specimen' || record.subject.id !== actualSpecimen.id) problems.push({ code: 'OBSERVATION_SPECIMEN_UNRESOLVED', field: 'observedProperties' });
    else { const match = assessPropertyApplicability(record, { subject: record.subject, propertyId: record.propertyId, unit: record.unit, ...(record.basis ? { basis: record.basis } : {}), conditions: { ...record.conditions, form: actualSpecimen.form } }, services.contracts); if (match.status !== 'applicable') problems.push({ code: 'OBSERVATION_FORM_UNRESOLVED', field: 'observedProperties.conditions.form' }); }
  }
  if (Object.hasOwn(data, 'observedFractions')) observedFractions(data.observedFractions, data.id, actualSteps, services.contracts, problems);
  if (Object.hasOwn(data, 'resourceObservations')) resourceObservations(data.resourceObservations, data.id, actualSteps, services.contracts, problems);
  list(data.attachments, 64); const attachmentIds = new Set<string>(); for (const entry of data.attachments) { const attachment = object(entry, ['id', 'hash', 'mediaType', 'reference']); id(attachment.id); hash(attachment.hash); text(attachment.mediaType, 'attachment.mediaType', 128); text(attachment.reference, 'attachment.reference', 2048); if (attachmentIds.has(attachment.id)) fail('attachments.duplicate'); attachmentIds.add(attachment.id); }
  if (typeof data.notes !== 'string' || data.notes.length > 4096) fail('notes');
  return { record: copy({ ...data, recoveredMass: recovered, acceptedMass: accepted, observedProperties: observations }) as unknown as ExperimentalResult, reasons: problems };
}

/** A signed scalar density difference in prediction units, for an already context-qualified pair.
 * Process and specimen qualification remains the caller's responsibility.
 */
export function scalarDensityDifference(prediction: PropertyRecord, observation: PropertyRecord,
  validators: PropertyValidators): { readonly value: number; readonly unit: string } | null {
  if (prediction.propertyId !== 'density' || observation.propertyId !== 'density') return null;
  const predicted = validatePropertyRecord(prediction, validators), observed = validatePropertyRecord(observation, validators);
  const match = assessPropertyApplicability(observed, { subject: predicted.subject, propertyId: predicted.propertyId,
    unit: predicted.unit, ...(predicted.basis ? { basis: predicted.basis } : {}), conditions: predicted.conditions }, validators);
  if (predicted.provenance.phaseMatch !== 'exact' || match.status !== 'applicable'
    || predicted.value.kind !== 'scalar' || predicted.value.value.status !== 'known'
    || observed.value.kind !== 'scalar' || observed.value.value.status !== 'known') return null;
  try {
    const converted = convertQuantity({ value: observed.value.value.value, unit: observed.unit,
      ...(observed.basis ? { basis: observed.basis } : {}) }, predicted.unit, predicted.basis);
    const value = converted.value - predicted.value.value.value;
    return Number.isFinite(value) ? Object.freeze({ value, unit: predicted.unit }) : null;
  } catch (error) {
    if (error instanceof PropertyError) return null;
    throw error;
  }
}

/** Original record evidence, validated and detached without uncertainty transformation. */
export function comparisonEvidence(record: PropertyRecord | undefined, validators: PropertyValidators): ComparisonEvidence | null {
  if (!record) return null;
  const validated = validatePropertyRecord(record, validators);
  return Object.freeze({ method: validated.method, provenance: validated.provenance, uncertainty: validated.uncertainty });
}
