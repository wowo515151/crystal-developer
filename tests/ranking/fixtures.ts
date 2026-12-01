import type { Phase } from '../../packages/contracts/generated/dtos.js';
import type { RankingRequest, RankingRow, RankingMetric, RankingObjective, RankingConstraint } from '../../packages/ranking/src/ranking.ts';
import type { PropertyRecord } from '../../packages/core/src/properties.ts';
import type { MaterialFlowScenario } from '../../packages/core/src/material-flow.ts';
import { densityFixture } from '../properties/cases.ts';
import { costScenario, contextFixture, quote } from '../economics/fixtures.ts';
import { scenario } from '../material-flow/fixtures.ts';
/** JSON-only first-party fixture copy preserves already-declared DTO tuple/readonly shape. */
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
export const zeroTolerance = { absolute: '0', relative: '0' };
export function phase(id = 'phase:fixture', compositionId = 'composition:fixture'): Phase { return { id, kind: 'phase', compositionId, formulaLabel: 'synthetic', label: id, structureIds: [], provenance: copy(densityFixture().provenance) }; }
export function property(id: string, phaseId: string, metric: number, value: number): PropertyRecord { return { ...copy(densityFixture()), id, subject: { kind: 'phase', id: phaseId }, conditions: { temperature: { value: 300 + metric * 100, unit: 'K' }, pressure: { value: 101325, unit: 'Pa' }, form: 'powder' }, value: { kind: 'scalar', value: { status: 'known', value } } }; }
export function metric(i: number): RankingMetric { return { id: 'metric:' + i, kind: 'property', query: { propertyId: 'density', unit: 'kg/m3', conditions: { temperature: { value: 300 + i * 100, unit: 'K' }, pressure: { value: 101325, unit: 'Pa' }, form: 'powder' } } }; }
export function objective(i: number, direction: RankingObjective['direction'] = 'minimize'): RankingObjective { return { id: 'objective:' + i, metricId: 'metric:' + i, direction, transform: { kind: 'identity' }, tolerance: zeroTolerance }; }
export function row(id: string, vector: readonly number[]): RankingRow { const p = phase('phase:' + id, 'composition:' + id); return { id, targetId: 'target:one', phase: p, properties: vector.map((value, i) => ({ metricId: 'metric:' + i, record: property('observation:' + id + ':' + i, p.id, i, value) })) }; }
export function request(vectors: readonly (readonly number[])[] = [[1, 4], [2, 2], [4, 1], [3, 3]]): RankingRequest { const count = vectors[0]?.length ?? 2; return { id: 'ranking:literal', method: { id: 'ranking:conservative-finite-pareto', version: '1' }, targets: [{ id: 'target:one' }], rows: vectors.map((v, i) => row('row:' + i, v)), metrics: Array.from({ length: count }, (_, i) => metric(i)), objectives: Array.from({ length: count }, (_, i) => objective(i)), constraints: [], constraintPolicy: 'strict', uncertaintyPolicy: 'declared-nominal', maxWork: 100000 }; }
export function minimum(value = '2'): RankingConstraint { return { id: 'constraint:minimum', kind: 'bound', metricId: 'metric:0', relation: 'minimum', lower: value, tolerance: zeroTolerance }; }
export function economicRow(id: string, batchCost: string): RankingRow {
  const base = scenario(), flow: MaterialFlowScenario = { ...copy(base), stocks: base.stocks.map(stock => ({ ...copy(stock), offered: { ...stock.offered, value: '10' } })) }, costs = costScenario();
  for (const price of costs.stockPrices) { price.replacement = quote('0'); price.purchase = quote('0'); }
  for (const category of costs.categories) if (category.status === 'rates') for (const rate of category.rates) rate.quote = quote(rate.id === 'rate:overhead' ? batchCost : '0');
  const nativeContext = contextFixture(flow);
  return { id, targetId: 'target:one', phase: phase('phase:water', 'composition:water'), properties: [], flow: { source: flow, context: { equipment: nativeContext.equipment, molarMasses: nativeContext.molarMasses ?? [] }, acceptedTargetId: 'target:water' }, economicScenario: costs };
}
export function economicRequest(costs = ['10', '2']): RankingRequest { const base = costScenario(); return { ...request([[1]]), rows: costs.map((v, i) => economicRow('cost-row:' + i, v)), metrics: [{ id: 'metric:0', kind: 'economic', field: 'batchCost', unit: 'currency/batch', context: { currency: 'CAD', scenarioId: base.id, scenarioVersion: base.version, priceDate: base.priceDate, scaleBasis: base.production.scaleBasis, acceptedMassKg: '0.036', form: 'powder', grade: 'fixture-grade' } }], objectives: [objective(0)] }; }
