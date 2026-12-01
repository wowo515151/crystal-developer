import { checkedPage, completeTableJSON, plotNumber, routeGraph, verifiedPlotContext, type DataArtifact, type ReadScientificPage } from '../../apps/web/src/scientific-view-data.ts';
import { scenario } from '../material-flow/fixtures.ts';
function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
export async function scientificDataChecks(read: ReadScientificPage, data: DataArtifact): Promise<string[]> {
  const checks: string[] = [];
  assert(plotNumber('123.00000000000000000001') === 123 && plotNumber(null) === null && plotNumber('Infinity') === null && plotNumber('1e999') === null && plotNumber('1e-999') === null && plotNumber('0e-999') === 0, 'Display projection bounds/unknown handling changed'); checks.push('display-only numeric projection rejects unknown nonfinite overflow and underflow');
  const last = await checkedPage(read, data, 150); assert(last.rows.length === 1 && last.rows[0].id === 'fixture:row:150' && last.truncated === false && last.total === 151, 'Actual retained final page mismatch'); checks.push('actual authorized immutable table pages beyond100 rows with exact total');
  const exported = JSON.parse(await completeTableJSON(read, data)); assert(exported.length === 151 && exported.every((row: { exact: string }) => row.exact === '123.00000000000000000001'), 'Exact decimal or complete export rows changed'); checks.push('complete bounded export retains151 original exact decimal strings');
  let mismatch = false; try { await checkedPage(read, { ...data, hash: '0'.repeat(64) }, 0); } catch { mismatch = true; } assert(mismatch, 'Pinned wrong hash accepted'); checks.push('wrong immutable table hash rejects before display');
  mismatch = false; try { await checkedPage(read, { ...data, count: 150 }, 0); } catch { mismatch = true; } assert(mismatch, 'Pinned wrong total accepted'); checks.push('wrong declared row count rejects before display');
  const nativeRows = [{ id: 'row:a', cost: { currency: 'CAD', priceDate: '2026-11-30', quantityBasis: 'kg_accepted', perKgAccepted: { status: 'known', value: '123.00000000000000000001' } }, properties: { zt: { status: 'known', value: 1 }, conditions: { temperatureK: 500 } } }];
  const points = [{ id: 'row:a', x: '123.00000000000000000001', y: 1 }];
  assert(verifiedPlotContext(points, nativeRows, 'cost.perKgAccepted', 'properties.zt').includes('CAD'), 'Actual plot context absent');
  for (const kind of ['point', 'currency', 'condition']) {
    const rows = JSON.parse(JSON.stringify(nativeRows)); const changedPoints = JSON.parse(JSON.stringify(points));
    if (kind === 'point') changedPoints[0].x = '123';
    if (kind !== 'point') { rows.push({ ...JSON.parse(JSON.stringify(rows[0])), id: 'row:b' }); changedPoints.push({ ...points[0], id: 'row:b' }); if (kind === 'currency') rows[1].cost.currency = 'USD'; else rows[1].properties.conditions.temperatureK = 501; }
    let rejected = false; try { verifiedPlotContext(changedPoints, rows, 'cost.perKgAccepted', 'properties.zt'); } catch { rejected = true; } assert(rejected, 'Plot mismatch did not fail: ' + kind);
  }
  checks.push('plot points bind exact rows and reject mixed currency or physical conditions');
  const source = scenario(), before = JSON.stringify(source), graph = routeGraph(source);
  const operation = graph.nodes.find(node => node.kind === 'operation'); assert(operation && graph.edges.filter(edge => edge.target === operation.id).length === 2, 'Actual AND inputs collapsed');
  assert(graph.rows.filter(row => row.kind === 'required AND feed').length === 2 && graph.edges.length === 4 && JSON.stringify(source) === before, 'Route projection changed exact topology or source'); checks.push('route projection retains2 AND inputs distinct operation/output target edges and exact source');
  return checks;
}
