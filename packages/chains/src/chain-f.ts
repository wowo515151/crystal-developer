import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';
import { catalogueSnapshot, type NativeCatalogue, type NativeRecipeStudy } from '../../data/src/catalogue.ts';
import type { PackSource } from '../../data/src/pack.ts';
import { createOwnedProjectStore, ownedCatalogueContracts, ownedProjectSchemaPins } from '../../projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend, validatePortableProject, type ProjectDocument } from '../../projects/src/store.ts';
import { evaluateMaterialFlow, speciesAmountBasis, type MaterialFlowContext, type MaterialFlowScenario } from '../../core/src/material-flow.ts';
import { RationalArithmetic } from '../../core/src/rational.ts';
import { EconomicsEngine } from '../../economics/src/evaluate.ts';
import { type CostScenario } from '../../economics/src/scenario.ts';
import { buildProducerIndex } from '../../planner/src/index.ts';
import { planRoutes } from '../../planner/src/search.ts';
import { executePlannedChain, freezeChain, orderTypedChain, type TypedChainDefinition } from './chain-executor.ts';
import { validateUnsuccessfulChainNode } from './chain-outcome.ts';
import { sha256Text } from './sha256.ts';
import { rankBoundChainF, snapshotChainFComparison, type ChainFComparisonInput } from './chain-f-comparison.ts';
import type { FinancialContext, RankingRow } from '../../ranking/src/ranking.ts';

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const hash = (value: unknown) => sha256Text(canonical(value));
function requireF(condition: unknown, message: string): asserts condition {
  if (!condition) throw Object.assign(new Error('Chain F: ' + message), { code: 'VALIDATION_FAILED' });
}
function exact(value: unknown, keys: string[]): asserts value is Record<string, any> {
  requireF(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)), 'unexpected fields');
}
const contextWire = (context: MaterialFlowContext) => ({
  equipment: context.equipment, molarMasses: context.molarMasses ?? [], reactions: [...context.reactionRecords]
});
const contextFrom = (wire: ReturnType<typeof contextWire>): MaterialFlowContext => ({
  equipment: wire.equipment, molarMasses: wire.molarMasses, reactionRecords: new Map(wire.reactions)
});
export const chainFOperators = freezeChain({
  'route-plan@1': { input: 'material-route-case@1', output: 'selected-route-evidence@1', kind: 'operator', method: 'native-bounded-route-planner@1' },
  'material-flow@1': { input: 'selected-route-evidence@1', output: 'material-flow-evidence@1', kind: 'operator', method: 'native-material-flow@1' },
  'conditional-cost@1': { input: 'material-flow-evidence@1', output: 'conditional-cost-evidence@1', kind: 'operator', method: 'native-conditional-cost@1' }
} as const);
export const chainFUnknowns = ['conversion', 'recovery', 'acceptance', 'energy', 'prices'] as const;
type UnknownInput = typeof chainFUnknowns[number];
export interface ChainFSource {
  catalogueId: string; catalogueVersion: string; manifestSHA256: string; catalogueSHA256: string;
  studyId: string; specimenId: string; phaseId: string; recipeId: string; producerId: string;
  operationId: string; targetId: string; productForm: string; quantityBasis: string;
  manifestSources: PackSource[];
  sourceBindingSHA256: string;
}
export interface ChainFCase {
  source: ChainFSource; unreported: UnknownInput[]; flowSHA256: string; scenarioSHA256: string;
  contextSHA256: string; caseSHA256: string;
}
type BoundCase = { ref: ChainFCase; flow: MaterialFlowScenario; scenario: CostScenario; context: MaterialFlowContext;
  planning: Pick<NativeRecipeStudy, 'catalogue' | 'request' | 'costFlow' | 'costScenario' | 'binding'> };
const projectId = 'chain-f-study';
const projectServices = { hash: sha256Text, timestamp: () => new Date().toISOString() };
export function chainFDefinition(): TypedChainDefinition {
  return { schemaVersion: 1, id: 'chainF', nodes: [
    { id: 'route', operator: 'route-plan@1', parameters: {}, binding: { input: 'case' } },
    { id: 'flow', operator: 'material-flow@1', parameters: {}, binding: { node: 'route', port: 'result' } },
    { id: 'cost', operator: 'conditional-cost@1', parameters: {}, binding: { node: 'flow', port: 'result' } }
  ], outputs: ['cost'], limits: { maxNodes: 3, concurrency: 2, timeoutMs: 10000, runTimeoutMs: 30000 } };
}
function planDefinition(raw: unknown, inputs: Record<string, ChainFCase>) {
  inspectJson(raw, { maxBytes: 32768, maxDepth: 12, maxNodes: 1024 });
  inspectJson(inputs, { maxBytes: 32768, maxDepth: 12, maxNodes: 1024 });
  const definition = copy(raw) as TypedChainDefinition;
  exact(definition, ['schemaVersion','id','nodes','outputs','limits']);
  exact(definition.limits, ['maxNodes','concurrency','timeoutMs','runTimeoutMs']);
  const { maxNodes, concurrency, timeoutMs, runTimeoutMs } = definition.limits;
  requireF(definition.schemaVersion === 1 && typeof definition.id === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(definition.id) &&
    Number.isSafeInteger(maxNodes) && maxNodes >= 1 && maxNodes <= 16 &&
    Number.isSafeInteger(concurrency) && concurrency >= 1 && concurrency <= 4 &&
    Number.isSafeInteger(timeoutMs) && timeoutMs >= 1 && timeoutMs <= 30000 &&
    Number.isSafeInteger(runTimeoutMs) && runTimeoutMs >= 1 && runTimeoutMs <= 60000 &&
    Array.isArray(definition.nodes) && definition.nodes.length >= 1 && definition.nodes.length <= maxNodes &&
    Array.isArray(definition.outputs) && Object.keys(inputs).length === 1 && Object.hasOwn(inputs, 'case'), 'invalid definition or limits');
  for (const node of definition.nodes) {
    exact(node, ['id','operator','parameters','binding']);
    requireF(Object.hasOwn(chainFOperators, node.operator), 'unknown operator');
    exact(node.parameters, []);
  }
  const order = orderTypedChain(definition.nodes, definition.outputs, chainFOperators, (_node, input, port) => {
    requireF(input === 'case' && port === 'material-route-case@1', 'incompatible input port');
  });
  return { definition, order };
}
/** Host-owned source bindings. Only a verified native synthetic catalogue can issue cases.
 * The wire contains identities and declarations, never callbacks or native authority. */
export class ChainFService {
  #catalogue: NativeCatalogue;
  #issued = new Map<string, BoundCase>();
  #runs = new WeakMap<object, BoundCase>();
  #comparisons = new WeakMap<object, { request: ReturnType<typeof snapshotChainFComparison>;
    runs: Awaited<ReturnType<ChainFService['run']>>[] }>();
  #economics = new EconomicsEngine(ownedCatalogueContracts);
  constructor(catalogue: NativeCatalogue) {
    const snapshot = catalogueSnapshot(catalogue);
    requireF(snapshot.coverage.state === 'complete-needed-kinds' && snapshot.coverage.content === 'synthetic', 'complete synthetic catalogue required');
    this.#catalogue = catalogue;
  }
  async describe(studyId: string): Promise<ChainFSource> {
    requireF(typeof studyId === 'string' && studyId.length <= 160, 'invalid study identity');
    const study = this.#catalogue.studies().find(item => item.id === studyId);
    requireF(study, 'unknown source study');
    const snapshot = catalogueSnapshot(this.#catalogue);
    const specimen = this.#catalogue.get('specimens', study.specimenId);
    const phase = this.#catalogue.get('phases', study.phaseId);
    requireF(specimen.kind === 'specimen' && specimen.phaseId === study.phaseId &&
      specimen.processingHistoryIds.length === 1 && specimen.processingHistoryIds[0] === study.recipeId &&
      study.binding.outputSpecimenId === specimen.id && study.binding.processingHistoryIds[0] === study.recipeId &&
      study.binding.allowedProducerIds.length === 1 && study.costFlow.operations.length === 1 &&
      study.costFlow.operations[0].id === study.binding.stableCostOperationId &&
      study.costFlow.operations[0].recipe.id === study.recipeId, 'specimen/phase/history/recipe mismatch');
    const targets = study.costFlow.targets.filter(target => study.costScenario.acceptedTargetIds.includes(target.id));
    requireF(targets.length === 1 && study.costScenario.acceptedTargetIds.length === 1, 'one exact accepted target required');
    const target = targets[0], form = target.spec.form;
    requireF(phase.kind === 'phase' && phase.compositionId === target.spec.target.compositionId &&
      target.spec.target.phaseMatchPolicy === 'exact' && target.spec.target.phaseId === study.phaseId &&
      form.status === 'known' && form.value === specimen.form && target.withdrawals.length > 0 &&
      target.spec.acceptedQuantity.status === 'known' && target.spec.acceptedQuantity.value.basis === target.withdrawals[0].amount.basis &&
      target.withdrawals.every(item => item.amount.basis === target.withdrawals[0].amount.basis), 'target form/phase/basis mismatch');
    for (const price of study.costScenario.stockPrices) {
      const stock = study.costFlow.stocks.find(item => item.id === price.stockId);
      requireF(stock && price.speciesId === stock.species.speciesId && price.compositionId === stock.species.composition.id &&
        price.formulaBasis === stock.species.composition.basis && price.quantityBasis === speciesAmountBasis(stock.species) &&
        stock.state.grade.status === 'known' && price.grade === stock.state.grade.value, 'price identity or basis mismatch');
    }
    const identity = { catalogueId: snapshot.manifest.id, catalogueVersion: snapshot.manifest.version,
      manifestSHA256: snapshot.coverage.manifestSHA256, catalogueSHA256: snapshot.hash, studyId: study.id,
      specimenId: study.specimenId, phaseId: study.phaseId, recipeId: study.recipeId, producerId: study.binding.allowedProducerIds[0],
      operationId: study.binding.stableCostOperationId, targetId: target.id, productForm: form.value,
      quantityBasis: target.withdrawals[0].amount.basis,
      manifestSources: snapshot.manifest.sources.map(source => ({ ...source })) };
    const sourceBindingSHA256 = await hash({ identity, binding: study.binding, catalogue: study.catalogue,
      request: study.request, flow: study.costFlow, scenario: study.costScenario, context: contextWire(study.context) });
    return freezeChain({ ...identity, sourceBindingSHA256 });
  }
  async bind(source: ChainFSource, unreported: UnknownInput[] = []): Promise<ChainFCase> {
    inspectJson(source, { maxBytes: 16384, maxDepth: 8, maxNodes: 256 });
    exact(source, ['catalogueId','catalogueVersion','manifestSHA256','catalogueSHA256','studyId','specimenId','phaseId','recipeId',
      'producerId','operationId','targetId','productForm','quantityBasis','manifestSources','sourceBindingSHA256']);
    requireF(Array.isArray(unreported) && unreported.length <= chainFUnknowns.length &&
      new Set(unreported).size === unreported.length && unreported.every(key => chainFUnknowns.includes(key)), 'invalid unknown declarations');
    const declared = [...unreported];
    const expected = await this.describe(source.studyId);
    requireF(canonical(source) === canonical(expected), 'source identity mismatch');
    const study = this.#catalogue.studies().find(item => item.id === source.studyId)!;
    const flow = copy(study.costFlow) as any, scenario = copy(study.costScenario) as any;
    const unknowns = chainFUnknowns.filter(key => declared.includes(key));
    const missing = (reason: string) => ({ status: 'unknown', reasons: ['Declared scenario: ' + reason + ' not supplied'] });
    for (const key of unknowns) {
      if (key === 'conversion' || key === 'recovery' || key === 'acceptance') flow.operations[0].recipe.steps[0].fractions[key] = missing(key);
      if (key === 'energy') scenario.categories = scenario.categories.map((category: any) => category.category === 'energy'
        ? { category: 'energy', ...missing('energy') } : category);
      if (key === 'prices') for (const price of scenario.stockPrices) {
        price.replacement = missing('replacement price'); price.purchase = missing('purchase price');
        if (price.historical) price.historical = missing('historical price');
      }
    }
    if (unknowns.length) { scenario.id = 'scenario:chain-f:' + unknowns.join('-'); scenario.label = 'sensitivity'; }
    const normalizedScenario = this.#economics.scenario(scenario);
    const wire = copy(contextWire(study.context));
    const identity = { source: expected, unreported: unknowns, flowSHA256: await hash(flow),
      scenarioSHA256: await hash(normalizedScenario), contextSHA256: await hash(wire) };
    const ref = freezeChain({ ...identity, caseSHA256: await hash(identity) });
    this.#issued.set(ref.caseSHA256, { ref, flow: freezeChain(flow), scenario: normalizedScenario, context: contextFrom(freezeChain(wire)),
      planning: freezeChain(copy({ catalogue: study.catalogue, request: study.request, costFlow: study.costFlow,
        costScenario: study.costScenario, binding: study.binding })) });
    return ref;
  }
  #resolve(ref: ChainFCase): BoundCase {
    const bound = ref && this.#issued.get(ref.caseSHA256);
    requireF(bound && canonical(bound.ref) === canonical(ref), 'case not issued by this host');
    return bound;
  }
  async run(raw: unknown, rawInputs: Record<string, ChainFCase>, signal?: AbortSignal) {
    const { definition, order } = planDefinition(raw, rawInputs), inputs = copy(rawInputs);
    this.#resolve(inputs.case);
    const plan = freezeChain({ definition, inputs, order, definitionSHA256: await hash(definition), inputsSHA256: await hash(inputs) });
    const bound = this.#resolve(inputs.case);
    const result = await executePlannedChain(plan, async (node, parent, taskSignal) => {
      const method = chainFOperators[node.operator as keyof typeof chainFOperators].method;
      const lineage = { caseSHA256: bound.ref.caseSHA256, sourceBindingSHA256: bound.ref.source.sourceBindingSHA256,
        specimenId: bound.ref.source.specimenId, phaseId: bound.ref.source.phaseId, recipeId: bound.ref.source.recipeId,
        productForm: bound.ref.source.productForm, targetId: bound.ref.source.targetId, quantityBasis: bound.ref.source.quantityBasis };
      if (node.operator === 'route-plan@1') {
        const arithmetic = () => new RationalArithmetic();
        const index = buildProducerIndex(bound.planning.catalogue, ownedCatalogueContracts, arithmetic, bound.context);
        const planned = await planRoutes(index, bound.planning.request, { context: bound.context, createArithmetic: arithmetic,
          digest: sha256Text, now: () => performance.now(), yieldControl: async () => {}, signal: taskSignal });
        const candidates = planned.outcomes.flatMap(outcome => [...outcome.routes, ...outcome.conditionalRoutes])
          .filter(route => route.producerIds.length === 1 && route.producerIds[0] === bound.ref.source.producerId);
        requireF(candidates.length === 1, 'unique source-bound native route unavailable');
        const selected = candidates[0], scenario = copy(selected.scenario) as any;
        requireF(scenario.operations.length === 1 && canonical(scenario.operations[0].recipe) ===
          canonical(bound.planning.costFlow.operations[0].recipe), 'selected recipe mismatch');
        scenario.operations[0].id = bound.ref.source.operationId;
        requireF(canonical(scenario) === canonical(bound.planning.costFlow), 'planned flow differs from the source-bound cost flow');
        const value = { lineage, routeId: selected.id, producerIds: selected.producerIds, purchaseIds: selected.purchaseIds,
          qualification: selected.qualification, optimality: selected.optimality };
        return { value, receipt: { method, lineage, sourceFlowSHA256: await hash(bound.planning.costFlow),
          requestSHA256: await hash(bound.planning.request), catalogueSHA256: bound.ref.source.catalogueSHA256 } };
      }
      if (node.operator === 'material-flow@1') {
        const route = parent?.artifact?.value as { lineage: typeof lineage } | undefined;
        requireF(route && canonical(route.lineage) === canonical(lineage), 'route lineage mismatch');
        const flow = evaluateMaterialFlow(bound.flow, ownedCatalogueContracts, new RationalArithmetic(), bound.context);
        const value = { lineage, flow };
        return { value, receipt: { method, lineage, inputSHA256: parent!.artifact!.sha256,
          flowSHA256: bound.ref.flowSHA256, contextSHA256: bound.ref.contextSHA256 } };
      }
      const prior = parent?.artifact?.value as { lineage: typeof lineage; flow: { scenarioId: string } } | undefined;
      requireF(prior && canonical(prior.lineage) === canonical(lineage) && prior.flow.scenarioId === bound.flow.id, 'flow lineage mismatch');
      const cost = await this.#economics.evaluate(bound.scenario, bound.flow, bound.context);
      return { value: { lineage, cost }, receipt: { method, lineage, inputSHA256: parent!.artifact!.sha256,
        scenarioSHA256: bound.ref.scenarioSHA256, flowSHA256: bound.ref.flowSHA256, contextSHA256: bound.ref.contextSHA256,
        limitations: 'Conditional synthetic scenario; no manufacturing, market or physical qualification.' } };
    }, signal);
    this.#runs.set(result, bound);
    return result;
  }
  /** Export only an actual result issued by this service. No imported data acquires authority. */
  async exportProject(result: Awaited<ReturnType<ChainFService['run']>>) {
    const bound = this.#runs.get(result);
    requireF(bound, 'native result not issued by this host');
    const evidence = { kind: 'chain-f-native', case: bound.ref, sourceStudy: bound.planning, effective: {
      flow: bound.flow, scenario: bound.scenario, context: contextWire(bound.context)
    }, result };
    const source = canonical(bound.ref.source), inputs = { case: bound.ref };
    const document: ProjectDocument = {
      source: { documentId: 'chain-f-source', revision: 1, source, hash: await sha256Text(source) },
      input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1.0.0',
        schemaHash: ownedProjectSchemaPins.JsonRecord, inputs: copy(inputs) as any, hash: await sha256Text(JSON.stringify(inputs)) },
      packs: [], priceOverrides: {}, authoredRecords: [{ ...copy(evidence), sha256: await hash(evidence) }] as any, preferences: {}
    };
    const store = createOwnedProjectStore(new MemoryProjectBackend(), projectServices);
    await store.create(projectId, 'Conditional synthetic route study', document);
    return store.export(projectId);
  }
  /** Inspect and rebind against the exact currently available scientific contracts.
   * This does not run a chain or recover execution authority from the project. */
  async prepareReplay(project: string, signal?: AbortSignal) {
    requireF(!signal?.aborted, 'replay cancelled');
    const { evidence } = await reopenChainFProject(project);
    const source = await this.describe(evidence.case.source.studyId);
    const current = await this.bind(source, [...evidence.case.unreported]);
    const definition = chainFDefinition();
    requireF(!signal?.aborted && canonical(current) === canonical(evidence.case) &&
      canonical(definition) === canonical(evidence.result.definition) &&
      await hash(definition) === evidence.result.definitionSHA256 &&
      await hash({ case: current }) === evidence.result.inputsSHA256,
      'retained scientific or data version is unavailable');
    return freezeChain({ protocol: 'chain-f-replay@2', source, case: current, definition,
      definitionSHA256: evidence.result.definitionSHA256, inputsSHA256: evidence.result.inputsSHA256,
      operatorContractsSHA256: await hash(chainFOperators),
      model: 'none-declared', runtimeIdentity: 'not-pinned', scientificQualification: false });
  }
  /** Only closed source declarations enter; all rows and financial inputs are host-owned. */
  async compare(raw: unknown, signal?: AbortSignal) {
    const request = snapshotChainFComparison(raw);
    const active = () => requireF(!signal?.aborted, 'comparison cancelled');
    const inputs: ChainFComparisonInput[] = [];
    const runs: Awaited<ReturnType<ChainFService['run']>>[] = [];
    for (const selection of request.cases) {
      active();
      const source = await this.describe(selection.studyId);
      const ref = await this.bind(source, [...selection.unknowns]);
      active();
      const result = await this.run(chainFDefinition(), { case: ref }, signal);
      active();
      runs.push(result);
      const bound = this.#resolve(ref);
      const phase = this.#catalogue.get('phases', source.phaseId);
      const specimen = this.#catalogue.get('specimens', source.specimenId);
      requireF(phase.kind === 'phase' && specimen.kind === 'specimen', 'comparison source unavailable');
      const target = bound.flow.targets.find(item => item.id === source.targetId);
      const cost = (result.outputs[0]?.artifact?.value as { cost?: any } | undefined)?.cost;
      const form = target?.spec.form, grade = target?.spec.grade;
      let context: FinancialContext | null = null;
      if (cost?.acceptedMassKg.status === 'known' && form?.status === 'known' && grade?.status === 'known') {
        context = { currency: cost.currency, scenarioId: bound.scenario.id, scenarioVersion: bound.scenario.version,
          priceDate: cost.priceDate, scaleBasis: bound.scenario.production.scaleBasis,
          acceptedMassKg: cost.acceptedMassKg.value, form: form.value, grade: grade.value };
      }
      const product = target ? (({ id: _id, ...spec }) => spec)(target.spec) : null;
      const row: RankingRow = { id: source.studyId, targetId: 'chain-f:target', phase, specimen, properties: [],
        processingBinding: { catalogue: bound.planning.catalogue,
          operationProducers: [{ operationId: source.operationId, producerId: source.producerId }] },
        flow: { source: bound.flow, context: { equipment: bound.context.equipment, molarMasses: bound.context.molarMasses },
          acceptedTargetId: source.targetId }, economicScenario: bound.scenario };
      inputs.push({ studyId: source.studyId, ref, result, row, context, product, scenario: bound.scenario });
    }
    const comparison = await rankBoundChainF(request, inputs, signal);
    active();
    this.#comparisons.set(comparison, { request, runs });
    return comparison;
  }
  async exportComparison(result: Awaited<ReturnType<ChainFService['compare']>>) {
    const retained = this.#comparisons.get(result);
    requireF(retained, 'comparison not issued by this host');
    const projects = await Promise.all(retained.runs.map(run => this.exportProject(run)));
    const body = { kind: 'chain-f-comparison-v1', request: retained.request, projects, comparison: result };
    const source = canonical(retained.request);
    const document: ProjectDocument = {
      source: { documentId: 'chain-f-comparison-source', revision: 1, source, hash: await sha256Text(source) },
      input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1.0.0',
        schemaHash: ownedProjectSchemaPins.JsonRecord, inputs: copy(retained.request) as any,
        hash: await sha256Text(JSON.stringify(retained.request)) },
      packs: [], priceOverrides: {}, authoredRecords: [{ ...copy(body), sha256: await hash(body) }] as any, preferences: {}
    };
    const store = createOwnedProjectStore(new MemoryProjectBackend(), projectServices);
    await store.create('chain-f-comparison', 'Conditional synthetic alternative comparison', document);
    return store.export('chain-f-comparison');
  }
}

/** Validate retained bindings and hashes as inert evidence. This neither reruns the chain
 * nor issues native case or result authority to the receiving host. */
export async function reopenChainFProject(text: string) {
  const store = createOwnedProjectStore(new MemoryProjectBackend(), projectServices);
  const project = await validatePortableProject(text, store.services);
  requireF(project.id === projectId, 'foreign project');
  let evidence: any;
  await store.import(text, projectId, async envelope => {
    const doc = envelope.revisions.at(-1)!.document;
    requireF(doc.authoredRecords.length === 1, 'one evidence record required');
    const record = doc.authoredRecords[0];
    exact(record, ['kind','case','sourceStudy','effective','result','sha256']);
    const { sha256, ...body } = record;
    requireF(body.kind === 'chain-f-native' && await hash(body) === sha256, 'evidence digest mismatch');
    const ref = body.case as unknown as ChainFCase, effective = body.effective as any, result = body.result as any, sourceStudy = body.sourceStudy as any;
    exact(ref, ['source','unreported','flowSHA256','scenarioSHA256','contextSHA256','caseSHA256']);
    exact(effective, ['flow','scenario','context']);
    exact(sourceStudy, ['catalogue','request','costFlow','costScenario','binding']);
    const { caseSHA256, ...caseBody } = ref;
    const { sourceBindingSHA256, ...sourceIdentity } = ref.source;
    requireF(await hash(caseBody) === caseSHA256 && await hash(effective.flow) === ref.flowSHA256 &&
      await hash(effective.scenario) === ref.scenarioSHA256 && await hash(effective.context) === ref.contextSHA256 &&
      await hash({ identity: sourceIdentity, binding: sourceStudy.binding, catalogue: sourceStudy.catalogue,
        request: sourceStudy.request, flow: sourceStudy.costFlow, scenario: sourceStudy.costScenario,
        context: effective.context }) === sourceBindingSHA256 &&
      doc.source.source === canonical(ref.source) && doc.input.schemaId === 'urn:crystal:v1:JsonRecord' &&
      doc.input.schemaVersion === '1.0.0' && doc.input.schemaHash === ownedProjectSchemaPins.JsonRecord &&
      canonical(doc.input.inputs) === canonical({ case: ref }) && result.executionKind === 'native' &&
      canonical(result.inputs) === canonical({ case: ref }) && await hash(result.inputs) === result.inputsSHA256 &&
      await hash(result.definition) === result.definitionSHA256, 'source or execution binding mismatch');
    const planned = planDefinition(result.definition, result.inputs);
    requireF(Array.isArray(result.results) && result.results.length === planned.order.length && Array.isArray(result.outputs) &&
      result.outputs.length === planned.definition.outputs.length, 'invalid result records');
    const lineage = { caseSHA256: ref.caseSHA256, sourceBindingSHA256: ref.source.sourceBindingSHA256,
      specimenId: ref.source.specimenId, phaseId: ref.source.phaseId, recipeId: ref.source.recipeId,
      productForm: ref.source.productForm, targetId: ref.source.targetId, quantityBasis: ref.source.quantityBasis };
    for (const [index, node] of result.results.entries()) {
      requireF(node.id === planned.order[index] && ['succeeded','failed','cancelled','timed-out','skipped'].includes(node.status), 'node identity mismatch');
      if (node.status === 'succeeded') {
        const definition = planned.definition.nodes.find(item => item.id === node.id)!;
        const method = chainFOperators[definition.operator as keyof typeof chainFOperators].method;
        requireF(node.artifact && node.receipt && node.receipt.method === method &&
          canonical(node.artifact.value.lineage) === canonical(lineage) && canonical(node.receipt.lineage) === canonical(lineage) &&
          await hash(node.artifact.value) === node.artifact.sha256, 'node artifact or method mismatch');
        if ('node' in definition.binding) {
          const parentId = definition.binding.node;
          const parent = result.results.find((item: any) => item.id === parentId);
          requireF(parent?.status === 'succeeded' && node.receipt.inputSHA256 === parent.artifact.sha256, 'node input mismatch');
        }
      } else {
        const definition = planned.definition.nodes.find(item => item.id === node.id)!;
        const parentId = 'node' in definition.binding ? definition.binding.node : null;
        const parent = parentId ? result.results.find((item: any) => item.id === parentId) : undefined;
        validateUnsuccessfulChainNode(node, parent);
      }
    }
    for (const [index, output] of result.outputs.entries()) requireF(output.id === planned.definition.outputs[index] &&
      result.results.some((node: unknown) => canonical(node) === canonical(output)), 'output mismatch');
    evidence = freezeChain(copy(body));
  });
  requireF(evidence, 'missing evidence');
  return freezeChain({ trust: 'integrity-checked-untrusted' as const, evidence });
}

/** Inspect comparison custody only. Embedded projects never issue native cases or runs. */
export async function reopenChainFComparison(text: string) {
  requireF(typeof text === 'string' && new TextEncoder().encode(text).length <= 2097152, 'comparison package exceeds limit');
  const store = createOwnedProjectStore(new MemoryProjectBackend(), projectServices);
  const project = await validatePortableProject(text, store.services);
  requireF(project.id === 'chain-f-comparison', 'foreign comparison project');
  let evidence: any;
  await store.import(text, 'chain-f-comparison', async envelope => {
    const doc = envelope.revisions.at(-1)!.document;
    requireF(doc.authoredRecords.length === 1, 'one comparison record required');
    const record = doc.authoredRecords[0];
    exact(record, ['kind','request','projects','comparison','sha256']);
    const { sha256, ...body } = record;
    requireF(body.kind === 'chain-f-comparison-v1' && await hash(body) === sha256, 'comparison digest mismatch');
    const request = snapshotChainFComparison(body.request);
    const projects = body.projects as unknown as string[];
    requireF(Array.isArray(projects) && projects.length === request.cases.length, 'comparison project count mismatch');
    const individual = await Promise.all(projects.map(project => reopenChainFProject(project)));
    for (const [index, entry] of individual.entries()) {
      const ref = entry.evidence.case;
      requireF(ref.source.studyId === request.cases[index].studyId &&
        canonical(ref.unreported) === canonical(request.cases[index].unknowns), 'comparison case mismatch');
    }
    const comparison = body.comparison as any;
    exact(comparison, ['version','request','rows','ranking','counts']);
    requireF(comparison.version === 1 && canonical(comparison.request) === canonical(request) &&
      Array.isArray(comparison.rows) && comparison.rows.length === individual.length &&
      doc.source.source === canonical(request) && doc.input.schemaId === 'urn:crystal:v1:JsonRecord' &&
      doc.input.schemaVersion === '1.0.0' && doc.input.schemaHash === ownedProjectSchemaPins.JsonRecord &&
      canonical(doc.input.inputs) === canonical(request), 'comparison request mismatch');
    for (const [index, row] of comparison.rows.entries()) {
      exact(row, ['studyId','caseSHA256','status','reason']);
      requireF(row.studyId === request.cases[index].studyId &&
        row.caseSHA256 === individual[index].evidence.case.caseSHA256 &&
        ['submitted','unavailable','incompatible'].includes(row.status) &&
        (row.status === 'submitted' ? row.reason === null : typeof row.reason === 'string'), 'comparison row mismatch');
    }
    const submitted = comparison.rows.filter((row: any) => row.status === 'submitted').map((row: any) => row.studyId);
    exact(comparison.counts, ['requested','processed','comparable','excluded']);
    const comparableCount = comparison.ranking?.targets?.[0]?.rows?.filter((row: any) => row.category === 'comparable').length ?? 0;
    requireF(comparison.counts.requested === individual.length && comparison.counts.processed === individual.length &&
      comparison.counts.comparable === comparableCount && comparison.counts.excluded === individual.length - comparableCount,
      'comparison denominator mismatch');
    if (!submitted.length) requireF(comparison.ranking === null, 'unexpected ranking');
    else {
      const ranking = comparison.ranking;
      requireF(ranking && ranking.method.id === 'native:chain-f-comparison' && ranking.method.version === '1' &&
        ['complete','incomplete','cancelled'].includes(ranking.state) && Array.isArray(ranking.targets) &&
        ranking.targets.length === 1 && ranking.targets[0].targetId === 'chain-f:target' &&
        Array.isArray(ranking.targets[0].rows) && ranking.targets[0].rows.length === submitted.length,
        'ranking envelope mismatch');
      const target = ranking.targets[0];
      for (const row of target.rows) {
        const index = request.cases.findIndex(item => item.studyId === row.id);
        requireF(index >= 0 && submitted.includes(row.id), 'ranking source mismatch');
        const cost = (individual[index].evidence.result.outputs[0]?.artifact?.value as any)?.cost;
        const rankedCost = row.sources?.economic;
        if (!rankedCost) {
          requireF(['unprocessed','failed','missing','conditional','incompatible','financial-partial'].includes(row.category) &&
            row.score === null && row.scoreStatus !== 'known' && Object.keys(row.objectives ?? {}).length === 0 &&
            !Object.values(row.metrics ?? {}).some((metric: any) => metric?.status === 'known'), 'missing ranking evidence mismatch');
          if (row.category === 'unprocessed') requireF(ranking.state !== 'complete' && row.sources?.phase === null &&
            row.sources.specimen === null && row.sources.processing === null && row.sources.flow === null &&
            Array.isArray(row.sources.properties) && row.sources.properties.length === 0 &&
            Array.isArray(row.checks) && row.checks.length === 0, 'invalid unprocessed ranking row');
          else {
            if (row.sources?.phase) requireF(row.sources.phase.id === individual[index].evidence.case.source.phaseId, 'phase mismatch');
            if (row.sources?.specimen) requireF(row.sources.specimen.id === individual[index].evidence.case.source.specimenId, 'specimen mismatch');
          }
          continue;
        }
        requireF(cost && rankedCost && rankedCost.outputHash === cost.outputHash &&
          rankedCost.scenarioHash === cost.scenarioHash && rankedCost.sourceFlowHash === cost.sourceFlowHash &&
          row.sources?.specimen?.id === individual[index].evidence.case.source.specimenId &&
          row.sources?.phase?.id === individual[index].evidence.case.source.phaseId, 'ranking evidence mismatch');
        for (const objective of request.objectives) {
          const metric = row.metrics?.[objective.field];
          if (metric?.status === 'known') requireF(cost[objective.field].status === 'known' &&
            metric.value === cost[objective.field].value, 'ranking metric mismatch');
        }
      }
      requireF(new Set(target.rows.map((row: any) => row.id)).size === submitted.length, 'duplicate ranking row');
      if (ranking.state !== 'complete') requireF(target.frontier === null && target.weightedOrder === null &&
        target.dominated.length === 0 && target.exactTies.length === 0, 'partial frontier cannot be published');
      else {
        const comparable = new Set(target.rows.filter((row: any) => row.category === 'comparable').map((row: any) => row.id));
        requireF(Array.isArray(target.frontier) && target.frontier.every((id: string) => comparable.has(id)), 'invalid frontier');
        for (const group of target.weightedOrder ?? []) for (const id of group.ids) {
          const row = target.rows.find((item: any) => item.id === id);
          requireF(comparable.has(id) && row.scoreStatus === 'known' && row.score === group.score, 'invalid score group');
        }
      }
    }
    evidence = freezeChain(copy(body));
  });
  requireF(evidence, 'missing comparison');
  return freezeChain({ trust: 'integrity-checked-untrusted' as const, evidence });
}
