import React, { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ArtifactSummary, JsonRecord, JsonValue, Structure } from '../../../packages/contracts/generated/dtos.js';
import type { MaterialFlowScenario } from '../../../packages/core/src/material-flow.ts';
import * as validators from '../../../packages/contracts/generated/validators.mjs';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { cellText, checkedPage, completeTableJSON, dataArtifact, plotNumber, record, routeGraph, scientificViewLimits, selectionFor, verifiedPlotContext,
  type LinkedSelection, type ReadScientificPage } from './scientific-view-data.ts';
import './scientific-views.css';
const Rows = lazy(() => import('./scientific-table.tsx'));
export type { LinkedSelection, ReadScientificPage } from './scientific-view-data.ts';
export interface ScientificViewProps {
  readonly descriptor: JsonValue; readonly summary: ArtifactSummary; readonly readPage?: ReadScientificPage;
  readonly selection?: LinkedSelection; readonly onSelect?: (selection: LinkedSelection) => void;
  readonly renderCrystal?: (props: { structure: Structure; unitCell: boolean; repeat: readonly [number, number, number] }) => ReactNode;
  readonly onLifecycle?: (event: { renderer: 'chartjs' | 'cytoscape'; phase: 'created' | 'destroyed' }) => void;
}
function JsonDetails({ label, value }: { label: string; value: unknown }) { const [open, setOpen] = useState(false); return <details onToggle={event => setOpen(event.currentTarget.open)}><summary>{label}</summary>{open && <pre>{JSON.stringify(value, null, 2)}</pre>}</details>; }
function rowsFrom(value: unknown): JsonRecord[] { if (!Array.isArray(value) || value.length > scientificViewLimits.maxRows || !value.every(record)) throw new Error('Bounded immutable record rows required'); return value; }
function download(text: string, name: string) { const url = URL.createObjectURL(new Blob([text], { type: 'application/json' })), link = document.createElement('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 0); }
function InlineRows({ rows, ...props }: { rows: readonly JsonRecord[]; selection?: LinkedSelection; onSelect?: (selection: LinkedSelection) => void }) {
  const [offset, setOffset] = useState(0), page = rows.slice(offset, offset + scientificViewLimits.pageSize);
  return <><Suspense fallback={<p>Loading table behavior…</p>}><Rows rows={page} offset={offset} total={rows.length} {...props}/></Suspense><nav aria-label="Retained rows pages"><button disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 50))}>Previous page</button><button disabled={offset + page.length >= rows.length} onClick={() => setOffset(offset + 50)}>Next page</button></nav></>;
}
function TablePanel({ descriptor, readPage, selection, onSelect }: { descriptor: JsonRecord; readPage?: ReadScientificPage; selection?: LinkedSelection; onSelect?: (selection: LinkedSelection) => void }) {
  const binding = useMemo(() => dataArtifact(descriptor.dataArtifact), [descriptor.dataArtifact]), [offset, setOffset] = useState(0), [page, setPage] = useState<readonly JsonRecord[]>([]), [error, setError] = useState(''), [loading, setLoading] = useState(false), [exporting, setExporting] = useState(false);
  const inline = record(descriptor.table) && Array.isArray(descriptor.table.rows) ? rowsFrom(descriptor.table.rows) : null;
  const preview = record(descriptor.preview) && Array.isArray(descriptor.preview.rows) ? rowsFrom(descriptor.preview.rows) : [];
  useEffect(() => { setOffset(0); }, [binding?.id, binding?.hash]);
  useEffect(() => {
    let current = true; setError(''); setPage([]);
    if (!binding || !readPage) return;
    setLoading(true); void checkedPage(readPage, binding, offset).then(value => { if (current) setPage(value.rows); }, failure => { if (current) setError(failure instanceof Error ? failure.message : 'Immutable page unavailable'); }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [binding?.id, binding?.hash, binding?.count, binding?.rowType, readPage, offset]);
  const exportJSON = async () => { setExporting(true); setError(''); try { if (binding && readPage) download(await completeTableJSON(readPage, binding), 'immutable-table.json'); else if (inline) download(JSON.stringify(inline), 'authored-inline-table.json'); } catch (failure) { setError(failure instanceof Error ? failure.message : 'Complete export unavailable'); } finally { setExporting(false); } };
  if (!binding) return <><p role="status">{inline ? 'Complete small authored table; its provenance is retained.' : 'Retained preview only. The full collection is unavailable after run cleanup; this is not an exhaustive table.'}</p><InlineRows rows={inline ?? preview} selection={selection} onSelect={onSelect}/>{inline && <button onClick={() => void exportJSON()} disabled={exporting}>Download exact table JSON</button>}</>;
  return <><p>{binding.count} immutable rows · {binding.rowType} · SHA-256 <code>{binding.hash}</code></p>{!readPage && <p role="alert">Native artifact paging is unavailable. The preview is not a complete dataset.</p>}{loading && <p role="status">Loading immutable page…</p>}{error && <p role="alert">{error}</p>}
    <Suspense fallback={<p>Loading table behavior…</p>}><Rows rows={page} offset={offset} total={binding.count} selection={selection} onSelect={onSelect}/></Suspense>
    <nav aria-label="Immutable table pages"><button disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>Previous page</button><button disabled={loading || !readPage || offset + page.length >= binding.count} onClick={() => setOffset(offset + 50)}>Next page</button><button disabled={!readPage || exporting} onClick={() => void exportJSON()}>{exporting ? 'Exporting bounded complete data…' : 'Download exact complete table JSON'}</button></nav></>;
}
interface DisplayPoint { readonly id: string; readonly x: JsonValue; readonly y: JsonValue }
function PlotPanel({ descriptor, readPage, selection, onSelect, onLifecycle }: { descriptor: JsonRecord; readPage?: ReadScientificPage; selection?: LinkedSelection; onSelect?: (selection: LinkedSelection) => void; onLifecycle?: ScientificViewProps['onLifecycle'] }) {
  const canvas = useRef<HTMLCanvasElement>(null), [status, setStatus] = useState('Loading plot…');
  const [verified, setVerified] = useState<{ rows: readonly JsonRecord[]; context: string } | null>(null);
  const points = useMemo(() => { const values = rowsFrom(descriptor.points); return values.map((row, index): DisplayPoint => ({ id: typeof row.id === 'string' ? row.id : 'unidentified-point-' + index, x: row.x ?? null, y: row.y ?? null })); }, [descriptor.points]);
  const highlights = Array.isArray(descriptor.highlightIds) ? descriptor.highlightIds.filter((value): value is string => typeof value === 'string') : [];
  const x = record(descriptor.x) ? descriptor.x : {}, y = record(descriptor.y) ? descriptor.y : {};
  useEffect(() => {
    let cancelled = false; setVerified(null); setStatus('Verifying immutable plot rows and condition context…');
    if (points.length > scientificViewLimits.maxPoints) { setStatus('Plot exceeds the 2000-point display bound. Complete retained data remain available below.'); return; }
    void (async () => {
      const binding = dataArtifact(descriptor.dataArtifact); if (!binding || !readPage) throw new Error('Full immutable backing rows and condition context are unavailable; retained point values are not exhaustive evidence');
      const actualRows: JsonRecord[] = [];
      for (let offset = 0; offset < binding.count; offset += scientificViewLimits.pageSize) { const page = await checkedPage(readPage, binding, offset); if (cancelled) return; actualRows.push(...page.rows); }
      const context = verifiedPlotContext(points, actualRows, String(x.field), String(y.field));
      if (!cancelled) setVerified({ rows: actualRows, context });
    })().catch(failure => { if (!cancelled) setStatus('Plot unavailable: ' + (failure instanceof Error ? failure.message : 'backing data failed') + '. Exact data remain usable.'); });
    return () => { cancelled = true; };
  }, [points, descriptor.dataArtifact, readPage, x.field, y.field]);
  useEffect(() => {
    let cancelled = false, chart: { destroy(): void } | undefined;
    const element = canvas.current; if (!element || !verified) return;
    void (async () => {
      if (!element.getContext('2d')) throw new Error('Canvas 2D is unavailable');
      const mod = await import('chart.js'); if (cancelled) return;
      mod.Chart.register(mod.ScatterController, mod.LineController, mod.PointElement, mod.LineElement, mod.LinearScale, mod.Tooltip);
      const segments: { x: number; y: number; id: string }[][] = []; let segment: { x: number; y: number; id: string }[] = [];
      for (const point of points) { const px = plotNumber(point.x), py = plotNumber(point.y); if (px === null || py === null) { if (descriptor.kind === 'line' && segment.length) { segments.push(segment); segment = []; } continue; } segment.push({ x: px, y: py, id: point.id }); }
      if (segment.length) segments.push(segment);
      const datasets = segments.map(values => ({ data: values, borderColor: '#31705a', backgroundColor: '#31705a', pointRadius: values.map(point => highlights.includes(point.id) || selection?.rowId === point.id || selection?.evaluationId === point.id ? 7 : 4) }));
      chart = new mod.Chart(element, { type: descriptor.kind === 'line' ? 'line' : 'scatter', data: { datasets }, plugins: [{ id: 'crystal-owned-lifecycle', afterDestroy: () => onLifecycle?.({ renderer: 'chartjs', phase: 'destroyed' }) }], options: { animation: false, responsive: true, maintainAspectRatio: false, devicePixelRatio: Math.min(devicePixelRatio || 1, 2), parsing: false,
        scales: { x: { type: 'linear', title: { display: true, text: cellText(x.field) + ' [' + cellText(x.unit) + ']' } }, y: { type: 'linear', title: { display: true, text: cellText(y.field) + ' [' + cellText(y.unit) + ']' } } },
        onClick: (_event, active) => { const point = active[0] && segments[active[0].datasetIndex]?.[active[0].index], actual = point && verified.rows.find(row => row.id === point.id); if (actual) onSelect?.(selectionFor(actual)); } } });
      onLifecycle?.({ renderer: 'chartjs', phase: 'created' }); element.dataset.renderer = 'chartjs'; setStatus('Display-only numeric projection; source order retained, no aggregation/downsampling. Unknown or overflow/underflow points are excluded; line segments do not bridge gaps. Actual common context: ' + verified.context);
    })().catch(failure => { if (!cancelled) setStatus('Plot unavailable: ' + (failure instanceof Error ? failure.message : 'renderer failed') + '. Exact data remain usable.'); });
    return () => { cancelled = true; chart?.destroy(); delete element.dataset.renderer; };
  }, [points, verified, descriptor.kind, x.field, x.unit, y.field, y.unit, descriptor.highlightIds, selection?.rowId, selection?.evaluationId, onSelect, onLifecycle]);
  const rows: JsonRecord[] = points.map(point => ({ id: point.id, x: point.x, y: point.y, status: plotNumber(point.x) === null || plotNumber(point.y) === null ? 'unknown or outside numeric display range' : 'displayable; exact values retained' }));
  return <><div className="scientific-chart"><canvas ref={canvas} role="img" aria-label={String(descriptor.kind) + ' plot; exact keyboard-accessible values follow'}/></div><p role="status">{status}</p><p>X: {cellText(x.field)} [{cellText(x.unit)}] · Y: {cellText(y.field)} [{cellText(y.unit)}]. Numeric rendering never enters ranking or financial arithmetic.</p><InlineRows rows={rows} selection={selection} onSelect={value => { const actual = verified?.rows.find(row => row.id === value.rowId); onSelect?.(actual ? selectionFor(actual) : value); }}/></>;
}
function RoutesPanel({ descriptor, selection, onSelect, onLifecycle }: { descriptor: JsonRecord; selection?: LinkedSelection; onSelect?: (selection: LinkedSelection) => void; onLifecycle?: ScientificViewProps['onLifecycle'] }) {
  const host = useRef<HTMLDivElement>(null), [status, setStatus] = useState('Loading selected-route graph…');
  const selectNode = useRef<((selection?: LinkedSelection) => void) | undefined>(undefined), latestSelection = useRef(selection); latestSelection.current = selection;
  const route = record(descriptor.route) ? descriptor.route : {};
  const projection = useMemo(() => { try { if (!record(descriptor.graph) || !Array.isArray(descriptor.graph.stocks) || !Array.isArray(descriptor.graph.operations) || !Array.isArray(descriptor.graph.targets)) throw new Error('Actual selected route topology is absent'); return { data: routeGraph(descriptor.graph as unknown as MaterialFlowScenario) }; } catch (failure) { return { error: failure instanceof Error ? failure.message : 'Route data malformed' }; } }, [descriptor.graph]);
  useEffect(() => {
    let cancelled = false, graph: { destroy(): void; removeAllListeners(): unknown; resize(): unknown } | undefined, observer: ResizeObserver | undefined;
    const element = host.current, data = projection.data; if (!element || !data) return;
    if (data.nodes.length > scientificViewLimits.maxNodes || data.edges.length > scientificViewLimits.maxEdges) { setStatus('Graph exceeds the bounded visual profile. The same route remains in the accessible table.'); return; }
    void (async () => {
      if (!document.createElement('canvas').getContext('2d')) throw new Error('Canvas 2D is unavailable');
      const { default: cytoscape } = await import('cytoscape'); if (cancelled) return;
      const instance = cytoscape({ container: element, elements: [...data.nodes.map(node => ({ data: { id: node.id, label: node.label, kind: node.kind, sourceId: node.sourceId }, position: { x: node.x, y: node.y } })), ...data.edges.map(edge => ({ data: { ...edge } }))], layout: { name: 'preset', fit: true, padding: 35 }, pixelRatio: Math.min(devicePixelRatio || 1, 2), style: [
        { selector: 'node', style: { label: 'data(label)', 'background-color': '#789b8c', 'font-size': 11, 'text-wrap': 'wrap', 'text-max-width': '150px' } },
        { selector: 'node[kind = "operation"]', style: { shape: 'rectangle', 'background-color': '#d6a657' } },
        { selector: 'node:selected', style: { 'border-width': 4, 'border-color': '#175b9a' } },
        { selector: 'edge', style: { label: 'data(label)', width: 2, 'target-arrow-shape': 'triangle', 'curve-style': 'bezier', 'font-size': 9 } } ] });
      graph = instance; instance.on('destroy', () => onLifecycle?.({ renderer: 'cytoscape', phase: 'destroyed' }));
      instance.on('tap', 'node', event => onSelect?.({ rowId: String(event.target.data('sourceId')), routeId: typeof route.id === 'string' ? route.id : undefined }));
      selectNode.current = value => { instance.nodes().forEach(node => { if (node.data('sourceId') === value?.rowId) node.select(); else node.unselect(); }); };
      selectNode.current(latestSelection.current);
      onLifecycle?.({ renderer: 'cytoscape', phase: 'created' });
      observer = new ResizeObserver(() => instance.resize()); observer.observe(element); element.dataset.renderer = 'cytoscape'; setStatus('Selected supplied topology only: distinct material and operation nodes; all recorded AND inputs shown. Parallel table retains exact quantities, basis, phase and evidence.');
    })().catch(failure => { if (!cancelled) setStatus('Graph unavailable: ' + (failure instanceof Error ? failure.message : 'renderer failed') + '. Route table remains usable.'); });
    return () => { cancelled = true; selectNode.current = undefined; observer?.disconnect(); graph?.destroy(); graph?.removeAllListeners(); delete element.dataset.renderer; };
  }, [projection, route.id, onSelect, onLifecycle]);
  useEffect(() => { selectNode.current?.(selection); }, [selection]);
  return <>{projection.error ? <p role="alert">{projection.error}</p> : <><div ref={host} className="scientific-route" aria-label="Selected route graph, keyboard equivalent below"/><p role="status">{status}</p><InlineRows rows={projection.data?.rows ?? []} selection={selection} onSelect={value => onSelect?.({ ...value, routeId: typeof route.id === 'string' ? route.id : undefined })}/></>}<JsonDetails label="Exact route identity, product checks, scope and provenance" value={route}/></>;
}
function PhysicalFlowDetails({ value, evaluation, cost }: { value: unknown; evaluation: JsonRecord; cost: JsonRecord }) {
  if (!record(value) || !record(value.proof)) return <p>Physical-flow detail unavailable.</p>;
  const proof = value.proof, costProof = record(cost.proof) ? cost.proof : {};
  if (proof.evaluationId !== evaluation.id || proof.routeId !== evaluation.routeId
    || proof.scenarioId !== evaluation.scenarioId || proof.scenarioVersion !== evaluation.scenarioVersion
    || proof.scenarioHash !== evaluation.scenarioHash
    || !['sourceFlowHash', 'contextHash', 'projectedFlowHash', 'flowResultHash', 'outputHash'].every(key => proof[key] === costProof[key] && typeof proof[key] === 'string')) {
    return <p>Physical-flow detail does not match this evaluation and is withheld.</p>;
  }
  if (value.status !== 'conditional-model') return <p>Physical-flow detail unavailable: {cellText(value.reason)}</p>;
  const counts = record(value.counts) ? value.counts : {};
  const targets = rowsFrom(value.targetResults), streams = rowsFrom(value.streams);
  return <details><summary>Conditional physical flow for this cost evaluation</summary>
    <p>These are the native model's projected quantities and checks. They do not establish measured recovery, assay, accepted product or scientific qualification.</p>
    <p>Evaluation {cellText(proof.evaluationId)} · route {cellText(proof.routeId)} · scenario {cellText(proof.scenarioId)} / {cellText(proof.scenarioVersion)}</p>
    <p>Target results shown {targets.length} of {cellText(counts.targetResults)} · streams shown {streams.length} of {cellText(counts.streams)}. Only bounded previews are shown. Other input previews and their full counts are in the details below.</p>
    <h5>Target allocations</h5><ul>{targets.map((target, index) => <li key={index}>{cellText(target.id)} · requested {cellText(target.requested)} · allocated {cellText(target.allocated)} · accepted mass {cellText(target.acceptedMass)} · checks {cellText(target.checks)}</li>)}</ul>
    <h5>Flow streams</h5><ul>{streams.map((stream, index) => <li key={index}>{cellText(stream.id)} · {cellText(stream.category)} · {cellText(stream.speciesId)} · amount {cellText(stream.amount)} · mass {cellText(stream.mass)}{typeof stream.reason === 'string' ? ' · ' + stream.reason : ''}</li>)}</ul>
    <JsonDetails label="Bounded conditional input previews, evidence, checks, hashes and counts" value={value}/>
  </details>;
}
function ThermoelectricLegCostStatus({ context }: { context: JsonRecord }) {
  if (context.profile !== 'processed-thermoelectric-leg') return null;
  const basis = record(context.basis) ? context.basis : null;
  return <section aria-label="Thermoelectric leg cost" data-testid="thermoelectric-leg-cost-status">
    <h5>Processed thermoelectric leg</h5>
    <p>{context.status === 'known' ? 'Conditional cost per accepted piece' : 'Piece cost unknown'} · route {cellText(context.routeStatus)}</p>
    {basis && <p>Basis {cellText(basis.kind)} · {cellText(basis.unit)} · target {cellText(basis.targetId)}</p>}
    <p>Explicit leg intent, densification and cutting, and a matching source-declared batch count are required. Count is never scaled from mass. This is not a manufacturing or device qualification.</p>
  </section>;
}
function CostsPanel({ descriptor, selection, onSelect, onLifecycle }: { descriptor: JsonRecord; selection?: LinkedSelection; onSelect?: (selection: LinkedSelection) => void; onLifecycle?: ScientificViewProps['onLifecycle'] }) {
  const canvas = useRef<HTMLCanvasElement>(null), [status, setStatus] = useState('Loading cost display…');
  const evaluation = record(descriptor.evaluation) ? descriptor.evaluation : {}, cost = record(evaluation.cost) ? evaluation.cost : {}, categories = rowsFrom(descriptor.categories), materials = rowsFrom(descriptor.materials);
  const productContext = record(descriptor.productCostContext) ? descriptor.productCostContext : null;
  const productBasis = productContext && record(productContext.basis) ? productContext.basis : null;
  useEffect(() => {
    let cancelled = false, chart: { destroy(): void } | undefined; const element = canvas.current; if (!element) return;
    void (async () => { if (!element.getContext('2d')) throw new Error('Canvas 2D is unavailable'); const mod = await import('chart.js'); if (cancelled) return; mod.Chart.register(mod.BarController, mod.BarElement, mod.CategoryScale, mod.LinearScale, mod.Tooltip, mod.Legend);
      const displayed = categories.filter(row => typeof row.cost === 'string' && plotNumber(row.cost) !== null), palette = ['#31705a', '#916b2e', '#5a6e9e', '#986873'];
      chart = new mod.Chart(element, { type: 'bar', data: { labels: ['Known process categories'], datasets: displayed.map((row, index) => ({ label: String(row.category), data: [plotNumber(row.cost)!], backgroundColor: palette[index % palette.length] })) }, plugins: [{ id: 'crystal-owned-lifecycle', afterDestroy: () => onLifecycle?.({ renderer: 'chartjs', phase: 'destroyed' }) }], options: { indexAxis: 'y', animation: false, maintainAspectRatio: false, devicePixelRatio: Math.min(devicePixelRatio || 1, 2), scales: { x: { stacked: true, title: { display: true, text: cellText(cost.currency) + ' / recorded batch' } }, y: { stacked: true } } } }); onLifecycle?.({ renderer: 'chartjs', phase: 'created' }); element.dataset.renderer = 'chartjs';
      setStatus('Known process-category values only; this is not the total cost. Missing/included categories are not assigned zero. Exact financial values and source scope remain below.');
    })().catch(failure => { if (!cancelled) setStatus('Cost plot unavailable: ' + (failure instanceof Error ? failure.message : 'renderer failed') + '. Exact cost data remain usable.'); });
    return () => { cancelled = true; chart?.destroy(); delete element.dataset.renderer; };
  }, [descriptor.categories, cost.currency, onLifecycle]);
  const select = (value: LinkedSelection) => onSelect?.({ ...value, evaluationId: typeof evaluation.id === 'string' ? evaluation.id : undefined, routeId: typeof evaluation.routeId === 'string' ? evaluation.routeId : undefined });
  return <><p>Completeness: {cellText(cost.completeness)} · {cellText(cost.currency)} · price date {cellText(cost.priceDate)} · accepted-product basis {cellText(cost.quantityBasis)}</p><div className="scientific-chart"><canvas ref={canvas} role="img" aria-label="Known process-category cost bars; exact data follow"/></div><p role="status">{status}</p><h4>Accepted-product context</h4>{productContext && <ThermoelectricLegCostStatus context={productContext}/>}{productContext ? <><p>{productContext.status === 'known' ? 'Conditional product basis' : 'Product basis unavailable or unknown'} · {cellText(productBasis?.kind)} · {cellText(productBasis?.value)} {cellText(productBasis?.unit)}</p>{productBasis && <p>Scope {cellText(productBasis.scope)} · {cellText(productBasis.currency)} · price date {cellText(productBasis.priceDate)} · target {cellText(productBasis.targetId)}</p>}{Array.isArray(productContext.reasons) && productContext.reasons.length > 0 && <p>Reasons: {productContext.reasons.map(cellText).join('; ')}</p>}{typeof productContext.reason === 'string' && <p>Reason: {productContext.reason}</p>}<p>Product and route checks do not establish measured yield or scientific qualification.</p><JsonDetails label="Exact product, route, scenario, price date, evidence and limitations" value={productContext}/></> : <p>Product context unavailable for this view.</p>}<PhysicalFlowDetails value={descriptor.physicalFlow} evaluation={evaluation} cost={cost}/><h4>Process categories</h4><InlineRows rows={categories.map((row, index) => ({ ...row, id: typeof row.category === 'string' ? row.category : 'category-' + index }))} selection={selection} onSelect={select}/><h4>Material quantities and valuation</h4><InlineRows rows={materials} selection={selection} onSelect={select}/><JsonDetails label="Exact totals, unknowns, missing inputs, conditions, method and provenance" value={{ evaluation, missing: descriptor.missing }}/></>;
}
/** Native artifact descriptors only; renderer state never becomes persisted domain data. */
export function ScientificView(props: ScientificViewProps) {
  const checked = useMemo(() => { try { inspectJson(props.descriptor, { maxBytes: 4 * 1024 * 1024, maxNodes: 100000, maxArrayLength: 10000, maxDepth: 64 }); if (!record(props.descriptor)) throw new Error('Native view descriptor object required'); return { descriptor: props.descriptor }; } catch (failure) { return { error: failure instanceof Error ? failure.message : 'View descriptor unavailable' }; } }, [props.descriptor]);
  const descriptor = checked.descriptor;
  let content: ReactNode;
  try {
    if (!descriptor) throw new Error(checked.error);
    if (descriptor.kind === 'table') { dataArtifact(descriptor.dataArtifact); if (record(descriptor.preview)) rowsFrom(descriptor.preview.rows); if (descriptor.table !== undefined && !validators.validateInlineTable(descriptor.table)) throw new Error('Inline table failed its actual contract'); content = <TablePanel descriptor={descriptor} readPage={props.readPage} selection={props.selection} onSelect={props.onSelect}/>; }
    else if (descriptor.kind === 'scatter' || descriptor.kind === 'line') { rowsFrom(descriptor.points); dataArtifact(descriptor.dataArtifact); content = <><PlotPanel descriptor={descriptor} readPage={props.readPage} selection={props.selection} onSelect={props.onSelect} onLifecycle={props.onLifecycle}/>{descriptor.dataArtifact && <TablePanel descriptor={descriptor} readPage={props.readPage} selection={props.selection} onSelect={props.onSelect}/>}</>; }
    else if (descriptor.kind === 'routes') content = <RoutesPanel descriptor={descriptor} selection={props.selection} onSelect={props.onSelect} onLifecycle={props.onLifecycle}/>;
    else if (descriptor.kind === 'costs') { rowsFrom(descriptor.categories); rowsFrom(descriptor.materials); if (!validators.validateEvaluationRow(descriptor.evaluation)) throw new Error('Retained evaluation failed its actual contract'); content = <CostsPanel descriptor={descriptor} selection={props.selection} onSelect={props.onSelect} onLifecycle={props.onLifecycle}/>; }
    else if (descriptor.kind === 'crystal') {
      if (!validators.validateStructure(descriptor.structure)) throw new Error('Retained structure failed its actual contract');
      if (descriptor.repeat !== undefined && (!Array.isArray(descriptor.repeat) || descriptor.repeat.length !== 3 || !descriptor.repeat.every(value => Number.isSafeInteger(value) && typeof value === 'number' && value > 0 && value <= 16))) throw new Error('Requested periodic repeat is malformed; no substitute geometry rendered');
      const repeat = descriptor.repeat === undefined ? [1, 1, 1] as [number, number, number] : descriptor.repeat as [number, number, number];
      content = <>{props.renderCrystal ? props.renderCrystal({ structure: descriptor.structure, unitCell: descriptor.showUnitCell === true, repeat }) : <p role="status">WebGL renderer unavailable in this surface; exact structure data remain usable.</p>}<JsonDetails label="Exact structure and requested periodic repeat (no inferred physical geometry)" value={descriptor}/></>;
    } else throw new Error('Unsupported retained view kind');
  } catch (failure) { content = <p role="alert">Visualization unavailable: {failure instanceof Error ? failure.message : 'descriptor unsupported'}. Inspect the retained artifact JSON.</p>; }
  return <section className="scientific-view" data-testid="scientific-view"><p className="scientific-evidence">{props.summary.status} · evidence {props.summary.provenance.origin} · review {props.summary.provenance.review} · phase match {props.summary.provenance.phaseMatch}</p>{content}<JsonDetails label="Artifact provenance, units/conditions limitations and immutable identity" value={{ artifactId: props.summary.id, hash: props.summary.hash, provenance: props.summary.provenance }}/></section>;
}
