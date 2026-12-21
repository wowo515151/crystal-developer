import type { ArtifactSummary, JsonRecord, JsonValue, SourceSnapshot } from '../../../packages/contracts/generated/dtos.js';
import type { MaterialFlowScenario } from '../../../packages/core/src/material-flow.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';

export interface LinkedSelection { readonly rowId?: string; readonly routeId?: string; readonly evaluationId?: string; readonly materialId?: string; readonly phaseId?: string; readonly specimenId?: string; readonly structureId?: string }
export interface DataArtifact { readonly id: string; readonly hash: string; readonly rowType: string; readonly count: number }
export interface PageRequest { readonly offset: number; readonly limit: number; readonly expectedHash?: string; readonly expectedCount?: number }
export interface ScientificPage { readonly summary: ArtifactSummary; readonly source: SourceSnapshot; readonly rowType: string; readonly format: 'json' | 'table'; readonly rows: readonly JsonRecord[]; readonly offset: number; readonly limit: number; readonly total: number; readonly truncated: boolean }
export type ReadScientificPage = (id: string, request: PageRequest) => Promise<ScientificPage>;
/** Bind every native export chunk to the requested immutable artifact and run. */
export function checkResultTransferPage(page: {
  artifactId: string; runId: string; offset: number; limit: number; total: number; truncated: boolean;
}, summary: Pick<ArtifactSummary, 'id' | 'runId'>, offset: number, total?: number): void {
  if (page.artifactId !== summary.id || page.runId !== summary.runId || page.offset !== offset || page.limit !== 1000
    || !Number.isSafeInteger(page.total) || page.total < 0 || page.total > scientificViewLimits.exportBytes
    || (total !== undefined && page.total !== total)) throw new Error('Native export chunk identity or count changed.');
}
export const scientificViewLimits = Object.freeze({ pageSize: 50, maxRows: 10000, maxColumns: 32, maxPoints: 2000, maxNodes: 256, maxEdges: 512, exportBytes: 2097152 });
export function record(value: unknown): value is JsonRecord { return Boolean(value && typeof value === 'object' && !Array.isArray(value)); }
export function cellText(value: unknown): string { if (value === undefined) return 'unavailable'; if (value === null) return 'unknown'; return typeof value === 'object' ? JSON.stringify(value) : String(value); }
export function selectionFor(row: JsonRecord): LinkedSelection {
  const result: Record<string, string> = {}; for (const key of ['routeId', 'materialId', 'phaseId', 'specimenId', 'structureId']) if (typeof row[key] === 'string') result[key] = row[key];
  if (typeof row.id === 'string') { result.rowId = row.id; if (record(row.cost) && typeof row.routeId === 'string') result.evaluationId = row.id; }
  return result;
}
export function isSelected(row: JsonRecord, selection?: LinkedSelection): boolean { return Boolean(selection && typeof row.id === 'string' && [selection.rowId, selection.evaluationId, selection.routeId, selection.materialId, selection.structureId].includes(row.id)); }
/** This projection is display-only. It never replaces exact source financial strings. */
export function plotNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || value.length > 256 || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)) return null;
  const number = Number(value); if (!Number.isFinite(number) || number === 0 && /[1-9]/.test(value.split(/[eE]/)[0])) return null;
  return number;
}
export function dataArtifact(value: unknown): DataArtifact | null {
  if (!record(value)) return null;
  if (typeof value.id !== 'string' || typeof value.hash !== 'string' || !/^[a-f0-9]{64}$/.test(value.hash) || typeof value.rowType !== 'string' || !Number.isSafeInteger(value.count) || typeof value.count !== 'number' || value.count < 0 || value.count > scientificViewLimits.maxRows) throw new Error('Invalid immutable table artifact binding');
  return { id: value.id, hash: value.hash, rowType: value.rowType, count: value.count };
}
export async function checkedPage(read: ReadScientificPage, data: DataArtifact, offset: number): Promise<ScientificPage> {
  const page = await read(data.id, { offset, limit: scientificViewLimits.pageSize, expectedHash: data.hash, expectedCount: data.count });
  if (page.summary.id !== data.id || page.summary.hash !== data.hash || page.rowType !== data.rowType || page.format !== 'table' || page.total !== data.count || page.offset !== offset || page.rows.length !== Math.min(scientificViewLimits.pageSize, Math.max(0, data.count - offset)) || page.truncated !== (offset + page.rows.length < data.count)) throw new Error('Immutable table page binding/count mismatch');
  return page;
}
export async function completeTableJSON(read: ReadScientificPage, data: DataArtifact): Promise<string> {
  const rows: JsonRecord[] = [];
  if (data.count === 0) await checkedPage(read, data, 0);
  for (let offset = 0; offset < data.count; offset += scientificViewLimits.pageSize) { const page = await checkedPage(read, data, offset); rows.push(...page.rows); inspectJson(rows, { maxBytes: scientificViewLimits.exportBytes, maxArrayLength: scientificViewLimits.maxRows, maxNodes: 100000 }); }
  return JSON.stringify(rows);
}
function pathValue(row: JsonRecord, path: string): JsonValue { let value: JsonValue = row; for (const part of path.split('.')) { if (!record(value) || !Object.hasOwn(value, part)) return null; value = value[part]; } return record(value) ? value.status === 'known' ? value.value ?? null : null : value; }
export function verifiedPlotContext(points: readonly { id: string; x: JsonValue; y: JsonValue }[], rows: readonly JsonRecord[], xField: string, yField: string): string {
  if (points.length !== rows.length) throw new Error('Plot count differs from immutable backing rows');
  const ids = new Map<string, JsonRecord>(); for (const row of rows) { if (typeof row.id !== 'string' || ids.has(row.id)) throw new Error('Plot requires unique actual row identities'); ids.set(row.id, row); }
  const seen = new Set<string>();
  for (const point of points) { const row = ids.get(point.id); if (!row || seen.has(point.id) || JSON.stringify(pathValue(row, xField)) !== JSON.stringify(point.x) || JSON.stringify(pathValue(row, yField)) !== JSON.stringify(point.y)) throw new Error('Plot point differs from its exact immutable row'); seen.add(point.id); }
  const context = rows.map(row => {
    const parts: JsonRecord = {};
    if ([xField, yField].some(field => field.startsWith('cost.'))) { const cost = row.cost; if (!record(cost) || typeof cost.currency !== 'string' || typeof cost.priceDate !== 'string' || typeof cost.quantityBasis !== 'string') throw new Error('Actual cost currency/date/basis context unavailable'); parts.cost = { currency: cost.currency, priceDate: cost.priceDate, basis: cost.quantityBasis }; }
    if ([xField, yField].some(field => field.startsWith('properties.'))) { const properties = row.properties; if (!record(properties) || !record(properties.conditions) || !Object.keys(properties.conditions).length) throw new Error('Actual physical condition context unavailable'); parts.conditions = properties.conditions; }
    return JSON.stringify(parts);
  });
  if (new Set(context).size > 1) throw new Error('Plot rows have incompatible currency/date/basis or physical condition contexts; use exact tables');
  return context[0] ?? 'Empty retained result set';
}
export interface DisplayGraphNode { readonly id: string; readonly sourceId: string; readonly label: string; readonly kind: 'material' | 'operation' | 'product'; readonly x: number; readonly y: number }
export interface DisplayGraphEdge { readonly id: string; readonly source: string; readonly target: string; readonly label: string }
/** A display of the supplied selected topology, never route search or inferred chemistry. */
export function routeGraph(source: MaterialFlowScenario): { nodes: DisplayGraphNode[]; edges: DisplayGraphEdge[]; rows: JsonRecord[] } {
  const nodes: DisplayGraphNode[] = [], edges: DisplayGraphEdge[] = [], rows: JsonRecord[] = [], lots = new Map<string, string>();
  const row = (value: unknown) => { inspectJson(value, { maxBytes: 2097152, maxNodes: 100000 }); rows.push(JSON.parse(JSON.stringify(value)) as JsonRecord); };
  const add = (sourceId: string, label: string, kind: DisplayGraphNode['kind'], x: number, y: number) => { const id = 'node-' + nodes.length; nodes.push({ id, sourceId, label, kind, x, y }); return id; };
  const edge = (from: string | undefined, to: string | undefined, label: string) => { if (!from || !to) throw new Error('Route graph contains an unresolved actual lot'); edges.push({ id: 'edge-' + edges.length, source: from, target: to, label }); };
  source.stocks.forEach((stock, index) => { lots.set(stock.id, add(stock.id, (stock.species.composition.formulaLabel ?? stock.species.speciesId) + '\n' + (stock.species.phaseId ?? 'phase unknown'), 'material', 0, index * 100)); row({ id: stock.id, kind: 'offered material', speciesId: stock.species.speciesId, phaseId: stock.species.phaseId ?? null, amount: stock.offered.value, unit: stock.offered.unit, basis: stock.offered.basis, form: stock.state.form, grade: stock.state.grade, purity: stock.state.purity }); });
  source.operations.forEach((operation, index) => {
    const op = add(operation.id, operation.recipe.steps[0].operation + '\n' + operation.extent.value + ' ' + operation.extent.unit, 'operation', 220 + index * 240, 100);
    row({ id: operation.id, kind: 'operation', recipeId: operation.recipe.id, reactionId: operation.reaction?.id ?? null, extent: operation.extent.value, unit: operation.extent.unit, basis: operation.extent.basis, fractions: operation.recipe.steps[0].fractions, evidence: operation.recipe.evidence });
    operation.outputs.forEach((output, i) => { const state = operation.recipe.states.find(state => state.id === output.stateId); if (!state) throw new Error('Route output state is unresolved'); lots.set(output.lotId, add(output.lotId, (state.speciesId ?? 'species unknown') + '\n' + (state.identity.status === 'known' ? state.identity.value.phaseId ?? 'phase unknown' : 'identity unknown'), 'material', 340 + index * 240, i * 100)); row({ id: output.lotId, kind: output.disposition, stateId: state.id, speciesId: state.speciesId ?? null, phase: state.identity, form: state.form, grade: state.grade, purity: state.purity }); });
    // Add lot nodes first; edges are connected below after all declared lots exist.
    operation.outputs.forEach(output => { const state = operation.recipe.states.find(state => state.id === output.stateId), term = operation.reaction?.products.find(term => term.kind === 'material' && term.species.speciesId === state?.speciesId); edge(op, lots.get(output.lotId), term ? 'coefficient ' + term.coefficient + '; ' + output.disposition : output.disposition); });
  });
  source.operations.forEach(operation => { const op = nodes.find(node => node.kind === 'operation' && node.sourceId === operation.id)!; operation.feeds.forEach(feed => { edge(lots.get(feed.lotId), op.id, feed.amount.value + ' ' + feed.amount.unit + '\n' + feed.amount.basis); row({ id: operation.id + ':' + feed.stateId + ':' + feed.lotId, kind: 'required AND feed', operationId: operation.id, lotId: feed.lotId, stateId: feed.stateId, amount: feed.amount.value, unit: feed.amount.unit, basis: feed.amount.basis }); }); });
  source.targets.forEach((target, index) => { const node = add(target.id, target.id + '\naccepted product', 'product', 420 + source.operations.length * 240, index * 100); target.withdrawals.forEach(withdrawal => edge(lots.get(withdrawal.lotId), node, withdrawal.amount.value + ' ' + withdrawal.amount.unit + '\n' + withdrawal.amount.basis)); row({ id: target.id, kind: 'accepted target request', product: target.spec, withdrawals: target.withdrawals }); });
  return { nodes, edges, rows };
}
