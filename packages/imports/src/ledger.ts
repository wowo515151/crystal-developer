import type { JsonValue } from '../../contracts/generated/dtos.js';
import { validatePhase, validateSpecimen, validateStructure } from '../../core/src/structures.ts';
import { assessPropertyApplicability, validatePropertyRecord } from '../../core/src/properties.ts';
import { assessRecipeProduct, validateProcessRecipe, validateProductSpec } from '../../core/src/process.ts';
import { validateReaction } from '../../core/src/reaction.ts';
import type { MaterialFlowContext } from '../../core/src/material-flow.ts';
import { EconomicsEngine } from '../../economics/src/evaluate.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { reconstructHypothesis } from './hypothesis.ts';
import { comparisonEvidence, normalizeExperiment, scalarDensityDifference } from './experiment.ts';
import { canonical, copy, fail, freeze, hash, id, importProfile, inspect, jsonLimits, list, object, parseJSON, text } from './json.ts';
import type { ImportServices } from './services.ts';
import type { ComparisonRow, ExperimentalResult, HypothesisPersistence, HypothesisRegistration, ImportEnvelope, ImportedEvidence, ImportIdentityContext, ImportKind, ImportPersistence, ImportReceipt, ImportReason, ImportResolver, PreparedImport, RegisteredHypothesis } from './types.ts';
export { ImportError, importProfile } from './json.ts';
export type * from './types.ts';
export type * from './services.ts';
const kinds: readonly ImportKind[] = ['structure', 'property', 'recipe', 'scenario', 'experiment'];
/** Data admission and append-only evidence, with no planner/broker/renderer authority. */
export class ScientificImportLedger {
  #services: ImportServices;
  #phases = new Map<string, ReturnType<typeof validatePhase>>(); #specimens = new Map<string, ReturnType<typeof validateSpecimen>>(); #structures = new Map<string, ReturnType<typeof validateStructure>['structure']>();
  #hypotheses = new Map<string, RegisteredHypothesis>(); #contexts = new Map<string, MaterialFlowContext>();
  #prepared = new WeakSet<object>(); #entries = new Map<string, ImportedEvidence>(); #receipts = new Map<string, ImportReceipt>();
  #bytes = 0; #queue: Promise<unknown> = Promise.resolve();
  constructor(services: ImportServices, identities: ImportIdentityContext = {}) {
    if (!(services.economics instanceof EconomicsEngine)) fail('native.economics'); this.#services = services;
    inspect(identities);
    for (const value of identities.phases ?? []) { const phase = validatePhase(value, services.contracts); if (this.#phases.has(phase.id)) fail('context.phase.duplicate'); this.#phases.set(phase.id, phase); }
    for (const value of identities.specimens ?? []) { const specimen = validateSpecimen(value, services.contracts); if (this.#specimens.has(specimen.id)) fail('context.specimen.duplicate'); this.#specimens.set(specimen.id, specimen); }
    for (const value of identities.structures ?? []) { const structure = validateStructure(value, services.contracts).structure; if (this.#structures.has(structure.id)) fail('context.structure.duplicate'); this.#structures.set(structure.id, structure); }
    this.#reserve({ phases: [...this.#phases.values()], specimens: [...this.#specimens.values()], structures: [...this.#structures.values()] });
  }
  #serial<T>(work: () => Promise<T>): Promise<T> { const next = this.#queue.then(work); this.#queue = next.then(() => undefined, () => undefined); return next; }
  #cost(value: unknown): number { const bytes = inspectJson(value, jsonLimits(importProfile.maxLedgerBytes)).bytes; if (bytes > importProfile.maxLedgerBytes - this.#bytes) fail('ledger.bytes', 'RESOURCE_LIMIT'); return bytes; }
  #reserve(value: unknown): void { this.#bytes += this.#cost(value); }
  registerHypothesis(request: HypothesisRegistration, resolver: ImportResolver, persist?: HypothesisPersistence): Promise<RegisteredHypothesis> {
    const captured = copy(request);
    return this.#serial(async () => {
      const { hypothesis, context } = await reconstructHypothesis(captured, resolver, this.#services), key = JSON.stringify([hypothesis.ref.id, hypothesis.ref.version]), old = this.#hypotheses.get(key);
      if (old) { if (old.ref.hash !== hypothesis.ref.hash) fail('hypothesis.identity', 'REVISION_CONFLICT'); if (persist && !['durable', 'unsaved-memory'].includes(await persist(old))) fail('persistence.acceptance'); return old; }
      if (this.#hypotheses.size >= importProfile.maxHypotheses) fail('hypotheses', 'RESOURCE_LIMIT');
      const bytes = this.#cost({ hypothesis, context: { equipment: context.equipment, molarMasses: context.molarMasses ?? [], reactions: [...context.reactionRecords] } });
      if (persist && !['durable', 'unsaved-memory'].includes(await persist(hypothesis))) fail('persistence.acceptance');
      this.#bytes += bytes;
      this.#hypotheses.set(key, hypothesis); this.#contexts.set(hypothesis.ref.hash, context); return hypothesis;
    });
  }
  async prepare(textSource: string, options: { format?: 'json' | 'cif' } = {}): Promise<PreparedImport> {
    if (options.format !== undefined && options.format !== 'json') fail('CIF_NOT_NORMALIZED', 'UNSUPPORTED_CAPABILITY');
    const raw = object(parseJSON(textSource), ['schema', 'kind', 'id', 'version', 'record']); if (raw.schema !== 1 || !kinds.includes(raw.kind as ImportKind)) fail('envelope.schemaOrKind'); id(raw.id); text(raw.version, 'version');
    const reasons: ImportReason[] = [], kind = raw.kind as ImportKind, contracts = this.#services.contracts; let normalized: unknown;
    if (kind === 'structure') { const result = validateStructure(raw.record, contracts); normalized = result.structure; if (!this.#phases.has(result.structure.phaseId)) reasons.push({ code: 'PHASE_CONTEXT_UNRESOLVED', field: 'phaseId' }); for (const diagnostic of result.diagnostics) reasons.push({ code: diagnostic.code, field: 'structure' }); }
    else if (kind === 'property') {
      const record = validatePropertyRecord(raw.record, contracts); normalized = record;
      const specimen = this.#specimens.get(record.subject.id), structure = this.#structures.get(record.subject.id);
      const known = record.subject.kind === 'phase' ? this.#phases.has(record.subject.id) : record.subject.kind === 'specimen' ? Boolean(specimen && this.#phases.has(specimen.phaseId)) : Boolean(structure && this.#phases.has(structure.phaseId));
      if (!known) reasons.push({ code: 'SUBJECT_CONTEXT_UNRESOLVED', field: 'subject' });
      const applicable = assessPropertyApplicability(record, { subject: record.subject, propertyId: record.propertyId, unit: record.unit, ...(record.basis ? { basis: record.basis } : {}), conditions: record.conditions }, contracts);
      if (applicable.status !== 'applicable') reasons.push({ code: 'PROPERTY_CONTEXT_' + applicable.status.toUpperCase(), field: 'conditions' });
      if (record.subject.kind === 'specimen' && specimen) {
        const context = assessPropertyApplicability(record, { subject: record.subject, propertyId: record.propertyId, unit: record.unit, ...(record.basis ? { basis: record.basis } : {}), conditions: { ...record.conditions, form: specimen.form } }, contracts);
        if (context.status !== 'applicable') reasons.push({ code: 'SPECIMEN_FORM_UNRESOLVED', field: 'conditions.form' });
      }
    } else if (kind === 'scenario') normalized = this.#services.economics.scenario(raw.record);
    else if (kind === 'recipe') {
      const bundle = object(raw.record, ['recipe', 'reactions', 'product', 'outputStateId', 'equipment']); list(bundle.reactions, 64); const reactions = new Map<string, unknown>();
      for (const value of bundle.reactions) { const result = validateReaction(value, contracts, this.#services.createRational()); if (!result.record) fail('reactions'); if (reactions.has(result.record.id)) fail('reactions.duplicate'); reactions.set(result.record.id, result.record); if (result.status !== 'nominal-exact') reasons.push({ code: 'REACTION_' + result.status.toUpperCase().replaceAll('-', '_'), field: 'reactions' }); }
      const pc = { validateProvenance: contracts.validateProvenance, validateReaction: (value: unknown) => validateReaction(value, contracts, this.#services.createRational()) }, recipe = validateProcessRecipe(bundle.recipe, pc);
      if (recipe.id !== raw.id) fail('recipe.id');
      for (const step of recipe.steps) if (step.reactionId && !reactions.has(step.reactionId)) reasons.push({ code: 'REACTION_CONTEXT_UNRESOLVED', field: 'recipe.steps' });
      if (bundle.product !== null) { const product = validateProductSpec(bundle.product); id(bundle.outputStateId); const assessment = assessRecipeProduct(recipe, product, bundle.outputStateId, { equipment: bundle.equipment as MaterialFlowContext['equipment'], reactionRecords: reactions }, pc); for (const [field, check] of Object.entries(assessment.checks)) if (check.status !== 'pass') reasons.push({ code: 'PROCESS_' + check.status.toUpperCase(), field }); }
      else { if (bundle.outputStateId !== null) fail('outputStateId'); reasons.push({ code: 'PRODUCT_CONTEXT_UNRESOLVED', field: 'product' }); }
      normalized = { ...bundle, recipe, reactions: [...reactions.values()] };
    } else {
      const value = raw.record; if (!value || typeof value !== 'object' || Array.isArray(value) || !('hypothesis' in value)) fail('experiment.hypothesis');
      const ref = object(value.hypothesis, ['id', 'version', 'hash', 'runId', 'sourceHash', 'inputHash', 'routeId', 'routeVersion', 'scenarioId', 'scenarioVersion', 'scenarioHash', 'recipes']); id(ref.id); text(ref.version, 'hypothesis.version'); hash(ref.hash);
      const hypothesis = this.#hypotheses.get(JSON.stringify([ref.id, ref.version])), context = hypothesis && this.#contexts.get(hypothesis.ref.hash); if (!hypothesis || !context) fail('hypothesis', 'DEPENDENCY_UNAVAILABLE');
      if ('specimen' in value && value.specimen && typeof value.specimen === 'object' && !Array.isArray(value.specimen) && 'status' in value.specimen && value.specimen.status === 'known' && 'value' in value.specimen) {
        const actual = validateSpecimen(value.specimen.value, contracts), prior = this.#specimens.get(actual.id);
        const identity = (record: typeof actual) => ({ phaseId: record.phaseId, form: record.form, processingHistoryIds: record.processingHistoryIds, conditions: record.conditions });
        if (prior && canonical(identity(prior)) !== canonical(identity(actual))) fail('specimen.identity');
      }
      const result = normalizeExperiment(value, hypothesis, context, this.#services); normalized = result.record; reasons.push(...result.reasons);
    }
    if (kind !== 'recipe' && (!normalized || typeof normalized !== 'object' || !('id' in normalized) || normalized.id !== raw.id)) fail('record.id');
    const envelope = copy({ schema: 1 as const, kind, id: raw.id, version: raw.version, record: JSON.parse(JSON.stringify(normalized)) as JsonValue });
    const recordHash = await this.#services.hash(canonical(envelope)), sourceHash = await this.#services.hash(textSource); hash(recordHash); hash(sourceHash);
    const importedAt = this.#services.timestamp(); if (!Number.isFinite(Date.parse(importedAt))) fail('timestamp');
    const receipt: ImportReceipt = { id: 'import:' + await this.#services.hash(canonical({ recordHash, sourceHash })), kind, recordId: raw.id, version: raw.version, sourceHash, recordHash, importedAt, authority: 'user_input', review: 'unreviewed', eligibility: 'quarantined', context: reasons.length ? 'incomplete' : 'checked', reasons };
    const prepared = freeze({ envelope, receipt }); this.#prepared.add(prepared); return prepared;
  }
  append(prepared: PreparedImport, persist?: ImportPersistence): Promise<{ entry: ImportedEvidence; receipt: ImportReceipt; deduplicated: boolean }> {
    if (!this.#prepared.has(prepared)) fail('prepared.nativeIssuer');
    return this.#serial(async () => {
      const { envelope, receipt } = prepared, key = JSON.stringify([envelope.kind, envelope.id, envelope.version]), old = this.#entries.get(key), priorReceipt = this.#receipts.get(receipt.id);
      if (old && old.recordHash !== receipt.recordHash) fail('record.identity', 'REVISION_CONFLICT');
      if (priorReceipt && old) { const proposal = freeze({ entry: old, receipt: priorReceipt, deduplicated: true }); if (persist && !['durable', 'unsaved-memory'].includes(await persist(proposal))) fail('persistence.acceptance'); return proposal; }
      if (!old && this.#entries.size >= importProfile.maxRecords || this.#receipts.size >= importProfile.maxRecords * 2) fail('ledger.records', 'RESOURCE_LIMIT');
      const entry: ImportedEvidence = freeze({ envelope: old?.envelope ?? envelope, recordHash: receipt.recordHash, receiptIds: [...old?.receiptIds ?? [], receipt.id] });
      const bytes = this.#cost(old ? { receipt, appendedReceiptId: receipt.id } : { entry, receipt }), proposal = freeze({ entry, receipt, deduplicated: Boolean(old) });
      if (persist && !['durable', 'unsaved-memory'].includes(await persist(proposal))) fail('persistence.acceptance');
      this.#bytes += bytes; this.#entries.set(key, entry); this.#receipts.set(receipt.id, receipt); return proposal;
    });
  }
  list(): readonly ImportedEvidence[] { return Object.freeze([...this.#entries.values()]); }
  receipts(): readonly ImportReceipt[] { return Object.freeze([...this.#receipts.values()]); }
  experiments(hypothesisHash: string): readonly ImportedEvidence[] { hash(hypothesisHash); return Object.freeze(this.list().filter(entry => entry.envelope.kind === 'experiment' && (entry.envelope.record as unknown as ExperimentalResult).hypothesis.hash === hypothesisHash)); }
  compare(experimentId: string, version: string): readonly ComparisonRow[] {
    const entry = this.#entries.get(JSON.stringify(['experiment', experimentId, version])); if (!entry) fail('experiment', 'DEPENDENCY_UNAVAILABLE');
    const experiment = entry.envelope.record as unknown as ExperimentalResult, hypothesis = this.#hypotheses.get(JSON.stringify([experiment.hypothesis.id, experiment.hypothesis.version]))!;
    const rows: ComparisonRow[] = [], used = new Set<string>();
    const metadata = (prediction?: RegisteredHypothesis['predictions'][number], observation?: RegisteredHypothesis['predictions'][number]) => ({ predictedEvidence: comparisonEvidence(prediction, this.#services.contracts), observedEvidence: comparisonEvidence(observation, this.#services.contracts), predictedUnit: prediction?.unit ?? null, observedUnit: observation?.unit ?? null, predictedBasis: prediction?.basis ?? null, observedBasis: observation?.basis ?? null, predictedConditions: prediction ? JSON.parse(JSON.stringify(prediction.conditions)) as JsonValue : null, observedConditions: observation ? JSON.parse(JSON.stringify(observation.conditions)) as JsonValue : null });
    for (const prediction of hypothesis.predictions) { const observations = experiment.observedProperties.filter(record => record.propertyId === prediction.propertyId); if (!observations.length) rows.push({ densityDifference: null, propertyId: prediction.propertyId, predictionId: prediction.id, observationId: null, compatibility: 'unknown', predicted: copy(prediction.value) as unknown as JsonValue, observed: null, ...metadata(prediction), reasons: ['NO_OBSERVATION'] });
      for (const observation of observations) { used.add(observation.id); const match = assessPropertyApplicability(observation, { subject: prediction.subject, propertyId: prediction.propertyId, unit: prediction.unit, ...(prediction.basis ? { basis: prediction.basis } : {}), conditions: prediction.conditions }, this.#services.contracts); const performed = experiment.performedRecipe.status === 'known' ? experiment.performedRecipe.value : null, processCompatible = performed && hypothesis.flow.operations.some(operation => canonical(operation.recipe) === canonical(performed)), specimenCompatible = experiment.specimen.status === 'known' && experiment.specimen.value.phaseId === hypothesis.route.phaseId && experiment.specimen.value.form === observation.conditions.form && observation.subject.kind === 'specimen' && observation.subject.id === experiment.specimen.value.id; rows.push({ densityDifference: specimenCompatible && processCompatible && match.status === 'applicable' ? scalarDensityDifference(prediction, observation, this.#services.contracts) : null, propertyId: prediction.propertyId, predictionId: prediction.id, observationId: observation.id, compatibility: specimenCompatible && processCompatible ? match.status : 'unknown', predicted: copy(prediction.value) as unknown as JsonValue, observed: copy(observation.value) as unknown as JsonValue, ...metadata(prediction, observation), reasons: [...match.reasons.map(reason => reason.field), ...specimenCompatible ? [] : ['ACTUAL_SPECIMEN_CONTEXT_UNRESOLVED'], ...processCompatible ? [] : ['ACTUAL_PROCESS_CONTEXT_DIFFERS']] }); }
    }
    for (const observation of experiment.observedProperties) if (!used.has(observation.id)) rows.push({ densityDifference: null, propertyId: observation.propertyId, predictionId: null, observationId: observation.id, compatibility: 'unknown', predicted: null, observed: copy(observation.value) as unknown as JsonValue, ...metadata(undefined, observation), reasons: ['NO_FULL_PREDICTION_RECORD'] });
    return freeze(rows);
  }
}
