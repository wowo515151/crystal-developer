import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';
import { RationalArithmetic } from '../../core/src/rational.ts';
import { validateProductSpec, type NativeProductSpec } from '../../core/src/process.ts';
import { evaluateMaterialFlow, type FlowStock } from '../../core/src/material-flow.ts';
import { ownedCatalogueContracts } from '../../projects/src/owned-project-contracts.ts';
import { buildProducerIndex, indexData, type ProducerIndex } from '../../planner/src/index.ts';
import { planRoutes, type PlannerLimits } from '../../planner/src/search.ts';
import { EconomicsEngine } from '../../economics/src/evaluate.ts';
import { sha256Text } from './sha256.ts';
import type { ProposalBatch } from '../../candidates/src/proposals.ts';

type Candidate = ProposalBatch['candidates'][number];
type Cost = ReturnType<EconomicsEngine['scenario']>;
export interface CandidateRouteTarget {
  readonly compositionSHA256: string; readonly phaseSHA256: string; readonly structureSHA256: string;
  readonly speciesId: string; readonly targetId: string; readonly spec: NativeProductSpec;
}
export interface CandidateRouteOptions {
  readonly index: ProducerIndex; readonly cost: object; readonly targets: readonly CandidateRouteTarget[];
  readonly inventory: readonly FlowStock[]; readonly limits: PlannerLimits;
}
const costs = new WeakMap<object, Cost>();
const bindings = new WeakMap<object, { index: ProducerIndex; cost: Cost; targets: readonly CandidateRouteTarget[];
  inventory: readonly FlowStock[]; limits: PlannerLimits; identity: Readonly<{ catalogueSHA256: string; contextSHA256: string; costSHA256: string; targetsSHA256: string }> }>();
const arithmetic = () => new RationalArithmetic();
const engine = () => new EconomicsEngine(ownedCatalogueContracts);
const hash = (value: unknown) => sha256Text(canonical(value));
const fail = (code: string): never => { throw Object.assign(Error(code), { code }); };
const copy = <T>(value: T): T => structuredClone(value);
function wire<T>(value: T): T {
  inspectJson(value, { maxBytes: 2097152, maxNodes: 80000, maxDepth: 40, maxArrayLength: 20000 });
  return copy(value);
}
/** Native cost issuer. A serialized scenario is data, never an issued binding. */
export function createNativeRouteCostScenario(raw: unknown): object {
  const scenario = engine().scenario(wire(raw));
  const handle = Object.freeze({}); costs.set(handle, scenario); return handle;
}
/** Capture a validated finite catalogue, its context and explicit hypothetical target associations. */
export async function createCandidateRouteBinding(options: CandidateRouteOptions): Promise<object> {
  const source = indexData(options.index), cost = costs.get(options.cost);
  if (source.contracts !== ownedCatalogueContracts || !cost) return fail('NATIVE_ROUTE_BINDING_REQUIRED');
  const context = copy(source.context);
  const contextData = { equipment: context.equipment, molarMasses: context.molarMasses ?? [],
    reactions: [...context.reactionRecords].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0) };
  const catalogue = JSON.parse(source.source);
  const index = buildProducerIndex(catalogue, ownedCatalogueContracts, arithmetic, context);
  const targets = wire(options.targets), inventory = wire(options.inventory), limits = wire(options.limits);
  if (!Array.isArray(targets) || !targets.length || targets.length > 32) return fail('INVALID_ROUTE_TARGETS');
  const keys = new Set<string>();
  for (const target of targets) {
    if (Object.keys(target).length !== 6 || ![target.compositionSHA256, target.phaseSHA256, target.structureSHA256].every(h => /^[a-f0-9]{64}$/.test(h)) ||
        !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(target.targetId) || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(target.speciesId)) return fail('INVALID_ROUTE_TARGETS');
    validateProductSpec(target.spec);
    if (target.spec.target.phaseMatchPolicy !== 'exact' || !target.spec.target.phaseId) return fail('EXACT_PHASE_TARGET_REQUIRED');
    const key = [target.compositionSHA256, target.phaseSHA256, target.structureSHA256].join(':');
    if (keys.has(key)) return fail('AMBIGUOUS_ROUTE_TARGET');
    keys.add(key);
  }
  const identity = Object.freeze({ catalogueSHA256: await hash(catalogue), contextSHA256: await hash(contextData),
    costSHA256: await hash(cost), targetsSHA256: await hash({ targets, inventory, limits }) });
  const handle = Object.freeze({});
  bindings.set(handle, { index, cost, targets, inventory, limits, identity }); return handle;
}
export function candidateRouteBindingIdentity(handle: object) {
  const binding = bindings.get(handle); if (!binding) return fail('NATIVE_ROUTE_BINDING_REQUIRED');
  return binding.identity;
}
/** An explicit mapping is conditional planning data, never proof of synthesis or property admission. */
export async function assessCandidateRoute(candidate: Candidate, handle: object) {
  const b = bindings.get(handle); if (!b) return fail('NATIVE_ROUTE_BINDING_REQUIRED');
  const [compositionSHA256, phaseSHA256, structureSHA256] = await Promise.all([
    hash(candidate.composition), hash(candidate.phase), hash(candidate.structure),
  ]);
  const identity = { candidateId: candidate.id, compositionSHA256, phaseSHA256, structureSHA256, binding: b.identity };
  const target = b.targets.find(t => t.compositionSHA256 === compositionSHA256 && t.phaseSHA256 === phaseSHA256 && t.structureSHA256 === structureSHA256);
  if (!target) return { ...identity, status: 'unknown' as const, reason: 'CANDIDATE_TARGET_MAPPING_MISSING' };
  const species = indexData(b.index).species.find(s => s.speciesId === target.speciesId);
  if (!species || canonical(species.composition) !== canonical(candidate.composition) || species.phaseId !== candidate.phase.id ||
      target.spec.target.compositionId !== candidate.composition.id || target.spec.target.phaseId !== candidate.phase.id)
    return { ...identity, status: 'unknown' as const, reason: 'CANDIDATE_TARGET_IDENTITY_MISMATCH' };
  const data = indexData(b.index), context = data.context;
  const plan = await planRoutes(b.index, { id: 'plan:' + target.targetId, targets: [{ id: target.targetId, spec: target.spec }],
    inventory: b.inventory, unknownPolicy: 'keep', limits: b.limits }, {
    createArithmetic: arithmetic, context, now: () => performance.now(), yieldControl: async () => {}, digest: sha256Text,
  });
  const outcome = plan.outcomes[0];
  const routes = [];
  for (const route of [...outcome.routes, ...outcome.conditionalRoutes]) {
    const flow = evaluateMaterialFlow(route.scenario, ownedCatalogueContracts, arithmetic(), context);
    const cost = await engine().evaluate(b.cost, route.scenario, context);
    routes.push({ id: route.id, qualification: route.qualification, optimality: route.optimality, flow, cost });
  }
  return { ...identity, targetId: target.targetId, status: 'evaluated' as const, plan, routes,
    limitations: ['Hypothetical target association only; no established recipe or physical feasibility is inferred.',
      'Finite search and conditional costs do not establish market competitiveness or optimality.'] };
}
