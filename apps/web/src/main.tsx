import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createWorkbenchSession, type WorkbenchSession, type WorkbenchSnapshot } from '../../headless/src/workbench-session.ts';
import type { InlineTable, Structure } from '../../../packages/contracts/generated/dtos.js';
import { tutorialStudy } from './tutorial.ts';
import { r1TutorialStudy } from './r1-tutorial.ts';
import { r1SensitivityStudy } from './r1-sensitivity-study.ts';
import thermoelectricLegStudy from './r1-thermoelectric-leg-study.ts?raw';
import { nativeR1Options, profileURL } from './ui-profile.ts';
import type { LinkedSelection, ReadScientificPage } from './scientific-views.tsx';
import { CrystalView } from './crystal-view.tsx';
import type { InPageAutomation } from '../../headless/src/automation.ts';
import './styles.css';

declare global { interface Window { crystalWorkbench?: WorkbenchSession } }
type Selection = Awaited<ReturnType<WorkbenchSession['readArtifact']>>;
type ResultTab = 'table' | 'crystal' | 'routes' | 'costs' | 'scatter' | 'line' | 'artifacts';
const ScientificView = lazy(() => import('./scientific-views.tsx').then(module => ({ default: module.ScientificView })));
const AutomationConsole = lazy(() => import('./automation-console.tsx'));
const ResultExports = lazy(() => import('./result-exports.tsx'));
const ResearchPackageControls = lazy(() => import('./research-package-controls.tsx'));
const ScientificImports = lazy(() => import('./scientific-imports.tsx'));
const SharedMaterialStudy = lazy(() => import('./shared-material-study.tsx').then(module => ({ default: module.SharedMaterialStudy })));
const TransportSourceObservation = lazy(() => import('./transport-source-observation.tsx').then(module => ({ default: module.TransportSourceObservation })));
const DataViewerStructureImport = lazy(() => import('./dataviewer-structure-import.tsx').then(module => ({ default: module.DataViewerStructureImport })));
const ProjectStructureSource = lazy(() => import('./project-structure-source.tsx').then(module => ({ default: module.ProjectStructureSource })));
const resultTabLabels: Record<ResultTab, string> = { table: 'Table', crystal: 'Crystal', routes: 'Routes', costs: 'Costs', scatter: 'Scatter', line: 'Line', artifacts: 'Artifacts' };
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

function ArtifactDetails({ selection }: { selection: Selection }) {
  const { summary, source, value } = selection;
  return <div className="artifact-details"><div className="artifact-title"><div><span className="eyebrow">Retained artifact</span><h3>{summary.name}</h3></div><span className={`badge ${summary.status === 'complete' ? 'success' : ''}`}>{summary.status}</span></div>
    <dl className="metadata"><div><dt>Kind / size</dt><dd>{summary.kind} · {summary.bytes.toLocaleString()} bytes</dd></div><div><dt>Run</dt><dd>{summary.runId}</dd></div><div><dt>SHA-256</dt><dd className="hash">{summary.hash}</dd></div><div><dt>Source revision</dt><dd>{source.revision}</dd></div><div><dt>Source SHA-256</dt><dd className="hash">{source.hash}</dd></div><div><dt>Evidence origin</dt><dd>{summary.provenance.origin}</dd></div><div><dt>Review / phase match</dt><dd>{summary.provenance.review} / {summary.provenance.phaseMatch}</dd></div></dl>
    <button className="small-button" onClick={() => download(pretty(value), `${summary.name.replace(/\.json$/i, '')}.json`, 'application/json')}>Download artifact JSON</button>
    <details><summary>Provenance and limitations</summary><pre>{pretty(summary.provenance)}</pre></details><details><summary>Artifact JSON</summary><pre>{pretty(value)}</pre></details><details><summary>Exact source for this artifact · revision {source.revision}</summary><pre>{source.source}</pre></details>
  </div>;
}

function ProjectControls({ session, snapshot, api }: { session: WorkbenchSession; snapshot: WorkbenchSnapshot; api?: InPageAutomation }) {
  const [savedRevision, setSavedRevision] = useState(snapshot.revision);
  const [openId, setOpenId] = useState('');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const project = snapshot.project;
  if (!project) return null;
  const dirty = snapshot.revision !== savedRevision;
  const validId = /^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,199}$/.test(openId);
  const save = async () => {
    const capturedRevision = session.snapshot.revision;
    setPending(true); setMessage('');
    try {
      await session.saveProject(); setSavedRevision(capturedRevision);
      setMessage(session.snapshot.project?.durability === 'indexeddb' ? 'Project saved in this browser.' : 'Project remains in memory. Export a copy to retain it.');
    } catch (error) { setMessage(`Save failed: ${messageOf(error)}`); }
    finally { setPending(false); }
  };
  const exportProject = async () => {
    setPending(true); setMessage('');
    try {
      const portable = await session.exportProject();
      download(portable, `${project.id}.crystal-project.json`, 'application/json');
      setMessage('Portable project downloaded. Keep this file as a backup.');
    } catch (error) { setMessage(`Export failed: ${messageOf(error)}`); }
    finally { setPending(false); }
  };
  return <><section className="project-strip" aria-label="Local project" data-testid="project-controls">
    <div className="project-status">
      <strong>Local project</strong>
      <span className="project-id">{project.id}</span>
      <span className="badge" data-testid="project-durability">{project.durability === 'indexeddb' ? 'Stored in this browser' : 'Session only · unsaved'}</span>
      {dirty && <span className="badge" data-testid="project-edited">Source changed since opening or manual save</span>}
    </div>
    <div className="project-actions">
      <button onClick={() => void save()} disabled={pending || snapshot.busy}>Save project</button>
      <button onClick={() => void exportProject()} disabled={pending || snapshot.busy}>Export project</button>
      <a className="button-link" href={profileURL('r1')} target="_blank" rel="noopener noreferrer">New project</a>
      <details className="project-open"><summary>Open saved project</summary>
        <label htmlFor="open-project-id">Project ID in this browser</label>
        <input id="open-project-id" value={openId} maxLength={200} onChange={event => setOpenId(event.target.value)} autoComplete="off" spellCheck={false}/>
        {validId ? <a className="button-link" href={profileURL('r1', openId)} target="_blank" rel="noopener noreferrer">Open project in new tab</a> : <p className="fineprint">Enter an existing project ID.</p>}
        <p className="fineprint">Your current tab and its source stay open. Browser storage is local to this origin and browser.</p>
      </details>
    </div>
    {(project.warning || project.unsaved) && <p className="project-warning" role="status">{project.warning ?? 'This project is not durably saved. Export it before closing this tab.'}</p>}
    <p className="fineprint">Save pins the current source. Run also captures its own immutable revision. Browser storage is not a backup.</p>
    <p className="project-message" role="status">{message}</p>
  </section>
    {api && <Suspense fallback={<p role="status">Loading research package controls…</p>}><ResearchPackageControls api={api} snapshot={snapshot}/></Suspense>}
  </>;
}

function Workbench({ session, r1Available }: { session: WorkbenchSession; r1Available: boolean }) {
  const [snapshot, setSnapshot] = useState<WorkbenchSnapshot>(session.snapshot);
  const [notice, setNotice] = useState('');
  const [operationError, setOperationError] = useState('');
  const [tab, setTab] = useState<ResultTab>(() => session.snapshot.artifacts.length > 0 && session.snapshot.views.length === 0 ? 'artifacts' : 'table');
  const [activityTab, setActivityTab] = useState<'diagnostics' | 'logs'>('diagnostics');
  const [selectedId, setSelectedId] = useState('');
  const [selection, setSelection] = useState<Selection>();
  const [selectionError, setSelectionError] = useState('');
  const [linkedSelection, setLinkedSelection] = useState<LinkedSelection>({});
  const [linkedView, setLinkedView] = useState<{ key: string; artifactId?: string; error?: string }>();
  const [automation, setAutomation] = useState<InPageAutomation>();
  const [editorPresent, setEditorPresent] = useState(false);
  const [replacement, setReplacement] = useState<string>();
  const [plainEditor, setPlainEditor] = useState(() => window.matchMedia('(max-width: 700px)').matches);
  const [clipboardPanel, setClipboardPanel] = useState<'copy' | 'paste'>();
  const [pasteSource, setPasteSource] = useState('');
  const [split, setSplit] = useState(50);
  const [maximized, setMaximized] = useState<'source' | 'results'>();
  const workspace = useRef<HTMLElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  const releaseAutomation = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    mounted.current = true;
    const unsubscribe = session.subscribe(setSnapshot);
    const container = editor.current!;
    const observer = new MutationObserver(() => setEditorPresent(Boolean(container.childNodes.length)));
    observer.observe(container, { childList: true });
    if (session.snapshot.mode !== 'headless') void session.bindEditor(container).catch(error => { if (mounted.current) setOperationError(`Editor startup failed: ${messageOf(error)}`); });
    const pagehide = () => { releaseAutomation.current?.(); void session.dispose(); };
    window.addEventListener('pagehide', pagehide, { once: true });
    return () => { mounted.current = false; observer.disconnect(); unsubscribe(); window.removeEventListener('pagehide', pagehide); releaseAutomation.current?.(); void session.dispose(); };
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
  const r1 = snapshot.profile === 'r1';
  useEffect(() => {
    if (!r1) return;
    let closed = false, starting = false;
    let uninstall: (() => void) | undefined;
    const release = () => { closed = true; uninstall?.(); };
    releaseAutomation.current = release;
    const unsubscribe = session.subscribe(value => {
      if (!value.ready || starting || closed) return;
      starting = true;
      void import('../../headless/src/automation.ts').then(({ installAutomation }) => {
        if (closed) return;
        uninstall = installAutomation(window, session);
        setAutomation(window.crystalDeveloper);
      }).catch(error => { if (!closed) setOperationError(`Local automation startup failed: ${messageOf(error)}`); });
    });
    return () => { release(); unsubscribe(); if (releaseAutomation.current === release) releaseAutomation.current = undefined; };
  }, [session, r1]);
  const readPage: ReadScientificPage = useCallback((id, options) => session.readArtifactPage(id, options), [session]);
  const renderCrystal = useCallback(({ structure, unitCell, repeat }: { structure: Structure; unitCell: boolean; repeat: readonly [number, number, number] }) =>
    <CrystalView structure={structure} unitCell={unitCell} repeat={repeat}/>, []);
  const renderSharedStudyStructure = useCallback((structure: Structure) => renderCrystal({ structure, unitCell: true, repeat: [1, 1, 1] }), [renderCrystal]);
  const desiredViewId = tab === 'routes' ? linkedSelection.routeId : tab === 'costs' ? linkedSelection.evaluationId : tab === 'crystal' ? linkedSelection.structureId : undefined;
  const linkedViewKey = `${snapshot.runId ?? 'restored'}:${tab}:${desiredViewId ?? ''}`;
  useEffect(() => {
    let current = true;
    if (!r1 || !desiredViewId) return;
    setLinkedView(undefined);
    void (async () => {
      for (const view of session.snapshot.views.filter(item => item.kind === tab)) {
        const candidate = await session.readArtifact(view.artifactId);
        if (!current) return;
        const value = candidate.value;
        if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
        const target = tab === 'routes' ? value.route : tab === 'costs' ? value.evaluation : value.structure;
        if (target && typeof target === 'object' && !Array.isArray(target) && target.id === desiredViewId) {
          setLinkedView({ key: linkedViewKey, artifactId: view.artifactId }); return;
        }
      }
      if (current) setLinkedView({ key: linkedViewKey, error: 'No retained view for the selected identity. Existing data remain in the table and artifacts; selection does not run a new study.' });
    })().catch(error => { if (current) setLinkedView({ key: linkedViewKey, error: messageOf(error) }); });
    return () => { current = false; };
  }, [session, r1, tab, desiredViewId, linkedViewKey, snapshot.views]);
  useEffect(() => { setLinkedSelection({}); }, [snapshot.runId]);
  const view = snapshot.views.find(item => item.kind === tab);
  const retainedId = snapshot.artifacts.some(artifact => artifact.id === selectedId) ? selectedId : snapshot.artifacts[0]?.id;
  const artifactId = tab === 'artifacts' ? retainedId : r1 && desiredViewId ? linkedView?.key === linkedViewKey ? linkedView.artifactId : undefined : view?.artifactId;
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
  const replaceSource = (text: string) => {
    if (new TextEncoder().encode(text).length > sourceLimit) throw new Error('Source exceeds the 256 KiB UTF-8 limit.');
    setReplacement(session.snapshot.source); session.setSource(text);
    setClipboardPanel(undefined); setNotice('Source replaced. Review it before selecting Run.');
  };
  const copySource = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(session.snapshot.source); setNotice('Source copied.');
    } catch {
      setClipboardPanel('copy'); setNotice('Clipboard access is unavailable. Copy the selected source below with your keyboard or touch selection menu.');
    }
  };
  const paste = async () => {
    let text: string;
    try {
      if (!navigator.clipboard?.readText) throw new Error('Clipboard unavailable');
      text = await navigator.clipboard.readText();
    } catch {
      setPasteSource(''); setClipboardPanel('paste');
      setNotice('Paste into the field below, then choose Replace source.'); return;
    }
    replaceSource(text);
  };
  const moveSplit = (clientX: number) => {
    const bounds = workspace.current?.getBoundingClientRect();
    if (bounds && window.innerWidth > 1100) setSplit(Math.max(30, Math.min(70, Math.round((clientX - bounds.left) / bounds.width * 100))));
  };
  const descriptor = selection?.value as { kind?: string; table?: InlineTable; structure?: Structure; showUnitCell?: boolean } | undefined;
  const stateLabel = snapshot.state.replaceAll('_', ' ');
  const modeLabel = snapshot.mode === 'monaco' ? 'Monaco editor' : snapshot.mode === 'standalone' ? 'Standalone editor' : 'Headless session';
  const otherMode = snapshot.mode === 'monaco' ? 'standalone' : 'monaco';
  const otherUrl = new URL(window.location.href); otherUrl.searchParams.set('mode', otherMode);
  const resultSource = session.latestResult?.run.source ?? selection?.source;
  const sourceStale = Boolean(resultSource && resultSource.revision !== snapshot.revision);
  const resultInput = session.latestResult?.run.input;
  const runInputRevision = resultInput?.revision ?? snapshot.runInputRevision;
  const runInputHash = resultInput?.hash ?? snapshot.runInputHash;
  const inputStale = runInputRevision !== undefined && (snapshot.inputRevision !== runInputRevision || snapshot.inputHash !== runInputHash);
  const stale = sourceStale || inputStale;
  const plain = plainEditor || snapshot.mode === 'headless';
  const resultTabs: readonly ResultTab[] = r1 ? ['table', 'routes', 'costs', 'scatter', 'line', 'crystal', 'artifacts'] : ['table', 'crystal', 'artifacts'];
  return <><header className="site-header"><a className="brand" href="#workbench-top"><Mark/><span>Crystal<span className="brand-light">Developer</span></span></a><div className="header-meta"><span className="badge">{r1 ? 'R1 candidate' : 'R0 workbench'}</span><span className="mode-label">{modeLabel}</span><a href="docs/agent-guide.txt">For agents</a>{r1 && <a href="#json-console">JSON console</a>}<a href={otherUrl.href} target="_blank" rel="noopener noreferrer">Open {otherMode}</a>{r1Available && <a href={profileURL(r1 ? 'r0' : 'r1')} target="_blank" rel="noopener noreferrer">{r1 ? 'Open R0 workbench' : 'Open R1 candidate'}</a>}</div></header>
    <main id="workbench-top"><section className="intro"><div><span className="eyebrow">A study, from source to inspection</span><h1>Explore the structure.<br/><span>Keep the evidence.</span></h1><p>Edit a TypeScript study, run it in the isolated runtime, and inspect the outputs with their exact source.</p></div><div className="intro-note"><span className="status-dot"/> Browser workbench<span>Source → checked execution → retained artifacts</span></div></section>
      <aside className="synthetic-banner"><span className="banner-symbol" aria-hidden="true">◇</span><div><strong>{r1 ? 'Synthetic R1 reference study' : 'Synthetic integration example'}</strong><p>{r1 ? 'The tutorial compares fictional pellet specimens and a declared cost scenario. These are synthetic fixtures, not measured performance, market prices or proof of manufacturability.' : 'The tutorial is a hand-authored two-site cell. It supplies no evidence of stability, material properties, synthesis, or cost.'}</p></div></aside>
      {r1 && <ProjectControls session={session} snapshot={snapshot} api={automation}/>}
      {r1 && snapshot.project && <Suspense fallback={<p role="status">Loading registered source records…</p>}><SharedMaterialStudy session={session} project={snapshot.project} busy={snapshot.busy} renderStructure={renderSharedStudyStructure}/></Suspense>}
      {r1 && snapshot.project && <Suspense fallback={<p role="status">Loading the saved source observation…</p>}><TransportSourceObservation session={session} project={snapshot.project} busy={snapshot.busy}/></Suspense>}
      {r1 && snapshot.project && <Suspense fallback={<p role="status">Loading DataViewer file references…</p>}><DataViewerStructureImport session={session} project={snapshot.project} busy={snapshot.busy}/></Suspense>}
      {r1 && snapshot.project && <Suspense fallback={<p role="status">Loading external structure references…</p>}><ProjectStructureSource session={session} project={snapshot.project} busy={snapshot.busy}/></Suspense>}
      {(operationError || snapshot.error) && <div className="alert" role="alert"><strong>Workbench needs attention</strong><p>{operationError || snapshot.error}</p></div>}
      <div className="layout-tools" aria-label="Workspace layout"><button onClick={() => { setMaximized(undefined); setSplit(50); }}>Restore split</button><button aria-pressed={maximized === 'source'} onClick={() => setMaximized(maximized === 'source' ? undefined : 'source')}>Focus source</button><button aria-pressed={maximized === 'results'} onClick={() => setMaximized(maximized === 'results' ? undefined : 'results')}>Focus results</button><button aria-pressed={plain} onClick={() => setPlainEditor(!plainEditor)} disabled={snapshot.mode === 'headless'}>{plain ? 'Use rich editor' : 'Use plain editor'}</button></div>
      <section ref={workspace} className={`workspace ${maximized ? `focus-${maximized}` : ''}`} style={{ '--source-share': `${split}fr`, '--results-share': `${100 - split}fr` } as React.CSSProperties} aria-label="Study workspace"><div className="panel source-panel" id="source-pane"><div className="panel-heading"><div className="panel-title"><h2>Study source</h2></div><span className="file-label">research.ts <span>· r{snapshot.revision}</span></span></div>
        <div className="run-toolbar"><div className="run-buttons"><button className="primary" onClick={run} disabled={!snapshot.ready || snapshot.busy}><span aria-hidden="true">▷</span> Run study</button><button className="stop" onClick={stop} disabled={!snapshot.busy}><span aria-hidden="true">□</span> Stop</button></div><span className={`run-state ${snapshot.busy ? 'active' : ''}`} role="status"><span className="status-dot"/>{stateLabel}</span></div>
        <div className="editor-shell"><div ref={editor} className="editor-mount" data-testid="study-editor" hidden={plain}/>{(plain || !editorPresent) && <div className="editor-fallback"><label htmlFor="source-fallback">{snapshot.busy ? 'Run source is fixed; edits become the next revision.' : plain ? 'Plain editor · research.ts' : 'Preparing editor · source remains editable'}</label><textarea id="source-fallback" aria-label="Study source, plain editor" spellCheck={false} autoCapitalize="off" autoCorrect="off" value={snapshot.source} onChange={event => { const nextSource = event.currentTarget.value; act(() => session.setSource(nextSource)); }}/></div>}</div>
        <div className="source-tools">
          <button onClick={() => { act(() => replaceSource(r1 ? r1TutorialStudy : tutorialStudy)); }}>Load tutorial</button>
          {r1 && <button onClick={() => { act(() => replaceSource(r1SensitivityStudy)); }}>Load synthetic sensitivity example</button>}
          {r1 && <button onClick={() => { act(() => replaceSource(thermoelectricLegStudy)); }}>Load synthetic TE-leg comparison</button>}
          <button onClick={() => fileInput.current?.click()}>Import .ts</button>
          <button onClick={() => act(copySource)}>Copy source</button>
          <button onClick={() => act(paste)}>Paste source</button>
          <button onClick={() => download(snapshot.source, 'research.ts', 'text/plain;charset=utf-8')}>Download .ts</button>
          {replacement !== undefined && <button onClick={() => { act(() => session.setSource(replacement)); setReplacement(undefined); setNotice('Previous source restored.'); }}>Undo replacement</button>}
          <input ref={fileInput} type="file" accept=".ts,.txt,text/plain" className="sr-only" aria-label="Import TypeScript source" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; act(() => importSource(file)); }}/>
        </div>
        {r1 && <p className="fineprint">The TE-leg example requests an explicit ceramic leg, compares a mismatched batch mass and the legacy mass basis, and retains route and cost views. Piece costs require a matching source-owned batch count and processing history. The tutorial catalogue may have no eligible leg.</p>}
        {clipboardPanel && <div className="clipboard-panel" role="group" aria-label={clipboardPanel === 'copy' ? 'Manual source copy' : 'Manual source paste'}>
          <label htmlFor="clipboard-source">{clipboardPanel === 'copy' ? 'Copy this source using your keyboard or touch selection menu' : 'Paste source here for replacement'}</label>
          <textarea id="clipboard-source" aria-label={clipboardPanel === 'copy' ? 'Source to copy' : 'Source to paste'} readOnly={clipboardPanel === 'copy'} value={clipboardPanel === 'copy' ? snapshot.source : pasteSource} spellCheck={false} maxLength={sourceLimit}
            ref={element => { if (element && clipboardPanel === 'copy') element.select(); }} onChange={event => setPasteSource(event.target.value)}/>
          <div>{clipboardPanel === 'paste' && <button onClick={() => act(() => replaceSource(pasteSource))}>Replace source</button>}<button onClick={() => setClipboardPanel(undefined)}>Close clipboard field</button></div>
        </div>}
        <div className="editor-footer"><span>Ctrl / ⌘ Enter to run · Esc to stop</span><span>{new TextEncoder().encode(snapshot.source).length.toLocaleString()} / 262,144 bytes</span></div>
      </div>
      <div className="workspace-splitter" role="separator" tabIndex={0} aria-label="Resize source and results" aria-orientation="vertical" aria-valuemin={30} aria-valuemax={70} aria-valuenow={split} aria-valuetext={`${split}% source, ${100 - split}% results`} aria-controls="source-pane results-pane"
        onKeyDown={event => {
          const values: Record<string, number> = { ArrowLeft: split - 5, ArrowRight: split + 5, Home: 30, End: 70, Enter: 50 };
          if (Object.hasOwn(values, event.key)) { event.preventDefault(); setSplit(Math.max(30, Math.min(70, values[event.key]))); }
        }}
        onPointerDown={event => { if (event.button === 0) { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); moveSplit(event.clientX); } }}
        onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) moveSplit(event.clientX); }}
        onPointerUp={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}>
        <span aria-hidden="true"/>
      </div>
      <div className="panel results-panel" id="results-pane" data-results-stale={String(stale)}><div className="panel-heading"><div className="panel-title"><h2>Inspect outputs</h2></div><span className="badge subtle">{snapshot.artifacts.length} artifacts</span></div>
        {stale && <p className="stale-notice" role="status" data-testid="stale-results">Earlier {sourceStale && inputStale ? 'source and input' : sourceStale ? 'source' : 'input'} snapshot · retained source revision {resultSource?.revision ?? 'unavailable'}, input revision {runInputRevision ?? 'unavailable'}. Run explicitly to refresh these results.</p>}
        {r1 && linkedSelection.rowId && <div className="linked-selection" data-testid="linked-selection" data-row-id={linkedSelection.rowId} data-route-id={linkedSelection.routeId} data-evaluation-id={linkedSelection.evaluationId}>
          <span>Selected row <code>{linkedSelection.rowId}</code></span><button onClick={() => setLinkedSelection({})}>Clear selection</button>
        </div>}
        <div className="tabs" role="tablist" aria-label="Output views">{resultTabs.map((value, index, values) => <button key={value} role="tab" tabIndex={tab === value ? 0 : -1} aria-selected={tab === value} id={`tab-${value}`} aria-controls="output-panel" onClick={() => setTab(value)}
          onKeyDown={event => {
            const next = event.key === 'ArrowRight' ? (index + 1) % values.length : event.key === 'ArrowLeft' ? (index + values.length - 1) % values.length : event.key === 'Home' ? 0 : event.key === 'End' ? values.length - 1 : undefined;
            if (next !== undefined) { event.preventDefault(); setTab(values[next]); document.getElementById(`tab-${values[next]}`)?.focus(); }
          }}>{resultTabLabels[value]}{value === 'artifacts' && <span>{snapshot.artifacts.length}</span>}</button>)}</div>
        <div className="output-content" id="output-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
          {tab === 'artifacts' && snapshot.artifacts.length > 0 && <label className="artifact-selector">Select artifact<select value={artifactId} onChange={event => setSelectedId(event.target.value)}>{snapshot.artifacts.map(artifact => <option key={artifact.id} value={artifact.id}>{artifact.name} · {artifact.status}</option>)}</select></label>}
          {selectionError ? <div className="alert" role="alert">{selectionError}</div> : r1 && desiredViewId && !artifactId ? <div className="empty" role="status"><h3>Linked view</h3><p>{linkedView?.key === linkedViewKey ? linkedView.error : 'Looking for a retained view with this exact identity…'}</p></div> : !artifactId ? <div className="empty"><div className="empty-icon"><Mark/></div><h3>{snapshot.busy ? 'Study is running' : 'Your results begin here'}</h3><p>{snapshot.busy ? 'Outputs become inspectable when this run finishes.' : 'Run the tutorial to inspect a table, an interactive structure, and artifacts with source provenance.'}</p><span className="empty-label">Retained after the runtime closes</span></div> : !selection ? <div className="empty" role="status">Opening retained artifact…</div> : <>
            {r1 && descriptor?.kind && ['table', 'crystal', 'routes', 'costs', 'scatter', 'line'].includes(descriptor.kind) && <Suspense fallback={<p role="status">Loading retained scientific view…</p>}><ScientificView key={selection.summary.id} descriptor={selection.value} summary={selection.summary} readPage={readPage} selection={linkedSelection} onSelect={setLinkedSelection} renderCrystal={renderCrystal}/></Suspense>}
            {!r1 && tab === 'table' && descriptor?.kind === 'table' && descriptor.table && <><div className="view-heading"><span className="eyebrow">Study-authored table</span><h3>Retained table</h3><p>Values returned by the study, with their supplied units.</p></div><TableView table={descriptor.table}/></>}
            {!r1 && tab === 'crystal' && descriptor?.kind === 'crystal' && descriptor.structure && <><div className="view-heading"><span className="eyebrow">Synthetic structure · {descriptor.structure.sites.length} sites</span><h3>Unit-cell inspection</h3><p>Canonical lattice and fractional coordinates from this artifact.</p></div><CrystalView structure={descriptor.structure} unitCell={Boolean(descriptor.showUnitCell)}/></>}
            <ArtifactDetails selection={selection}/>
          </>}
        </div><div className="results-footer"><span className="status-dot"/>{snapshot.durability === 'indexeddb' ? 'Artifacts stored in this browser' : 'Artifacts kept in this session only'}</div>
      </div></section>
      <section className="panel activity-panel"><div className="activity-heading"><div className="tabs" role="tablist" aria-label="Run activity"><button role="tab" aria-selected={activityTab === 'diagnostics'} onClick={() => setActivityTab('diagnostics')}>Diagnostics <span>{snapshot.diagnostics.length}</span></button><button role="tab" aria-selected={activityTab === 'logs'} onClick={() => setActivityTab('logs')}>Run log <span>{snapshot.logs.length}</span></button></div><span className="fineprint">Latest run · {stateLabel}</span></div>
        <div className="activity-content" role="tabpanel">{activityTab === 'diagnostics' ? snapshot.diagnostics.length ? <ul className="diagnostic-list">{snapshot.diagnostics.map((diagnostic, index) => <li key={index}><span className={`badge ${diagnostic.severity === 'error' ? 'danger' : ''}`}>{diagnostic.severity}</span><div><strong>{diagnostic.code}</strong>{diagnostic.category && <span className="diagnostic-category"> {diagnostic.category}</span>}<p>{diagnostic.message}</p>{diagnostic.line !== undefined && <span className="fineprint">research.ts · line {diagnostic.line}{diagnostic.column !== undefined ? `, column ${diagnostic.column}` : ''}</span>}{diagnostic.rawStack && <details><summary>Raw runtime stack</summary><pre>{diagnostic.rawStack}</pre></details>}</div></li>)}</ul> : <p className="quiet-message">{snapshot.state === 'idle' ? 'Compiler and runtime diagnostics will appear here after a run.' : 'No diagnostics reported for the latest run.'}</p> : snapshot.logs.length ? <ol className="log-list">{snapshot.logs.map((log, index) => <li key={index}><span className="log-sequence">{String(index + 1).padStart(2, '0')}</span><span className="badge">{log.level}</span><div><p>{log.message}</p>{log.data !== undefined && <pre>{pretty(log.data)}</pre>}</div></li>)}</ol> : <p className="quiet-message">No native log entries for the latest run.</p>}</div>
      </section>
      {r1 && <Suspense fallback={<p role="status">Loading local JSON command console…</p>}><AutomationConsole api={automation} snapshot={snapshot}/></Suspense>}
      {r1 && <Suspense fallback={<p role="status">Loading study exports…</p>}><ResultExports api={automation} snapshot={snapshot}/></Suspense>}
      {r1 && automation && snapshot.project && <Suspense fallback={<p role="status">Loading scientific evidence imports…</p>}><ScientificImports key={snapshot.project.id} api={automation} project={snapshot.project}/></Suspense>}
      <div className="notice" role="status">{notice}</div><footer className="page-footer"><span>CrystalDeveloper <span className="footer-divider">/</span> {r1 ? 'R1 candidate workbench' : 'R0 integration workbench'}</span><span>Edits create new revisions. Artifacts keep their original source.</span></footer>
    </main></>;
}

function App() {
  const [session, setSession] = useState<WorkbenchSession>();
  const [error, setError] = useState('');
  const [r1Available, setR1Available] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const parameters = new URLSearchParams(window.location.search);
    const selected = parameters.get('mode');
    const mode = selected === 'standalone' || selected === 'headless' ? selected : 'monaco';
    const startup = new AbortController();
    void (async () => {
      const native = nativeR1Options(); setR1Available(Boolean(native));
      const r1 = parameters.get('profile') !== 'r0' && native;
      const projectId = parameters.get('project');
      const value = await createWorkbenchSession(r1 ? {
        mode, profile: 'r1', signal: startup.signal,
        r1: { ...r1, project: projectId ? { action: 'open', id: projectId } : { action: 'create', id: 'project:' + crypto.randomUUID(), title: 'Synthetic R1 reference study' } },
      } : { mode, signal: startup.signal });
      if (r1 && !projectId) {
        try { value.setSource(r1TutorialStudy); await value.saveProject(); }
        catch (failure) { await value.dispose(); throw failure; }
      }
      return value;
    })().then(value => {
      if (cancelled) { void value.dispose(); return; }
      window.crystalWorkbench = value; setSession(value);
    }).catch(failure => { if (!cancelled) setError(messageOf(failure)); });
    return () => { cancelled = true; startup.abort(); };
  }, []);
  if (error) return <main className="startup"><Mark/><h1>Workbench could not start</h1><p role="alert">{error}</p><button className="primary" onClick={() => window.location.reload()}>Retry startup</button></main>;
  return session ? <Workbench session={session} r1Available={r1Available}/> : <main className="startup" role="status"><Mark/><h1>Opening the workbench</h1><p>Preparing source and artifact storage…</p></main>;
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing workbench root');
createRoot(root).render(<App/>);
