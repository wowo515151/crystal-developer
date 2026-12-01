import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createWorkbenchSession, type WorkbenchSession, type WorkbenchSnapshot } from '../../headless/src/workbench-session.ts';
import type { InlineTable, Structure } from '../../../packages/contracts/generated/dtos.js';
import { tutorialStudy } from './tutorial.ts';
import './styles.css';

declare global { interface Window { crystalWorkbench?: WorkbenchSession } }
type Selection = Awaited<ReturnType<WorkbenchSession['readArtifact']>>;
type ResultTab = 'table' | 'crystal' | 'artifacts';
const sourceLimit = 262144;
const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error);
const pretty = (value: unknown) => JSON.stringify(value, null, 2);
const cellText = (value: unknown): string => value === null || value === undefined ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value);

function download(text: string, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = name.replace(/[^a-zA-Z0-9._-]/g, '_');
  anchor.click(); requestAnimationFrame(() => URL.revokeObjectURL(url));
}

function Mark() {
  return <svg viewBox="0 0 32 32" fill="none" aria-hidden="true"><path d="m16 2 12 7v14l-12 7L4 23V9Z" stroke="currentColor" strokeWidth="1.5"/><path d="m4 9 12 7 12-7M16 16v14M10 5.5l12 7v14M22 5.5l-12 7v14" stroke="currentColor" strokeWidth="1.2"/></svg>;
}

function TableView({ table }: { table: InlineTable }) {
  const columns = table.columns?.length ? table.columns : Array.from(new Set(table.rows.flatMap(row => Object.keys(row)))).map(field => ({ field, label: field, unit: undefined }));
  if (!table.rows.length) return <div className="empty compact">The retained table contains no rows.</div>;
  return <div className="table-scroll" data-testid="table-view"><table><caption className="sr-only">Retained study table</caption><thead><tr>{columns.map(column => <th key={column.field} scope="col">{column.label}{column.unit && <span className="unit">{column.unit}</span>}</th>)}</tr></thead><tbody>{table.rows.map((row, index) => <tr key={index}>{columns.map(column => <td key={column.field} title={cellText(row[column.field])}>{cellText(row[column.field])}</td>)}</tr>)}</tbody></table></div>;
}

function CrystalView({ structure, unitCell }: { structure: Structure; unitCell: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState('Loading 3D renderer…');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const container = host.current;
    if (!container) return;
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    setStatus('Loading 3D renderer…'); setFailed(false);
    container.dataset.renderStatus = 'loading';
    delete container.dataset.atomCount; delete container.dataset.webgl;
    void (async () => {
      if (structure.sites.some(site => site.species.length !== 1 || site.species[0].occupancy !== 1)) throw new Error('This viewer requires fully occupied, single-species sites. Inspect the retained structure JSON for this input.');
      const imported = await import('3dmol');
      if (cancelled) return;
      const fallback = Reflect.get(imported, 'default') as typeof imported | undefined;
      const mol = typeof imported.createViewer === 'function' ? imported : fallback;
      if (!mol || typeof mol.createViewer !== 'function') throw new Error('The 3D renderer could not initialize.');
      const viewer = mol.createViewer(container, { backgroundColor: '#f7faf8', antialias: true });
      const ownedContext = viewer.getRenderer().getContext();
      const contextLoss = ownedContext?.getExtension('WEBGL_lose_context');
      let observer: ResizeObserver | undefined;
      cleanup = () => {
        observer?.disconnect();
        try { viewer.clear(); }
        finally {
          // Removing a presentation canvas does not release its OffscreenCanvas
          // WebGL context. Explicitly release this component's owned context.
          if (ownedContext && !ownedContext.isContextLost()) contextLoss?.loseContext();
          container.replaceChildren();
        }
      };
      const vectors = structure.lattice.vectors;
      const cartesian = (fractional: readonly number[]) => ({
        x: fractional.reduce((sum, coordinate, index) => sum + coordinate * vectors[index][0], 0),
        y: fractional.reduce((sum, coordinate, index) => sum + coordinate * vectors[index][1], 0),
        z: fractional.reduce((sum, coordinate, index) => sum + coordinate * vectors[index][2], 0),
      });
      const xyz = `${structure.sites.length}\nSynthetic structure markers\n` + structure.sites.map(site => {
        const point = cartesian(site.fractional);
        return `${site.species[0].element} ${point.x} ${point.y} ${point.z}`;
      }).join('\n');
      viewer.addModel(xyz, 'xyz');
      viewer.setStyle({}, { sphere: { radius: 0.45 } });
      if (unitCell) for (let corner = 0; corner < 8; corner++) for (let axis = 0; axis < 3; axis++) {
        if (corner & (1 << axis)) continue;
        const start = cartesian([corner & 1 ? 1 : 0, corner & 2 ? 1 : 0, corner & 4 ? 1 : 0]);
        const endCorner = corner | (1 << axis);
        const end = cartesian([endCorner & 1 ? 1 : 0, endCorner & 2 ? 1 : 0, endCorner & 4 ? 1 : 0]);
        viewer.addLine({ start, end, color: '#78958c', linewidth: 1 });
      }
      viewer.zoomTo(); viewer.render();
      observer = new ResizeObserver(() => { viewer.resize(); viewer.render(); });
      observer.observe(container);
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      if (cancelled) return;
      const gl = viewer.getRenderer().getContext();
      const live = Boolean(gl && !gl.isContextLost());
      container.dataset.webgl = String(live);
      container.dataset.atomCount = String(viewer.selectedAtoms({}).length);
      if (!live) throw new Error('A live WebGL context is unavailable. The structure remains available in artifact JSON.');
      container.dataset.renderStatus = 'rendered';
      setStatus(`${structure.sites.length} site markers · drag to rotate · scroll to zoom`);
    })().catch(error => { if (!cancelled) { cleanup?.(); cleanup = undefined; container.dataset.renderStatus = 'failed'; setFailed(true); setStatus(messageOf(error)); } });
    return () => { cancelled = true; cleanup?.(); };
  }, [structure, unitCell]);
  return <div className="crystal-view"><div ref={host} className="crystal-canvas" data-testid="crystal-view" aria-label="Interactive synthetic crystal structure"/><div className={failed ? 'viewer-caption error-text' : 'viewer-caption'} role="status">{status}</div><p className="fineprint">Markers show site positions, not measured atomic radii. Bonds are not displayed.</p></div>;
}

function ArtifactDetails({ selection }: { selection: Selection }) {
  const { summary, source, value } = selection;
  return <div className="artifact-details"><div className="artifact-title"><div><span className="eyebrow">Retained artifact</span><h3>{summary.name}</h3></div><span className={`badge ${summary.status === 'complete' ? 'success' : ''}`}>{summary.status}</span></div>
    <dl className="metadata"><div><dt>Kind / size</dt><dd>{summary.kind} · {summary.bytes.toLocaleString()} bytes</dd></div><div><dt>Run</dt><dd>{summary.runId}</dd></div><div><dt>SHA-256</dt><dd className="hash">{summary.hash}</dd></div><div><dt>Source revision</dt><dd>{source.revision}</dd></div><div><dt>Source SHA-256</dt><dd className="hash">{source.hash}</dd></div><div><dt>Evidence origin</dt><dd>{summary.provenance.origin}</dd></div><div><dt>Review / phase match</dt><dd>{summary.provenance.review} / {summary.provenance.phaseMatch}</dd></div></dl>
    <button className="small-button" onClick={() => download(pretty(value), `${summary.name.replace(/\.json$/i, '')}.json`, 'application/json')}>Download artifact JSON</button>
    <details><summary>Provenance and limitations</summary><pre>{pretty(summary.provenance)}</pre></details><details><summary>Artifact JSON</summary><pre>{pretty(value)}</pre></details><details><summary>Exact source for this artifact · revision {source.revision}</summary><pre>{source.source}</pre></details>
  </div>;
}

function Workbench({ session }: { session: WorkbenchSession }) {
  const [snapshot, setSnapshot] = useState<WorkbenchSnapshot>(session.snapshot);
  const [notice, setNotice] = useState('');
  const [operationError, setOperationError] = useState('');
  const [tab, setTab] = useState<ResultTab>('table');
  const [activityTab, setActivityTab] = useState<'diagnostics' | 'logs'>('diagnostics');
  const [selectedId, setSelectedId] = useState('');
  const [selection, setSelection] = useState<Selection>();
  const [selectionError, setSelectionError] = useState('');
  const [editorPresent, setEditorPresent] = useState(false);
  const [replacement, setReplacement] = useState<string>();
  const editor = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const unsubscribe = session.subscribe(setSnapshot);
    const container = editor.current!;
    const observer = new MutationObserver(() => setEditorPresent(Boolean(container.childNodes.length)));
    observer.observe(container, { childList: true });
    if (session.snapshot.mode !== 'headless') void session.bindEditor(container).catch(error => { if (mounted.current) setOperationError(`Editor startup failed: ${messageOf(error)}`); });
    const pagehide = () => { void session.dispose(); };
    window.addEventListener('pagehide', pagehide, { once: true });
    return () => { mounted.current = false; observer.disconnect(); unsubscribe(); window.removeEventListener('pagehide', pagehide); void session.dispose(); };
  }, [session]);
  const act = (operation: () => void | Promise<void>) => {
    setOperationError('');
    void Promise.resolve().then(operation).catch(error => { if (mounted.current) setOperationError(messageOf(error)); });
  };
  const run = () => { if (!session.snapshot.busy && session.snapshot.ready) act(() => session.run()); };
  const stop = () => { if (session.snapshot.busy) act(() => session.stop()); };
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); if (!session.snapshot.busy && session.snapshot.ready) void session.run().catch(error => setOperationError(messageOf(error))); }
      if (event.key === 'Escape' && session.snapshot.busy) { event.preventDefault(); void session.stop().catch(error => setOperationError(messageOf(error))); }
    };
    window.addEventListener('keydown', keydown); return () => window.removeEventListener('keydown', keydown);
  }, [session]);
  const view = snapshot.views.find(item => item.kind === tab);
  const retainedId = snapshot.artifacts.some(artifact => artifact.id === selectedId) ? selectedId : snapshot.artifacts[0]?.id;
  const artifactId = tab === 'artifacts' ? retainedId : view?.artifactId;
  useEffect(() => {
    let cancelled = false;
    setSelection(undefined); setSelectionError('');
    if (artifactId) void session.readArtifact(artifactId).then(value => { if (!cancelled) setSelection(value); }).catch(error => { if (!cancelled) setSelectionError(messageOf(error)); });
    return () => { cancelled = true; };
  }, [session, artifactId]);
  const importSource = async (file?: File) => {
    if (!file) return;
    if (file.size > sourceLimit) throw new Error('Source import exceeds the 256 KiB UTF-8 limit.');
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    if (new TextEncoder().encode(text).length > sourceLimit) throw new Error('Source import exceeds the 256 KiB UTF-8 limit.');
    setReplacement(session.snapshot.source); session.setSource(text); setNotice(`Imported ${file.name}. Source is ready for review; Run starts execution.`);
  };
  const descriptor = selection?.value as { kind?: string; table?: InlineTable; structure?: Structure; showUnitCell?: boolean } | undefined;
  const stateLabel = snapshot.state.replaceAll('_', ' ');
  const modeLabel = snapshot.mode === 'monaco' ? 'Monaco editor' : snapshot.mode === 'standalone' ? 'Standalone editor' : 'Headless session';
  const otherMode = snapshot.mode === 'monaco' ? 'standalone' : 'monaco';
  const otherUrl = new URL(window.location.href); otherUrl.searchParams.set('mode', otherMode);
  return <><header className="site-header"><a className="brand" href="#workbench-top"><Mark/><span>Crystal<span className="brand-light">Developer</span></span></a><div className="header-meta"><span className="badge">R0 workbench</span><span className="mode-label">{modeLabel}</span><a href={otherUrl.href} target="_blank" rel="noopener noreferrer">Open {otherMode} ↗</a></div></header>
    <main id="workbench-top"><section className="intro"><div><span className="eyebrow">A study, from source to inspection</span><h1>Explore the structure.<br/><span>Keep the evidence.</span></h1><p>Edit a TypeScript study, run it in the isolated runtime, and inspect the outputs with their exact source.</p></div><div className="intro-note"><span className="status-dot"/> Browser workbench<span>Source → checked execution → retained artifacts</span></div></section>
      <aside className="synthetic-banner"><span className="banner-symbol" aria-hidden="true">◇</span><div><strong>Synthetic integration example</strong><p>The tutorial is a hand-authored two-site cell. It supplies no evidence of stability, material properties, synthesis, or cost.</p></div></aside>
      {(operationError || snapshot.error) && <div className="alert" role="alert"><strong>Workbench needs attention</strong><p>{operationError || snapshot.error}</p></div>}
      <section className="workspace" aria-label="Study workspace"><div className="panel source-panel"><div className="panel-heading"><div className="panel-title"><span className="section-number">01</span><h2>Study source</h2></div><span className="file-label">research.ts <span>· r{snapshot.revision}</span></span></div>
        <div className="run-toolbar"><div className="run-buttons"><button className="primary" onClick={run} disabled={!snapshot.ready || snapshot.busy}><span aria-hidden="true">▷</span> Run study</button><button className="stop" onClick={stop} disabled={!snapshot.busy}><span aria-hidden="true">□</span> Stop</button></div><span className={`run-state ${snapshot.busy ? 'active' : ''}`} role="status"><span className="status-dot"/>{stateLabel}</span></div>
        <div className="editor-shell"><div ref={editor} className="editor-mount" data-testid="study-editor"/>{!editorPresent && <div className="editor-fallback"><label htmlFor="source-fallback">{snapshot.busy ? 'Run source is fixed; edits become the next revision.' : snapshot.mode === 'headless' ? 'Headless mode · source document' : 'Preparing editor · source remains editable'}</label><textarea id="source-fallback" spellCheck={false} value={snapshot.source} onChange={event => act(() => session.setSource(event.target.value))}/></div>}</div>
        <div className="source-tools"><button onClick={() => { setReplacement(snapshot.source); act(() => session.setSource(tutorialStudy)); setNotice('Loaded the synthetic tutorial.'); }}>Load tutorial</button><button onClick={() => fileInput.current?.click()}>Import .ts</button><button onClick={() => act(async () => { await navigator.clipboard.writeText(snapshot.source); setNotice('Source copied.'); })}>Copy source</button><button onClick={() => download(snapshot.source, 'research.ts', 'text/plain;charset=utf-8')}>Download .ts</button>{replacement !== undefined && <button onClick={() => { act(() => session.setSource(replacement)); setReplacement(undefined); setNotice('Previous source restored.'); }}>Undo replacement</button>}<input ref={fileInput} type="file" accept=".ts,.txt,text/plain" className="sr-only" aria-label="Import TypeScript source" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; act(() => importSource(file)); }}/></div>
        <div className="editor-footer"><span>Ctrl / ⌘ Enter to run · Esc to stop</span><span>{new TextEncoder().encode(snapshot.source).length.toLocaleString()} / 262,144 bytes</span></div>
      </div><div className="panel results-panel"><div className="panel-heading"><div className="panel-title"><span className="section-number">02</span><h2>Inspect outputs</h2></div><span className="badge subtle">{snapshot.artifacts.length} artifacts</span></div>
        <div className="tabs" role="tablist" aria-label="Output views">{(['table', 'crystal', 'artifacts'] as const).map(value => <button key={value} role="tab" aria-selected={tab === value} id={`tab-${value}`} aria-controls="output-panel" onClick={() => setTab(value)}>{value === 'crystal' ? 'Crystal' : value === 'table' ? 'Table' : 'Artifacts'}{value === 'artifacts' && <span>{snapshot.artifacts.length}</span>}</button>)}</div>
        <div className="output-content" id="output-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
          {tab === 'artifacts' && snapshot.artifacts.length > 0 && <label className="artifact-selector">Select artifact<select value={artifactId} onChange={event => setSelectedId(event.target.value)}>{snapshot.artifacts.map(artifact => <option key={artifact.id} value={artifact.id}>{artifact.name} · {artifact.status}</option>)}</select></label>}
          {selectionError ? <div className="alert" role="alert">{selectionError}</div> : !artifactId ? <div className="empty"><div className="empty-icon"><Mark/></div><h3>{snapshot.busy ? 'Study is running' : 'Your results begin here'}</h3><p>{snapshot.busy ? 'Outputs become inspectable when this run finishes.' : 'Run the tutorial to inspect a table, an interactive structure, and artifacts with source provenance.'}</p><span className="empty-label">Retained after the runtime closes</span></div> : !selection ? <div className="empty" role="status">Opening retained artifact…</div> : <>
            {tab === 'table' && descriptor?.kind === 'table' && descriptor.table && <><div className="view-heading"><span className="eyebrow">Study-authored table</span><h3>Retained table</h3><p>Values returned by the study, with their supplied units.</p></div><TableView table={descriptor.table}/></>}
            {tab === 'crystal' && descriptor?.kind === 'crystal' && descriptor.structure && <><div className="view-heading"><span className="eyebrow">Synthetic structure · {descriptor.structure.sites.length} sites</span><h3>Unit-cell inspection</h3><p>Canonical lattice and fractional coordinates from this artifact.</p></div><CrystalView structure={descriptor.structure} unitCell={Boolean(descriptor.showUnitCell)}/></>}
            <ArtifactDetails selection={selection}/>
          </>}
        </div><div className="results-footer"><span className="status-dot"/>{snapshot.durability === 'indexeddb' ? 'Artifacts stored in this browser' : 'Artifacts kept in this session only'}</div>
      </div></section>
      <section className="panel activity-panel"><div className="activity-heading"><div className="tabs" role="tablist" aria-label="Run activity"><button role="tab" aria-selected={activityTab === 'diagnostics'} onClick={() => setActivityTab('diagnostics')}>Diagnostics <span>{snapshot.diagnostics.length}</span></button><button role="tab" aria-selected={activityTab === 'logs'} onClick={() => setActivityTab('logs')}>Run log <span>{snapshot.logs.length}</span></button></div><span className="fineprint">Latest run · {stateLabel}</span></div>
        <div className="activity-content" role="tabpanel">{activityTab === 'diagnostics' ? snapshot.diagnostics.length ? <ul className="diagnostic-list">{snapshot.diagnostics.map((diagnostic, index) => <li key={index}><span className={`badge ${diagnostic.severity === 'error' ? 'danger' : ''}`}>{diagnostic.severity}</span><div><strong>{diagnostic.code}</strong>{diagnostic.category && <span className="diagnostic-category"> {diagnostic.category}</span>}<p>{diagnostic.message}</p>{diagnostic.line !== undefined && <span className="fineprint">research.ts · line {diagnostic.line}{diagnostic.column !== undefined ? `, column ${diagnostic.column}` : ''}</span>}{diagnostic.rawStack && <details><summary>Raw runtime stack</summary><pre>{diagnostic.rawStack}</pre></details>}</div></li>)}</ul> : <p className="quiet-message">{snapshot.state === 'idle' ? 'Compiler and runtime diagnostics will appear here after a run.' : 'No diagnostics reported for the latest run.'}</p> : snapshot.logs.length ? <ol className="log-list">{snapshot.logs.map((log, index) => <li key={index}><span className="log-sequence">{String(index + 1).padStart(2, '0')}</span><span className="badge">{log.level}</span><div><p>{log.message}</p>{log.data !== undefined && <pre>{pretty(log.data)}</pre>}</div></li>)}</ol> : <p className="quiet-message">No native log entries for the latest run.</p>}</div>
      </section><div className="notice" role="status">{notice}</div><footer className="page-footer"><span>CrystalDeveloper <span className="footer-divider">/</span> R0 integration workbench</span><span>Edits create new revisions. Artifacts keep their original source.</span></footer>
    </main></>;
}

function App() {
  const [session, setSession] = useState<WorkbenchSession>();
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    const selected = new URLSearchParams(window.location.search).get('mode');
    const mode = selected === 'standalone' || selected === 'headless' ? selected : 'monaco';
    void createWorkbenchSession({ mode }).then(value => {
      if (cancelled) { void value.dispose(); return; }
      window.crystalWorkbench = value; setSession(value);
    }).catch(failure => { if (!cancelled) setError(messageOf(failure)); });
    return () => { cancelled = true; };
  }, []);
  if (error) return <main className="startup"><Mark/><h1>Workbench could not start</h1><p role="alert">{error}</p><button className="primary" onClick={() => window.location.reload()}>Retry startup</button></main>;
  return session ? <Workbench session={session}/> : <main className="startup" role="status"><Mark/><h1>Opening the workbench</h1><p>Preparing source and artifact storage…</p></main>;
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing workbench root');
createRoot(root).render(<App/>);
