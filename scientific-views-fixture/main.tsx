import React from 'react';
import { createRoot } from 'react-dom/client';
import { ScientificView, type LinkedSelection, type ScientificViewProps } from '../apps/web/src/scientific-views.tsx';
import { completeTableJSON, record, type DataArtifact, type ReadScientificPage } from '../apps/web/src/scientific-view-data.ts';
import { scientificDataChecks } from '../tests/scientific-views/cases.ts';
import { ArtifactStore, MemoryArtifactBackend } from '../packages/artifacts/src/store.ts';
import * as validators from '../packages/contracts/generated/validators.mjs';
import type { ArtifactSummary, JsonRecord, JsonValue } from '../packages/contracts/generated/dtos.js';
import { createWorkbenchSession, type WorkbenchSession } from '../apps/headless/src/workbench-session.ts';
import type { WorkbenchBuildIdentity } from '../apps/headless/src/project-manifest.ts';
import reference from '../tests/contracts/r1-reference.ts?raw';
import { tutorialStructure, tutorialProvenance } from '../apps/web/src/tutorial.ts';
declare const __SCIENTIFIC_IDENTITY__: WorkbenchBuildIdentity;
function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
const hash = async (text: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(n => n.toString(16).padStart(2, '0')).join('');
const root = createRoot(document.getElementById('views')!), retained = new Map<string, { descriptor: JsonValue; summary: ArtifactSummary }>();
let session: WorkbenchSession | undefined, table: DataArtifact, active = '', selected: LinkedSelection = {}, serial = 0;
const lifecycle: { renderer: string; phase: string }[] = [], observers = new Set<ResizeObserver>();
const NativeObserver = globalThis.ResizeObserver, canvasDescriptor = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext')!;
let instrumented = false;
const onLifecycle: NonNullable<ScientificViewProps['onLifecycle']> = event => lifecycle.push(event);
const owner = new ArtifactStore({ projectId: 'project:scientific-native-fixture', backend: new MemoryArtifactBackend(), validators, authorizeSelection: () => true });
const readPage: ReadScientificPage = async (id, request) => {
  if (id !== table.id) { assert(session, 'Actual native workbench owner unavailable'); return session.readArtifactPage(id, request); }
  const selection = await owner.select(id), metadata = owner.inspect(selection), page = owner.read(selection, { offset: request.offset, limit: request.limit });
  if (request.expectedHash !== undefined) assert(metadata.summary.hash === request.expectedHash, 'Pinned fixture artifact hash mismatch');
  if (request.expectedCount !== undefined) assert(page.total === request.expectedCount, 'Pinned fixture artifact row count mismatch');
  return { summary: metadata.summary, source: metadata.source, rowType: metadata.rowType, format: metadata.format, ...page };
};
function choose(selection: LinkedSelection) { selected = selection; render(); }
function render() { const value = retained.get(active); root.render(value ? <ScientificView key={active + serial} descriptor={value.descriptor} summary={value.summary} readPage={readPage} selection={selected} onSelect={choose} onLifecycle={onLifecycle}/> : <p data-testid="unmounted">Scientific views unmounted</p>); }
const probe = {
  async prepare() {
    session = await createWorkbenchSession({ mode: 'headless', profile: 'r1', r1: { baseURL: new URL('/crystal-developer/', location.href).href, identity: __SCIENTIFIC_IDENTITY__, allowLoopbackTestOrigin: true } });
    session.setSource(reference); await session.run(); assert(session.latestResult?.state === 'succeeded', 'Actual R1 reference failed; diagnostic codes: ' + session.snapshot.diagnostics.map(item => String(item.code)).join(',').slice(0, 2048));
    for (const view of session.snapshot.views) { const artifact = await session.readArtifact(view.artifactId); retained.set(view.kind, { descriptor: artifact.value, summary: artifact.summary }); }
    for (const kind of ['table', 'scatter', 'routes', 'costs']) assert(retained.has(kind), 'Actual native descriptor absent: ' + kind);
    const sourceText = 'Native data-only scientific view fixture; this source is never executed.';
    const artifacts = owner.openRun({ runId: 'run:scientific-fixture', source: { documentId: 'document:scientific-fixture', revision: 1, source: sourceText, hash: await hash(sourceText) }, provenance: tutorialProvenance });
    const rows: JsonRecord[] = Array.from({ length: 151 }, (_, i) => ({ id: 'fixture:row:' + i, exact: '123.00000000000000000001', unknown: { status: 'unknown', reasons: ['No fixture measurement'] } }));
    const collection = artifacts.createCollection(rows), summary = await artifacts.outputTable({ name: '151-exact-native-rows', data: collection });
    table = { id: summary.id, hash: summary.hash, rowType: collection.rowType, count: collection.count };
    const commit = async (kind: string, descriptor: JsonValue) => { const summary = await artifacts.commit({ kind: 'view', name: 'fixture-' + kind, value: descriptor }); retained.set(kind, { descriptor, summary }); };
    await commit('paged-table', { kind: 'table', dataArtifact: { ...table } });
    await commit('preview', { kind: 'table', data: { count: 151 }, preview: { rows: rows.slice(0, 100), total: 151, truncated: true, offset: 0, limit: 100, diagnostics: [] } });
    await commit('crystal-fallback', { kind: 'crystal', structure: JSON.parse(JSON.stringify(tutorialStructure)), showUnitCell: true, repeat: [1, 1, 1] });
    const scatter = retained.get('scatter')!; assert(record(scatter.descriptor), 'Actual scatter descriptor malformed');
    await commit('line', { ...scatter.descriptor, kind: 'line' });
    const completed = await artifacts.finish('succeeded');
    for (const item of retained.values()) { const actual = completed.find(summary => summary.id === item.summary.id); if (actual) item.summary = actual; }
    const checks = await scientificDataChecks(readPage, table);
    globalThis.ResizeObserver = class extends NativeObserver { constructor(callback: ResizeObserverCallback) { super(callback); observers.add(this); } disconnect(): void { observers.delete(this); super.disconnect(); } };
    instrumented = true;
    return { checks, actualReferenceState: session.latestResult!.state, sourceHash: session.latestResult!.run.source.hash, tableCount: table.count, tableHash: table.hash, actualDescriptorKinds: [...retained.keys()] };
  },
  show(kind: string) { assert(retained.has(kind), 'Fixture view missing'); active = kind; render(); },
  clear() { active = ''; render(); },
  selection() { return { ...selected }; },
  async exportCheck() { const json = await completeTableJSON(readPage, table), rows = JSON.parse(json); return { rows: rows.length, sha256: await hash(json), allExactDecimalsPreserved: rows.every((row: { exact: string }) => row.exact === '123.00000000000000000001') }; },
  fallback() { Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { ...canvasDescriptor, value: function(this: HTMLCanvasElement, ...args: unknown[]) { return args[0] === '2d' ? null : Reflect.apply(canvasDescriptor.value, this, args); } }); active = 'scatter'; serial++; render(); },
  restoreCanvas() { Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', canvasDescriptor); },
  counts() { return { created: lifecycle.filter(event => event.phase === 'created').length, destroyed: lifecycle.filter(event => event.phase === 'destroyed').length, graphCreated: lifecycle.filter(event => event.renderer === 'cytoscape' && event.phase === 'created').length, graphDestroyed: lifecycle.filter(event => event.renderer === 'cytoscape' && event.phase === 'destroyed').length, chartCreated: lifecycle.filter(event => event.renderer === 'chartjs' && event.phase === 'created').length, chartDestroyed: lifecycle.filter(event => event.renderer === 'chartjs' && event.phase === 'destroyed').length, activeResizeObservers: observers.size, liveCanvases: document.querySelectorAll('canvas').length }; },
  async close() { root.unmount(); this.restoreCanvas(); if (instrumented) globalThis.ResizeObserver = NativeObserver; await session?.dispose(); session = undefined; }
};
declare global { interface Window { scientificProbe: typeof probe } }
window.scientificProbe = probe;
