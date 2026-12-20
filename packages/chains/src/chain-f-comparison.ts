import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';
import { RationalArithmetic } from '../../core/src/rational.ts';
import { FinancialArithmetic } from '../../economics/src/decimal.ts';
import { EconomicsEngine } from '../../economics/src/evaluate.ts';
import { ownedCatalogueContracts } from '../../projects/src/owned-project-contracts.ts';
import { rankCandidates, type FinancialContext, type RankingRow, type RankingObjective, type WeightedRule, type RankingResult } from '../../ranking/src/ranking.ts';
import { chainFUnknowns, type ChainFCase, type ChainFService } from './chain-f.ts';
import { freezeChain } from './chain-executor.ts';

export type ChainFComparisonField = 'costPerKgAccepted' | 'batchCost' | 'purchaseCashOutlay';
export interface ChainFComparisonRequest {
  readonly version: 1;
  readonly cases: readonly { readonly studyId: string; readonly unknowns: readonly typeof chainFUnknowns[number][] }[];
  readonly objectives: readonly { readonly field: ChainFComparisonField; readonly direction: 'minimize' | 'maximize';
    readonly tolerance: { readonly absolute: string; readonly relative: string } }[];
  readonly weighted: readonly { readonly field: ChainFComparisonField; readonly weight: string; readonly lower: string;
    readonly upper: string; readonly clipping: 'clamp' | 'reject' }[] | null;
}
const fields: readonly string[] = ['costPerKgAccepted','batchCost','purchaseCashOutlay'];
function check(value: unknown, message: string): asserts value {
  if (!value) throw Object.assign(new Error('Chain F comparison: ' + message), { code: 'VALIDATION_FAILED' });
}
function exact(value: unknown, keys: string[]): asserts value is Record<string, any> {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)), 'unexpected fields');
}
export function snapshotChainFComparison(raw: unknown): ChainFComparisonRequest {
  inspectJson(raw, { maxBytes: 8192, maxDepth: 8, maxNodes: 256 });
  const request = JSON.parse(JSON.stringify(raw));
  exact(request, ['version','cases','objectives','weighted']);
  check(request.version === 1 && Array.isArray(request.cases) && request.cases.length === 2 &&
    Array.isArray(request.objectives) && request.objectives.length >= 1 && request.objectives.length <= 3, 'invalid bounds');
  for (const row of request.cases) {
    exact(row, ['studyId','unknowns']);
    check(['synthetic:reference:pellet-a','synthetic:reference:pellet-b'].includes(row.studyId) &&
      Array.isArray(row.unknowns) && row.unknowns.length <= chainFUnknowns.length &&
      new Set(row.unknowns).size === row.unknowns.length && row.unknowns.every((key: any) => chainFUnknowns.includes(key)), 'invalid source');
    row.unknowns = chainFUnknowns.filter(key => row.unknowns.includes(key));
  }
  check(new Set(request.cases.map((row: any) => row.studyId)).size === 2, 'duplicate source');
  const money = new FinancialArithmetic();
  for (const objective of request.objectives) {
    exact(objective, ['field','direction','tolerance']);
    exact(objective.tolerance, ['absolute','relative']);
    check(fields.includes(objective.field) && ['minimize','maximize'].includes(objective.direction) &&
      [objective.tolerance.absolute, objective.tolerance.relative].every((v: any) => typeof v === 'string' && /^\d{1,12}(\.\d{1,12})?$/.test(v)), 'invalid objective');
    check(money.compare(objective.tolerance.relative, '1') < 0, 'relative tolerance must be below one');
  }
  check(new Set(request.objectives.map((o: any) => o.field)).size === request.objectives.length, 'duplicate objective');
  if (request.weighted !== null) {
    check(Array.isArray(request.weighted) && request.weighted.length === request.objectives.length, 'invalid weights');
    let total = '0';
    for (const rule of request.weighted) {
      exact(rule, ['field','weight','lower','upper','clipping']);
      check(request.objectives.some((o: any) => o.field === rule.field) && ['clamp','reject'].includes(rule.clipping) &&
        [rule.weight,rule.lower,rule.upper].every((v: any) => typeof v === 'string' && /^-?\d{1,12}(\.\d{1,12})?$/.test(v)), 'invalid weighted rule');
      check(money.compare(rule.weight, '0') >= 0 && money.compare(rule.lower, rule.upper) < 0, 'invalid weight or bounds');
      total = money.add(total, rule.weight);
    }
    check(new Set(request.weighted.map((r: any) => r.field)).size === request.weighted.length &&
      money.compare(total, '1') === 0, 'duplicate weights or sum differs from one');
  }
  return freezeChain(request) as ChainFComparisonRequest;
}
export interface ChainFComparisonInput {
  readonly studyId: string; readonly ref: ChainFCase;
  readonly result: Awaited<ReturnType<ChainFService['run']>>;
  readonly row: RankingRow;
  readonly context: FinancialContext | null;
  readonly product: unknown;
  readonly scenario: unknown;
}
/** Exact comparison of already-projected declarations; this grants no source authority. */
export function compatibleChainFContexts(values: readonly { context: unknown; product: unknown; scenario: unknown }[]) {
  return new Set(values.map(value => canonical({ context: value.context, product: value.product, scenario: value.scenario }))).size <= 1;
}
/** Internal adapter: callers must obtain inputs from the host-owned Chain F service. */
export async function rankBoundChainF(request: ChainFComparisonRequest, inputs: readonly ChainFComparisonInput[], signal?: AbortSignal) {
  const entries = inputs.map(input => {
    const cost = input.result.outputs[0]?.artifact?.value as { cost?: any } | undefined;
    const available = !!cost?.cost && cost.cost.financiallyRankable && cost.cost.completeness === 'scenario_total' && !!input.context;
    const reason = available ? null : !cost?.cost ? 'Native cost output unavailable' :
      !input.context ? 'Accepted mass, form or grade unavailable' :
        'Financial result is not rankable: ' + (cost.cost.missing ?? []).join('; ');
    return { input, available, reason };
  });
  const incompatible = !compatibleChainFContexts(entries.filter(e => e.available).map(e => e.input));
  const rows = entries.map(e => ({ studyId: e.input.studyId, caseSHA256: e.input.ref.caseSHA256,
    status: !e.available ? 'unavailable' as const : incompatible ? 'incompatible' as const : 'submitted' as const,
    reason: !e.available ? e.reason : incompatible ? 'Financial or product contexts differ' : null }));
  const eligible = incompatible ? [] : entries.filter(e => e.available).map(e => e.input);
  let ranking: RankingResult | null = null;
  if (eligible.length) {
    const context = eligible[0].context!;
    const metrics = request.objectives.map(o => ({ id: o.field, kind: 'economic' as const, field: o.field,
      unit: o.field === 'costPerKgAccepted' ? 'currency/kg_accepted' as const : 'currency/batch' as const, context }));
    const objectives: RankingObjective[] = request.objectives.map(o => ({ id: o.field, metricId: o.field,
      direction: o.direction, tolerance: o.tolerance, transform: { kind: 'identity' } }));
    const weighted: WeightedRule[] | undefined = request.weighted?.map(w => ({ objectiveId: w.field, weight: w.weight,
      lower: w.lower, upper: w.upper, clipping: w.clipping })) ?? undefined;
    ranking = await rankCandidates({ id: 'chain-f:comparison', method: { id: 'native:chain-f-comparison', version: '1' },
      targets: [{ id: 'chain-f:target' }], rows: eligible.map(e => e.row), metrics, objectives,
      constraints: [{ id: 'history', kind: 'processing-history' }], constraintPolicy: 'strict',
      uncertaintyPolicy: 'declared-nominal', ...(weighted ? { weighted } : {}), maxWork: 100000 }, {
      contracts: ownedCatalogueContracts, createMoney: () => new FinancialArithmetic(),
      createRational: () => new RationalArithmetic(), economics: new EconomicsEngine(ownedCatalogueContracts), signal
    });
  }
  const comparable = ranking?.targets[0].rows.filter(row => row.category === 'comparable').length ?? 0;
  const counts = { requested: request.cases.length, processed: inputs.length, comparable,
    excluded: request.cases.length - comparable };
  return freezeChain({ version: 1 as const, request, rows, ranking, counts });
}
