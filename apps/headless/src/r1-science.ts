import type * as DTO from '../../../packages/contracts/generated/dtos.js';
import * as validators from '../../../packages/contracts/generated/validators.mjs';
import {
  BridgeFault
} from '../../../packages/runner/src/bridge.ts';
import {
  catalogueSnapshot,
  type NativeRecipeStudy
} from '../../../packages/data/src/catalogue.ts';
import {
  buildProducerIndex,
  plannerProfile
} from '../../../packages/planner/src/index.ts';
import {
  planRoutes,
  type PlannedRoute,
  type PlannerOutcome
} from '../../../packages/planner/src/search.ts';
import {
  assessRecipeProduct,
  type ProcessContracts,
  type ProcessAssessment
} from '../../../packages/core/src/process.ts';
import {
  validateReaction
} from '../../../packages/core/src/reaction.ts';
import {
  evaluateMaterialFlow,
  type MaterialFlowScenario
} from '../../../packages/core/src/material-flow.ts';
import type {
  RationalArithmetic
} from '../../../packages/core/src/rational.ts';
import type {
  PropertyRecord
} from '../../../packages/core/src/properties.ts';
import { assessPropertyApplicability, convertQuantity } from '../../../packages/core/src/properties.ts';
import type { SupportedProductMeasure } from '../../../packages/applications/src/product-cost.ts';
import { reviewProcessingBinding } from '../../../packages/ranking/src/specimen-processing.ts';
import {
  FinancialArithmetic
} from '../../../packages/economics/src/decimal.ts';
import {
  EconomicsEngine,
  type CostEvaluation,
  type EconomicVariant
} from '../../../packages/economics/src/evaluate.ts';
import type {
  CostScenario
} from '../../../packages/economics/src/scenario.ts';
import {
  rankCandidates,
  type RankingContracts,
  type RankingRequest,
  type RankingMetric,
  type RankingRow,
  type ProcessingBinding,
  type WeightedRule
} from '../../../packages/ranking/src/ranking.ts';
import {
  assessR1Product
} from './r1-process.ts';
import {
  R1State,
  checked,
  clone,
  freeze,
  canonical,
  fresh,
  provenance,
  same,
  snapshotFlowContext,
  type MaterialBinding
} from './r1-state.ts';
import { deriveApplicationProductCostContext } from '../../../packages/applications/src/product-form-cost-context.ts';
import type { DecimalConstructor } from '../../../packages/economics/src/decimal.ts';
export interface R1ScienceServices {
  readonly Decimal: DecimalConstructor;
  readonly contracts: RankingContracts;
  readonly createRational: () => RationalArithmetic;
  readonly createMoney: () => FinancialArithmetic;
  readonly createEconomics: () => EconomicsEngine;
  readonly now: () => number;
  readonly yieldControl: () => Promise<void>;
  readonly hashText: (text: string) => Promise<string>;
}
export interface RouteBinding {
  readonly row: DTO.RouteRow;
  readonly material: MaterialBinding;
  readonly study: NativeRecipeStudy;
  readonly source: MaterialFlowScenario;
  readonly planned: PlannedRoute;
  readonly outcome: PlannerOutcome;
  readonly operationProducers: ProcessingBinding['operationProducers'];
  readonly productIntent?: 'thermoelectric-leg';
}
export interface EvaluationBinding {
  readonly row: DTO.EvaluationRow;
  readonly route: RouteBinding;
  readonly cost: CostEvaluation;
  readonly scenario: CostScenario;
  readonly rankingSource: MaterialFlowScenario
}
const diagnostic = (code: string, message: string): DTO.Diagnostic => ({
  code,
  severity: 'warning',
  message: message.slice(0, 2048),
  evidenceIds: []
});
function stopReason(outcome: PlannerOutcome): DTO.RouteSearchResult['stopReason'] {
  if (outcome.exploration === 'exhausted_within_scope') return 'exhausted';
  if (/STATE|FRONTIER/.test(outcome.stop)) return 'state_limit';
  if (/TIME|DEADLINE/.test(outcome.stop)) return 'time_limit';
  if (/DEPTH/.test(outcome.stop)) return 'depth_limit';
  if (/ROUTE/.test(outcome.stop)) return 'route_limit';
  return 'data_limit';
}
/** Actual source scenarios stay private; public DTO flags are never inputs to native evaluation/ranking. */
export class R1Science {
  readonly routes = new Map<string, RouteBinding>();
  readonly evaluations = new Map<string, EvaluationBinding>();
  readonly state: R1State;
  readonly services: R1ScienceServices;
  signal: AbortSignal;
  readonly economics: EconomicsEngine;
  constructor(state: R1State, services: R1ScienceServices, signal: AbortSignal) {
    this.state = state;
    this.services = services;
    this.signal = signal;
    this.economics = services.createEconomics();
  }
  #active(): void {
    if (this.signal.aborted) throw new BridgeFault('CANCELLED', 'Native study stopped');
  }
  #hash(value: unknown): Promise<string> {
    return this.services.hashText(canonical(value));
  }
  #assessment(source: MaterialFlowScenario, study: NativeRecipeStudy): ProcessAssessment {
    return assessR1Product(source, study.context, this.services);
  }
  async plan(request: DTO.SynthesisPlanArguments[0], productIntent?: 'thermoelectric-leg'): Promise<DTO.RouteSearchResult> {
    const catalogue = this.state.catalogue(request.catalog),
    scenario = this.state.scenario(request.scenario),
    materials = this.state.rows(request.targets, 'material');
    const rows: DTO.RouteRow[] = [],
    outcomes: DTO.TargetRouteOutcomeRow[] = [],
    diagnostics: DTO.Diagnostic[] = [];
    let states = 0,
    partial = false,
    reason: DTO.RouteSearchResult['stopReason'] = 'exhausted';
    const effectiveStates = Math.min(request.limits.maxStates, plannerProfile.maxStates);
    const native = catalogueSnapshot(catalogue),
    scope = 'Pinned ' + native.coverage.alias + ' ' + native.hash + '; actual selected source studies only';
    if (request.limits.maxStates>plannerProfile.maxStates)diagnostics.push(diagnostic('EFFECTIVE_LIMIT', 'Requested maxStates ceiling lowered to native ' + plannerProfile.maxStates));
    for (const [materialIndex, value] of materials.entries()) {
      this.#active();
      const material = checked(validators.validateMaterialRow, value),
      binding = this.state.material(material);
      if (!binding || binding.catalogue !== catalogue || !same(binding.row, material)) throw new BridgeFault('HANDLE_INVALID', 'Target lacks this catalogue native query binding');
      const capped = states>=effectiveStates || materialIndex>=16;
      const studies = capped ? []: catalogue.studies().filter(study => study.specimenId === material.specimenId && study.phaseId === material.phaseId && study.binding.outputSpecimenId === material.specimenId);
      const targetRows: DTO.RouteRow[] = [];
      let targetState: DTO.TargetRouteOutcomeRow['state'] = 'missing_data',
      targetReason: DTO.RouteSearchResult['stopReason'] = 'data_limit',
      targetPartial = false;
      const notes: DTO.Diagnostic[] = [];
      if (capped) {
        targetState = 'limited';
        targetPartial = true;
        targetReason = states>=effectiveStates ? 'state_limit': 'data_limit';
        notes.push(diagnostic('PUBLIC_NATIVE_LIMIT', 'Remaining subjects retain limited outcomes after native state/target ceiling'));
      }
      if (!studies.length && !capped) {
        const references = catalogue.referenceStudies().filter(reference => reference.record.specimenId === material.specimenId && reference.record.phaseId === material.phaseId);
        if (!references.length) notes.push(diagnostic('RECIPE_BINDING_MISSING', 'No actual phase/specimen/history-bound executable recipe study in this finite catalogue'));
        for (const reference of references) {
          targetPartial = true;
          const evidenceIds = [reference.record.id, reference.record.specimenId, reference.reaction.id];
          if (!scenario.acceptedTargetIds.includes(reference.targetId)) {
            notes.push({ ...diagnostic('REFERENCE_SCENARIO_TARGET_MISMATCH', 'The named economic scenario does not request this exact literature-owned specimen target.'), evidenceIds });
            continue;
          }
          if (reference.desiredProduct.form.status === 'known' && request.product.form !== reference.desiredProduct.form.value) {
            targetState = 'unsupported';
            notes.push({ ...diagnostic('REFERENCE_PRODUCT_FORM_UNSUPPORTED', 'The reported ceramic-body reference does not establish the requested product form.'), evidenceIds });
          } else notes.push({ ...diagnostic('LITERATURE_REFERENCE_INCOMPLETE', 'Known source recipe and reported phase identity are retained, but charged amounts, conversion/recovery/acceptance, chemical purity and qualified capacity do not establish an executable route.'), evidenceIds });
          notes.push({ ...diagnostic('REFERENCE_COST_UNAVAILABLE', 'No real route or actual accepted mass was established. Unknown costs are not a zero-cost result; no synthetic prices were borrowed.'), evidenceIds });
        }
      }
      for (const study of studies) {
        if (states>=effectiveStates) {
          targetPartial = true;
          targetReason = 'state_limit';
          break;
        }
        if (targetRows.length>=request.limits.maxRoutesPerTarget) {
          targetPartial = true;
          targetReason = 'route_limit';
          break;
        }
        const specimen = native.tables.specimens.get(study.specimenId);
        if (!specimen || specimen.form !== request.product.form || !same(specimen.processingHistoryIds, study.binding.processingHistoryIds)) {
          notes.push(diagnostic('SPECIMEN_PRODUCT_MISMATCH', 'Actual specimen/form/history binding differs from requested product'));
          continue;
        }
        if (productIntent && (request.product.form !== 'ceramic-body' || specimen.conditions['productIntent'] !== productIntent ||
            specimen.provenance.phaseMatch !== 'exact' || !['reviewed_source', 'independently_tested'].includes(specimen.provenance.review))) {
          notes.push(diagnostic('THERMOELECTRIC_INTENT_UNBOUND', 'Exact reviewed ceramic specimen does not declare thermoelectric-leg intent'));
          continue;
        }
        const input = clone(study.request);
        input.id = fresh('plan');
        input.limits = {
          ...input.limits,
          maxStates: Math.max(1, effectiveStates - states),
          maxDepth: Math.min(request.limits.maxSteps, plannerProfile.maxDepth),
          maxRoutes: Math.min(request.limits.maxRoutesPerTarget - targetRows.length, plannerProfile.maxRoutes)
        };
        if (input.targets.length !== 1) throw new BridgeFault('UNSUPPORTED', 'Public study binding requires one explicit accepted product per source study');
        const target = input.targets[0];
        target.spec.form = {
          status: 'known',
          value: request.product.form
        };
        if (request.product.grade !== undefined)target.spec.grade = {
          status: 'known',
          value: request.product.grade
        };
        if (request.product.dimensions !== undefined)target.spec.dimensions = clone(request.product.dimensions);
        if (request.product.minimumPurity !== undefined)target.spec.minimumPurity = request.product.minimumPurity;
        if (request.product.conditions !== undefined)target.spec.propertyConditions = clone(request.product.conditions);
        if (target.spec.acceptedQuantity.status !== 'known') throw new BridgeFault('UNSUPPORTED', 'Source target amount basis unavailable');
        target.spec.acceptedQuantity = {
          status: 'known',
          value: {
            value: request.product.acceptedMassKg,
            unit: 'kg',
            basis: target.spec.acceptedQuantity.value.basis
          }
        };
        const index = buildProducerIndex(study.catalogue, this.services.contracts, this.services.createRational, study.context);
        const planned = await planRoutes(index, input, {
          context: study.context,
          createArithmetic: this.services.createRational,
          digest: this.services.hashText,
          now: this.services.now,
          yieldControl: this.services.yieldControl,
          signal: this.signal
        });
        this.#active();
        for (const outcome of planned.outcomes) {
          states += outcome.expandedStates;
          targetState = outcome.state;
          targetReason = stopReason(outcome);
          targetPartial ||= outcome.exploration !== 'exhausted_within_scope';
          notes.push(...outcome.reasons.map(item => diagnostic(item.code, item.message)));
          for (const selected of [...outcome.routes, ...outcome.conditionalRoutes]) {
            const source = clone(selected.scenario);
            const links: ProcessingBinding['operationProducers'][number][] = [];
            for (const operation of source.operations) {
              const producers = index.producers.filter(producer => selected.producerIds.includes(producer.id) && same(producer.recipe, operation.recipe) && same(producer.reaction, operation.reaction));
              const priced = study.costFlow.operations.filter(candidate => same(candidate.recipe, operation.recipe) && same(candidate.reaction, operation.reaction));
              if (producers.length !== 1 || priced.length !== 1) throw new BridgeFault('UNSUPPORTED', 'Unique actual producer/economic operation identity binding unavailable');
              operation.id = priced[0].id;
              links.push({
                operationId: operation.id,
                producerId: producers[0].id
              });
            }
            const uniqueOperations = new Set(source.operations.map(operation => operation.id));
            const historyMatches = same(source.operations.map(operation => operation.recipe.id), specimen.processingHistoryIds);
            const allowed = links.every(link => study.binding.allowedProducerIds.includes(link.producerId));
            if (uniqueOperations.size !== source.operations.length || !historyMatches || !allowed) {
              notes.push(diagnostic('HISTORY_BINDING_REJECTED', 'Actual selected recipe history/producer allowlist differs from the property specimen'));
              continue;
            }
            const actual = evaluateMaterialFlow(source, this.services.contracts, this.services.createRational(), study.context),
            assessment = this.#assessment(source, study);
            const inputHash = await this.#hash({
              inputSnapshot: this.state.input.hash,
              catalogHash: native.hash,
              request,
              ...(productIntent ? { productIntent } : {}),
              source,
              context: {
                equipment: study.context.equipment,
                molarMasses: study.context.molarMasses ?? []
              },
              links
            });
            this.#active();
            const row = checked(validators.validateRouteRow, {
              id: fresh('route'),
              materialId: material.id,
              phaseId: material.phaseId,
              ...(material.specimenId ? {
                specimenId: material.specimenId
              }: {
              }),
              ...(material.structureId ? {
                structureId: material.structureId
              }: {
              }),
              product: source.targets[0].spec,
              recipeIds: source.operations.map(operation => operation.recipe.id),
              producerIds: selected.producerIds,
              purchaseIds: selected.purchaseIds,
              qualification: Object.entries(actual.checks).some(([key, check]) => key !== 'financialCompleteness' && check.status !== 'pass') ? 'conditional': 'validated',
              checks: assessment.checks,
              optimality: 'not_proven',
              scope,
              scenarioId: scenario.id,
              scenarioVersion: scenario.version,
              scenarioHash: request.scenario.hash,
              inputHash,
              catalogHash: native.hash,
              provenance: provenance(material.provenance, 'native:r1-plan', [material.id, study.id, scenario.id], planned.limitations)
            });
            const entry: RouteBinding = {
              row,
              material: binding,
              study,
              source,
              planned: selected,
              outcome,
              operationProducers: links,
              ...(productIntent ? { productIntent } : {})
            };
            freeze(source);
            freeze(row);
            this.routes.set(row.id, entry);
            rows.push(row);
            targetRows.push(row);
          }
        }
      }
      if (!targetRows.length && targetState === 'found')targetState = 'missing_data';
      partial ||= targetPartial;
      if (targetPartial)reason = targetReason;
      outcomes.push(checked(validators.validateTargetRouteOutcomeRow, {
        id: fresh('outcome'),
        targetId: material.id,
        state: targetState,
        routeIds: targetRows.map(row => row.id),
        completion: targetPartial ? 'partial': 'complete',
        stopReason: targetReason,
        scope,
        scenarioId: scenario.id,
        scenarioVersion: scenario.version,
        scenarioHash: request.scenario.hash,
        inputHash: await this.#hash({
          inputSnapshot: this.state.input.hash,
          material: material.inputHash,
          request
        }),
        diagnostics: notes.slice(0, 256),
        provenance: provenance(material.provenance, 'native:r1-target-outcome', [material.id, scenario.id])
      }));
      await this.services.yieldControl();
    }
    return checked(validators.validateRouteSearchResult, {
      routes: this.state.issue('route', rows),
      targets: this.state.issue('targetRouteOutcome', outcomes),
      completion: partial ? 'partial': 'complete',
      stopReason: reason,
      statesExpanded: states,
      optimality: 'not_proven',
      scope,
      diagnostics
    });
  }
  route(id: string): RouteBinding {
    const source = this.routes.get(id);
    if (!source) throw new BridgeFault('HANDLE_INVALID', 'Route lacks actual current-run native sources');
    return source;
  }
  evaluation(id: string): EvaluationBinding {
    const source = this.evaluations.get(id);
    if (!source) throw new BridgeFault('HANDLE_INVALID', 'Evaluation lacks actual current-run native sources');
    return source;
  }
  /** View-only enrichment of a current-run issued evaluation. No measurement is inferred. */
  productCost(id: string) {
    this.#active();
    const { cost, route } = this.evaluation(id);
    const targets = cost.projectedFlow.targets;
    if (targets.length !== 1 || cost.flow.targets.length !== 1) {
      return { status: 'unavailable', reason: 'ONE_EXACT_ACCEPTED_TARGET_REQUIRED' };
    }
    const target = targets[0];
    const form = target.spec.form;
    if (form.status !== 'known') return { status: 'unavailable', reason: 'TARGET_PRODUCT_FORM_UNKNOWN' };
    const profile = route.productIntent === 'thermoelectric-leg' && form.value === 'ceramic-body' ? 'processed-thermoelectric-leg'
      : form.value === 'dense-ceramic' || form.value === 'ceramic-body' ? 'densified-ceramic-mass'
      : form.value === 'film' || form.value === 'thin-film' ? 'absorber-film'
      : form.value === 'thermoelectric-leg' ? 'processed-thermoelectric-leg' : null;
    if (!profile) return { status: 'unavailable', reason: 'PRODUCT_FORM_PROFILE_UNSUPPORTED' };
    try {
      const graph = catalogueSnapshot(route.material.catalogue);
      const specimen = route.row.specimenId ? graph.tables.specimens.get(route.row.specimenId) : undefined;
      const phase = graph.tables.phases.get(route.row.phaseId);
      const history = reviewProcessingBinding(specimen ?? null, cost.projectedFlow,
        { catalogue: route.study.catalogue, operationProducers: route.operationProducers }, this.services.contracts,
        this.services.createRational, route.study.context, () => {});
      const identity = !!specimen && !!phase && specimen.phaseId === phase.id &&
        target.spec.target.phaseMatchPolicy === 'exact' && target.spec.target.phaseId === phase.id &&
        target.spec.target.compositionId === phase.compositionId && route.row.materialId === route.material.row.id &&
        route.material.row.specimenId === specimen.id && same(route.source.targets[0]?.spec.target, target.spec.target) &&
        specimen.form === form.value &&
        same(route.source.operations.map(op => op.recipe), cost.projectedFlow.operations.map(op => op.recipe));
      let density: SupportedProductMeasure | undefined, thickness: SupportedProductMeasure | undefined;
      if (profile === 'absorber-film' && form.value === 'thin-film' &&
          (target.spec.propertyConditions.form === undefined || target.spec.propertyConditions.form === form.value) &&
          identity && history.history.status === 'pass' && history.producers.status === 'pass') {
        const context = target.spec.propertyConditions;
        const measures = route.material.observations.filter(record => record.propertyId === 'density' && record.unit === 'kg/m3' &&
          record.subject.kind === 'specimen' && record.subject.id === specimen!.id && record.value.kind === 'scalar' && record.value.value.status === 'known' &&
          assessPropertyApplicability(record, { subject: { kind: 'specimen', id: specimen!.id }, propertyId: 'density', unit: 'kg/m3',
            conditions: { ...context, form: form.value }, evidence: { phaseMatch: 'exact' } }, this.services.contracts).status === 'applicable');
        const record = measures.length === 1 ? measures[0] : undefined;
        if (record?.value.kind === 'scalar' && record.value.value.status === 'known' && record.value.value.value > 0 &&
            ['reviewed_source', 'independently_tested'].includes(record.provenance.review)) {
          density = { value: new this.services.Decimal(record.value.value.value).toFixed(), unit: 'kg/m3', basis: `accepted-target:${target.id}`, context,
            evidence: { status: 'supported-model', references: record.provenance.sources.map(source => source.url ?? source.id), provenance: record.provenance,
              limitations: ['Exact declared specimen density only; no physical admission.'] } };
        }
        // Each accepted withdrawal must have the same explicit, supported
        // terminal thickness. Requested dimensions alone are not measurements.
        const states = target.withdrawals.map(withdrawal => {
          const producers = cost.projectedFlow.operations.filter(op => op.outputs.some(output => output.lotId === withdrawal.lotId));
          const op = producers.length === 1 ? producers[0] : undefined;
          const output = op?.outputs.find(item => item.lotId === withdrawal.lotId);
          return op?.recipe.states.find(state => state.id === output?.stateId);
        });
        const state = states[0];
        if (state && states.every(item => item && same(item.dimensions, state.dimensions) && same(item.evidence, state.evidence)) &&
            state.form.status === 'known' && state.form.value === 'thin-film' && state.dimensions.status === 'known' &&
            (state.evidence.status === 'supported-model' || state.evidence.status === 'experimental') &&
            state.evidence.provenance.phaseMatch === 'exact' && ['reviewed_source', 'independently_tested'].includes(state.evidence.provenance.review)) {
          const dimension = state.dimensions.value.find(item => item.axis === 'thickness');
          if (dimension && target.spec.dimensions.some(item => same(item, dimension))) {
            const lower = convertQuantity(dimension.range.lower, 'm'), upper = convertQuantity(dimension.range.upper, 'm');
            if (lower.value > 0 && same(lower, upper)) thickness = { value: new this.services.Decimal(lower.value).toFixed(), unit: 'm',
              basis: `accepted-target:${target.id}`, context, evidence: state.evidence };
          }
        }
      }
      const boundCount = (kind: 'densified-ceramic-piece' | 'processed-thermoelectric-leg'): SupportedProductMeasure | undefined => {
        const raw = specimen?.conditions['acceptedProductBatch'];
        const batch = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : undefined;
        const keys = ['schemaVersion', 'kind', 'targetId', 'specimenId', 'phaseId', 'processingHistoryIds', 'conditions', 'acceptedMassKg', 'pieceCount', 'sourceId'];
        const source = typeof batch?.sourceId === 'string' ? specimen?.provenance.sources.find(item => item.id === batch.sourceId) : undefined;
        const valid = identity && history.history.status === 'pass' && history.producers.status === 'pass' && !!specimen && !!phase && !!batch &&
          Object.keys(batch).length === keys.length && keys.every(key => Object.hasOwn(batch, key)) &&
          batch.schemaVersion === 1 && batch.kind === kind && batch.targetId === target.id &&
          batch.specimenId === specimen.id && batch.phaseId === phase.id && same(batch.processingHistoryIds, specimen.processingHistoryIds) &&
          same(batch.conditions, target.spec.propertyConditions) &&
          (target.spec.propertyConditions.form === undefined || target.spec.propertyConditions.form === form.value) &&
          !!source && specimen.provenance.phaseMatch === 'exact' && ['reviewed_source', 'independently_tested'].includes(specimen.provenance.review) &&
          typeof batch.pieceCount === 'string' && /^[1-9][0-9]{0,39}$/.test(batch.pieceCount) &&
          typeof batch.acceptedMassKg === 'string' && batch.acceptedMassKg.length <= 40 && /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(batch.acceptedMassKg) &&
          cost.acceptedMassKg.status === 'known' && this.services.createMoney().compare(batch.acceptedMassKg, cost.acceptedMassKg.value) === 0;
        return valid && batch && source ? {
          value: batch.pieceCount as string, unit: 'piece', basis: `accepted-target:${target.id}`, context: target.spec.propertyConditions,
          evidence: { status: 'supported-model', references: [source.url ?? source.id], provenance: specimen!.provenance,
            limitations: ['Declared count for this exact accepted batch only; no proportional scaling or physical admission.'] }
        } : undefined;
      };
      const legCount = profile === 'processed-thermoelectric-leg' && route.productIntent === 'thermoelectric-leg'
        ? boundCount('processed-thermoelectric-leg') : undefined;
      const productCost = deriveApplicationProductCostContext({ profile, evaluation: cost, targetId: target.id,
        ...(route.productIntent ? { productIntent: route.productIntent } : {}),
        ...(legCount ? { count: legCount } : {}),
        ...(density ? { density } : {}), ...(thickness ? { thickness } : {}) }, {
        economics: this.economics, Decimal: this.services.Decimal, processContracts: this.services.contracts
      });
      let pieceCostContext: unknown = null;
      if (profile === 'densified-ceramic-mass' && form.value === 'ceramic-body') {
        // Optional source-owned batch declaration. A piece count belongs to
        // this exact accepted batch, never to an inferred mass ratio.
        const count = boundCount('densified-ceramic-piece');
        const result = deriveApplicationProductCostContext({ profile: 'densified-ceramic-piece', evaluation: cost, targetId: target.id,
          ...(count ? { count } : {}) }, { economics: this.economics, Decimal: this.services.Decimal, processContracts: this.services.contracts });
        pieceCostContext = { ...result, batchBinding: count ? 'matched-declared-batch' : 'unknown' };
      }
      const properties = identity && history.history.status === 'pass' && history.producers.status === 'pass' && productCost.status === 'known'
        ? route.material.observations.filter(record => record.subject.kind === 'specimen' && record.subject.id === specimen!.id)
          .map(record => {
            // Only the declared product request supplies property conditions.
            // The exact bound specimen provides the separately checked form.
            const wanted = target.spec.propertyConditions;
            const formCompatible = wanted.form === undefined || wanted.form === specimen!.form;
            const conditions = formCompatible ? { ...wanted, form: specimen!.form } : wanted;
            const decision = assessPropertyApplicability(record, { subject: { kind: 'specimen', id: specimen!.id },
              propertyId: record.propertyId, unit: record.unit, ...(record.basis ? { basis: record.basis } : {}), conditions,
              evidence: { phaseMatch: 'exact' } }, this.services.contracts);
            const matched = decision.status === 'applicable' && record.value.kind === 'scalar' && record.value.value.status === 'known' &&
              Object.entries(target.spec.propertyConditions).length > 0 &&
              formCompatible;
            return { recordId: record.id, propertyId: record.propertyId, status: matched ? 'matched' as const : 'unknown' as const,
              provenance: record.provenance, reasons: matched ? [] : decision.reasons.map(reason => reason.field + ':' + reason.message).concat('Exact scalar product context required') };
          }) : [];
      return { ...productCost, ...(pieceCostContext ? { pieceCostContext } : {}), candidatePropertyPairing: properties.some(property => property.status === 'matched') ? 'matched-declared-specimen' as const : 'unavailable' as const,
        propertyEvidence: properties, specimenId: specimen?.id ?? null, phaseId: phase?.id ?? null,
        scientificAdmission: false, limitations: [...productCost.limitations, 'Exact declared specimen/history evidence only; no transfer to a different product or physical qualification.'] };
    } catch {
      return { status: 'unavailable', reason: 'PRODUCT_COST_CONTEXT_NOT_VALIDATED' };
    }
  }
  async evaluateRoute(route: RouteBinding, scenario: CostScenario): Promise<DTO.EvaluationRow> {
    this.#active();
    const context = snapshotFlowContext(route.study.context);
    const cost = await this.economics.evaluate(scenario, route.source, context);
    this.#active();
    return this.#projectCost(route, scenario, cost);
  }
  async #projectCost(
    route: RouteBinding,
    scenario: CostScenario,
    cost: CostEvaluation,
    rankingSource: MaterialFlowScenario = route.source,
  ): Promise<DTO.EvaluationRow> {
    const inputHash = await this.#hash({
      capturedInput: this.state.input.hash,
      sourceFlowHash: cost.sourceFlowHash,
      contextHash: cost.contextHash,
      scenarioHash: cost.scenarioHash,
    });
    this.#active();
    const recipeContextMatches = same(
      cost.projectedFlow.operations.map(operation => operation.recipe),
      route.source.operations.map(operation => operation.recipe),
    );
    const properties = recipeContextMatches ? route.material.row.properties : {
      ...route.material.row.properties,
      zt: { status: 'unknown', reasons: [
        'Changed process source has no validated property-transfer model from the original specimen',
      ] },
    };
    const p = provenance(route.row.provenance, 'native:r1-evaluate', [route.row.id, scenario.id], cost.limitations),
    common = {
      scenarioId: cost.scenarioId,
      scenarioVersion: cost.scenarioVersion,
      scenarioHash: cost.scenarioHash,
      inputHash
    };
    const rowCost = checked(validators.validateCostRow, {
      id: fresh('cost'),
      routeId: route.row.id,
      ...common,
      currency: cost.currency,
      priceDate: cost.priceDate,
      productSpecId: cost.projectedFlow.targets[0].spec.id,
      quantityBasis: 'kg_accepted',
      acceptedMassKg: cost.acceptedMassKg,
      perKgAccepted: cost.costPerKgAccepted,
      batchCost: cost.batchCost,
      consumedMaterialValue: cost.consumedMaterialValue,
      purchaseCashOutlay: cost.purchaseCashOutlay,
      remainingInventoryValue: cost.remainingInventoryValue,
      chargedUnusedPurchaseValue: cost.chargedUnusedPurchaseValue,
      verifiedCredits: cost.verifiedCredits,
      completeness: cost.completeness,
      missing: cost.missing,
      excluded: cost.excluded,
      proof: {
        sourceFlowHash: cost.sourceFlowHash,
        contextHash: cost.contextHash,
        projectedFlowHash: cost.projectedFlowHash,
        flowResultHash: cost.flowResultHash,
        outputHash: cost.outputHash,
        actualFlowEvaluations: cost.actualFlowEvaluations
      },
      provenance: p
    });
    const row = checked(validators.validateEvaluationRow, {
      id: fresh('evaluation'),
      routeId: route.row.id,
      materialId: route.row.materialId,
      phaseId: route.row.phaseId,
      ...(route.row.specimenId ? {
        specimenId: route.row.specimenId
      }: {
      }),
      ...(route.row.structureId ? {
        structureId: route.row.structureId
      }: {
      }),
      ...common,
      catalogHash: route.row.catalogHash,
      properties,
      cost: rowCost,
      checks: this.#assessment(cost.projectedFlow, route.study).checks,
      flowChecks: cost.flow.checks,
      provenance: p
    });
    freeze(row);
    this.evaluations.set(row.id, {
      row,
      route,
      cost,
      scenario,
      rankingSource
    });
    return row;
  }
  async evaluate(request: DTO.CostEvaluateArguments[0]): Promise<DTO.EvaluationCollectionRef> {
    const scenario = this.state.scenario(request.scenario),
    rows: DTO.EvaluationRow[] = [];
    for (const raw of this.state.rows(request.routes, 'route')) {
      const row = checked(validators.validateRouteRow, raw),
      bound = this.route(row.id);
      if (!same(bound.row, row)) throw new BridgeFault('HANDLE_INVALID', 'Route data differs from issued source');
      rows.push(await this.evaluateRoute(bound, scenario));
      await this.services.yieldControl();
    }
    return checked(validators.validateEvaluationCollectionRef, this.state.issue('evaluation', rows));
  }
  async sensitivity(request: DTO.CostSensitivityArguments[0]): Promise<DTO.SensitivityResult> {
    // Variant IDs identify scenarios in the resulting rows. The native service
    // iterates vary() for binding, so enforce the engine's sensitivity invariant
    // here as well before issuing any results.
    if (request.mode === 'one-factor' && new Set(request.variants.map(variant => variant.id)).size !== request.variants.length) {
      throw new BridgeFault('VALIDATION_FAILED', 'One-factor sensitivity requires unique variant identities');
    }
    const scenario = this.state.scenario(request.scenario),
    rows: DTO.EvaluationRow[] = [];
    const bind = async (route: RouteBinding, cost: CostEvaluation, variant?: EconomicVariant, label?: 'low' | 'base' | 'high') => {
      // Reconstruct ONLY declared financial inputs, then verify the complete native scenario hash.
      // Physical changes come from the actual recomputed result, never a cost multiplier.
      const changed = clone(scenario);
      changed.id = cost.scenarioId;
      changed.version = cost.scenarioVersion;
      changed.label = variant ? 'sensitivity': label!;
      if (variant?.kind === 'price') {
        const price = changed.stockPrices.find(price => price.stockId === variant.stockId),
        quote = price?.[variant.field];
        if (!quote || quote.status !== 'known') throw new BridgeFault('DATA_INCOMPLETE', 'Actual changed price unavailable');
        quote.value = variant.value;
        if (this.services.createMoney().compare(variant.value, '0') === 0)quote.zeroRationale = 'Explicit zero in named sensitivity scenario';
        delete quote.range;
      }
      if (label && label !== 'base') {
        const replace = (quote: typeof changed.stockPrices[number]['replacement']) => {
          if (quote.status === 'known' && quote.range) {
            quote.value = label === 'low' ? quote.range.low: quote.range.high;
            if (quote.value === '0')quote.zeroRationale = 'Explicit zero endpoint of user-defined scenario range';
          }
        };
        for (const price of changed.stockPrices) {
          replace(price.replacement);
          replace(price.purchase);
          if (price.historical)replace(price.historical);
        }
        for (const category of changed.categories) if (category.status === 'rates')for (const rate of category.rates)replace(rate.quote);
        for (const credit of changed.credits)replace(credit.quote);
      }
      const actualScenario = this.economics.scenario(changed);
      if (await this.#hash(actualScenario) !== cost.scenarioHash) throw new BridgeFault('VALIDATION_FAILED', 'Sensitivity source scenario could not be exactly recovered from native bindings');
      const source = variant && variant.kind !== 'price' ? cost.projectedFlow: route.source;
      rows.push(await this.#projectCost(route, actualScenario, cost, source));
    };
    for (const raw of this.state.rows(request.routes, 'route')) {
      const row = checked(validators.validateRouteRow, raw),
      bound = this.route(row.id);
      if (request.mode === 'one-factor')for (const variant of request.variants) {
        const context = snapshotFlowContext(bound.study.context);
        const cost = await this.economics.vary(scenario, bound.source, context, variant satisfies EconomicVariant);
        this.#active();
        await bind(bound, cost, variant);
      } else {
        const context = snapshotFlowContext(bound.study.context);
        const named = await this.economics.named(scenario, bound.source, context);
        for (const label of ['low', 'base', 'high'] as const)await bind(bound, named[label], undefined, label);
      }
      await this.services.yieldControl();
    }
    return checked(validators.validateSensitivityResult, {
      rows: this.state.issue('evaluation', rows),
      scenarioIds: [...new Set(rows.map(row => row.scenarioId))],
      scope: 'Actual bounded native sensitivity; hypothetical variants are scenarios, not confidence intervals',
      diagnostics: []
    });
  }
  async rank(request: DTO.RankParetoArguments[0] | DTO.RankScoreArguments[0], weighted = false): Promise<DTO.RankingResult | DTO.ScoreResult> {
    const entries = this.state.rows(request.rows, 'evaluation').map(raw => {
      const row = checked(validators.validateEvaluationRow, raw),
      bound = this.evaluation(row.id);
      if (!same(row, bound.row)) throw new BridgeFault('HANDLE_INVALID', 'Evaluation differs from its private native source');
      return bound;
    });
    if (!entries.length) return weighted ? checked(validators.validateScoreResult, {
      ranked: this.state.issue('evaluation', []),
      unknown: this.state.issue('evaluation', []),
      formula: 'sum(weight * direction-adjusted normalized value); empty supplied set',
      diagnostics: []
    }): checked(validators.validateRankingResult, {
      frontier: this.state.issue('evaluation', []),
      dominated: this.state.issue('evaluation', []),
      unknown: this.state.issue('evaluation', []),
      diagnostics: []
    });
    const first = entries[0],
    firstTarget = first.cost.projectedFlow.targets[0],
    form = firstTarget.spec.form,
    grade = firstTarget.spec.grade;
    const metrics: RankingMetric[] = [],
    objectives: RankingRequest['objectives'][number][] = [],
    rules: WeightedRule[] = [];
    for (const [index, objective] of request.objectives.entries()) {
      const metricId = 'metric:' + index,
      objectiveId = 'objective:' + index;
      if (objective.field === 'properties.zt')metrics.push({
        id: metricId,
        kind: 'property',
        query: {
          propertyId: 'zt',
          unit: '1',
          conditions: first.row.properties.conditions,
          evidence: {
            phaseMatch: 'exact',
            origins: [first.row.provenance.origin]
          }
        }
      });
      else {
        if (form.status !== 'known' || grade.status !== 'known' || first.cost.acceptedMassKg.status !== 'known') throw new BridgeFault('DATA_INCOMPLETE', 'Comparable economic context is unknown');
        metrics.push({
          id: metricId,
          kind: 'economic',
          field: 'costPerKgAccepted',
          unit: 'currency/kg_accepted',
          context: {
            currency: first.cost.currency,
            scenarioId: first.scenario.id,
            scenarioVersion: first.scenario.version,
            priceDate: first.cost.priceDate,
            scaleBasis: first.scenario.production.scaleBasis,
            acceptedMassKg: first.cost.acceptedMassKg.value,
            form: form.value,
            grade: grade.value
          }
        });
      }
      const tolerance = 'tolerance'in objective && objective.tolerance ? objective.tolerance: {
        absolute: '0',
        relative: '0'
      };
      objectives.push({
        id: objectiveId,
        metricId,
        direction: objective.direction,
        transform: {
          kind: 'identity'
        },
        tolerance
      });
      if (weighted) {
        if (!('weight'in objective)) throw new BridgeFault('VALIDATION_FAILED', 'Explicit score weight/bounds/clipping required');
        rules.push({
          objectiveId,
          weight: objective.weight,
          lower: objective.lower,
          upper: objective.upper,
          clipping: objective.clipping
        });
      }
    }
    const needsCost = request.objectives.some(objective => objective.field === 'cost.perKgAccepted');
    const needsProperty = request.objectives.some(objective => objective.field === 'properties.zt');
    const contexts = entries.map(entry => {
      const { id: _id, ...product } = entry.cost.projectedFlow.targets[0].spec;
      return canonical({
        property: needsProperty ? entry.row.properties.conditions : null,
        financial: needsCost ? {
          scenarioHash: entry.cost.scenarioHash,
          currency: entry.cost.currency,
          priceDate: entry.cost.priceDate,
          acceptedMassKg: entry.cost.acceptedMassKg,
          product,
        } : null,
      });
    });
    const incompatibleContexts = new Set(contexts).size > 1;
    // No arbitrary first-context winner: an unpartitioned mixed group remains unknown.
    const comparableEntries = incompatibleContexts ? [] : entries;
    const rows: RankingRow[] = comparableEntries.map(entry => {
      const graph = catalogueSnapshot(entry.route.material.catalogue),
      phase = graph.tables.phases.get(entry.row.phaseId),
      specimen = entry.row.specimenId ? graph.tables.specimens.get(entry.row.specimenId): undefined;
      if (!phase) throw new BridgeFault('DATA_INCOMPLETE', 'Actual phase record unavailable');
      const props: RankingRow['properties'][number][] = [];
      for (const metric of metrics) if (metric.kind === 'property') {
        const records = entry.route.material.observations.filter(record => record.propertyId === 'zt' && entry.row.properties.observationIds.includes(record.id));
        if (records.length === 1)props.push({
          metricId: metric.id,
          record: records[0]
        });
      }
      return {
        id: entry.row.id,
        targetId: 'comparison:r1',
        phase,
        ...(specimen ? {
          specimen,
          processingBinding: {
            catalogue: entry.route.study.catalogue,
            operationProducers: entry.route.operationProducers
          }
        }: {
        }),
        properties: props,
        flow: {
          source: entry.rankingSource,
          context: {
            equipment: entry.route.study.context.equipment,
            ...(entry.route.study.context.molarMasses ? {
              molarMasses: entry.route.study.context.molarMasses
            }: {
            })
          },
          acceptedTargetId: entry.rankingSource.targets[0].id
        },
        economicScenario: entry.scenario
      };
    });
    const result = await rankCandidates({
      id: fresh('ranking'),
      method: {
        id: 'native:r1-' + (weighted ? 'score': 'pareto'),
        version: '1.0.0'
      },
      targets: [{
        id: 'comparison:r1'
      }],
      rows,
      metrics,
      objectives,
      constraints: [{
        id: 'history',
        kind: 'processing-history'
      }],
      constraintPolicy: 'strict',
      uncertaintyPolicy: 'declared-nominal',
      ...(weighted ? {
        weighted: rules
      }: {
      }),
      maxWork: 100000
    } satisfies RankingRequest, {
      contracts: this.services.contracts,
      createMoney: this.services.createMoney,
      createRational: this.services.createRational,
      economics: this.economics,
      signal: this.signal
    });
    this.#active();
    const target = result.targets[0],
    byId = new Map(entries.map(entry => [entry.row.id, entry.row])),
    accepted = new Set(target.frontier ?? []),
    dominated = new Set(target.dominated.map(row => row.id));
    const diagnostics = result.state === 'complete' ? []: [diagnostic('RANKING_INCOMPLETE', result.stop)];
    if (incompatibleContexts) diagnostics.push(diagnostic('INCOMPATIBLE_COMPARISON_CONTEXT', 'Unpartitioned scenario/product/property contexts differ; all supplied rows remain unknown'));
    if (weighted) {
      const ordered = (target.weightedOrder ?? []).flatMap(group => group.ids.map(id => {
        const row = byId.get(id);
        if (!row) throw new BridgeFault('INTERNAL_ERROR', 'Native score identity missing');
        const scored = checked(validators.validateEvaluationRow, {
          ...row,
          id: fresh('evaluation'),
          score: {
            status: 'known',
            value: group.score
          },
          provenance: provenance(row.provenance, 'native:r1-score', [row.id, result.requestId])
        });
        const original = this.evaluation(id);
        this.evaluations.set(scored.id, {
          ...original,
          row: scored
        });
        return scored;
      }));
      const ids = new Set((target.weightedOrder ?? []).flatMap(group => group.ids));
      return checked(validators.validateScoreResult, {
        ranked: this.state.issue('evaluation', ordered),
        unknown: this.state.issue('evaluation', entries.filter(entry => !ids.has(entry.row.id)).map(entry => entry.row)),
        formula: 'sum(weight * direction-adjusted normalized value), explicit lower/upper bounds and clipping; native method1.0.0',
        diagnostics
      });
    }
    return checked(validators.validateRankingResult, {
      frontier: this.state.issue('evaluation', entries.filter(entry => accepted.has(entry.row.id)).map(entry => entry.row)),
      dominated: this.state.issue('evaluation', entries.filter(entry => dominated.has(entry.row.id)).map(entry => entry.row)),
      unknown: this.state.issue('evaluation', entries.filter(entry => !accepted.has(entry.row.id) && !dominated.has(entry.row.id)).map(entry => entry.row)),
      diagnostics
    });
  }
}
