import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { JsonRecord } from '../../../packages/contracts/generated/dtos.js';
import { dataViewerStructureImportLimits, inspectDataViewerStructureFile, type DataViewerStructureInspection } from '../../../packages/data/src/dataviewer-structure-reference.ts';
import type { WorkbenchSession, WorkbenchSnapshot } from '../../headless/src/workbench-session.ts';

type Project = NonNullable<WorkbenchSnapshot['project']>;
type Readback = Awaited<ReturnType<WorkbenchSession['inspectDataViewerStructureImports']>>;
type SaveResult = Awaited<ReturnType<WorkbenchSession['saveDataViewerStructureImport']>>;
const messageOf = (error: unknown) => error instanceof Error ? error.message : 'File operation failed.';
const object = (value: unknown): value is JsonRecord => !!value && typeof value === 'object' && !Array.isArray(value);
const claim = (value: unknown) => typeof value === 'string' && !value.includes('://') && !value.includes('@')
  ? value.slice(0, 160) : 'Not supplied or withheld';
function sourceAddress(value: unknown): string {
  if (typeof value !== 'string') return 'Not supplied';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
      ? url.origin + url.pathname.slice(0, 200) : 'Address withheld';
  } catch { return 'Address withheld'; }
}
function numericArray(value: unknown, depth = 0): boolean {
  return depth <= 2 && Array.isArray(value) && value.length <= 3
    && value.every(item => typeof item === 'number' && Number.isFinite(item) || numericArray(item, depth + 1));
}
function FileClaims({ envelope }: { envelope: JsonRecord }) {
  const metadata = object(envelope.metadata) ? envelope.metadata : {};
  const cell = numericArray(metadata.latticeVectors) ? JSON.stringify(metadata.latticeVectors) : 'Unknown';
  const dimensions = numericArray(metadata.dimensionTypes) ? JSON.stringify(metadata.dimensionTypes) : 'Unknown';
  return <dl>
    <dt>Reported source</dt><dd>{claim(envelope.sourceName ?? envelope.source)}</dd>
    <dt>Reported provider ID</dt><dd>{claim(envelope.source)}</dd>
    <dt>Reported record</dt><dd>{claim(envelope.id)}</dd>
    <dt>Source address</dt><dd>{sourceAddress(envelope.sourceUrl)}</dd>
    <dt>Reported retrieval time</dt><dd>{claim(envelope.retrievedAt)}</dd>
    <dt>Reported format</dt><dd>{claim(envelope.format)}</dd>
    <dt>Reported source format</dt><dd>{claim(metadata.sourceFormat)}</dd>
    <dt>Reported rights</dt><dd>{claim(envelope.license)}</dd>
    <dt>Reported units</dt><dd>{claim(metadata.coordinateUnits ?? metadata.geometryUnits)}</dd>
    <dt>Reported site count</dt><dd>{typeof metadata.siteCount === 'number' ? metadata.siteCount : 'Unknown'}</dd>
    <dt>Reported geometry dimension</dt><dd>{typeof metadata.geometryDimension === 'number' ? metadata.geometryDimension : 'Unknown'}</dd>
    <dt>Reported cell</dt><dd>{cell}</dd>
    <dt>Reported dimension types</dt><dd>{dimensions}</dd>
  </dl>;
}

/** Local file inspection only. No imported URL is followed and no structure is admitted to R1. */
export function DataViewerStructureImport({ session, project, busy }: { session: WorkbenchSession; project: Project; busy: boolean }) {
  const context = useRef({ session, id: project.id, revision: project.revision });
  context.current = { session, id: project.id, revision: project.revision };
  const generation = useRef(0);
  const lifetime = useRef(0);
  const saveIntent = useRef<{ session: WorkbenchSession; id: string; result?: SaveResult }>();
  const [preview, setPreview] = useState<{ raw: string; inspection: DataViewerStructureInspection; generation: number }>();
  const [saved, setSaved] = useState<{ id: string; revision: number; data: Readback }>();
  const [selected, setSelected] = useState('');
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const current = (token: number, id: string, revision: number) => token === generation.current
    && context.current.session === session && context.current.id === id && context.current.revision === revision;
  const finishSave = () => {
    const intent = saveIntent.current;
    if (!intent?.result || context.current.session !== intent.session || context.current.id !== intent.id
      || context.current.revision !== intent.result.revision) return false;
    saveIntent.current = undefined;
    setPreview(undefined); setPending(false);
    setNotice(intent.result.accepted === 'durable' ? 'File reference retained in the project.' : 'File reference is in memory; export the project to retain it.');
    return true;
  };
  useLayoutEffect(() => () => { saveIntent.current = undefined; }, [session, project.id]);
  useLayoutEffect(() => {
    generation.current++; lifetime.current++;
    setPreview(undefined); setSaved(undefined); setSelected(''); setPending(false); setNotice('');
    // A save may publish its new revision before its promise resolves. Only its
    // verified result, matching the current revision, can restore the notice.
    finishSave();
    return () => { generation.current++; lifetime.current++; };
  }, [session, project.id, project.revision]);
  useEffect(() => {
    const life = lifetime.current, id = project.id, revision = project.revision;
    const sameLifetime = () => life === lifetime.current && context.current.session === session
      && context.current.id === id && context.current.revision === revision;
    void Promise.resolve().then(() => session.inspectDataViewerStructureImports(id, revision)).then(data => {
      if (sameLifetime()) setSaved({ id, revision, data });
    }).catch(error => { if (sameLifetime()) setNotice(messageOf(error)); });
  }, [session, project.id, project.revision]);
  const read = async (file: File | undefined) => {
    if (!file) return;
    saveIntent.current = undefined;
    const token = ++generation.current, id = project.id, revision = project.revision;
    setPreview(undefined); setNotice(''); setPending(true);
    try {
      if (!file.size || file.size > dataViewerStructureImportLimits.bytes) throw new Error('Choose a file no larger than 512 KiB.');
      const original = new Uint8Array(await file.arrayBuffer());
      const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(original);
      const encoded = new TextEncoder().encode(raw);
      if (encoded.length !== original.length || encoded.some((byte, index) => byte !== original[index])) throw new Error('The file cannot be preserved as exact UTF-8.');
      const inspection = inspectDataViewerStructureFile(raw);
      if (current(token, id, revision)) setPreview({ raw, inspection, generation: token });
    } catch (error) { if (current(token, id, revision)) setNotice(messageOf(error)); }
    finally { if (current(token, id, revision)) setPending(false); }
  };
  const save = async () => {
    if (!preview || pending || busy) return;
    const token = preview.generation, id = project.id, revision = project.revision;
    if (!current(token, id, revision)) return;
    const intent: { session: WorkbenchSession; id: string; result?: SaveResult } = { session, id };
    saveIntent.current = intent;
    setPending(true); setNotice('');
    try {
      const result = await session.saveDataViewerStructureImport(preview.raw, id, revision);
      if (saveIntent.current !== intent) return;
      intent.result = result;
      if (!finishSave() && (context.current.session !== session || context.current.id !== id || context.current.revision !== revision)) {
        saveIntent.current = undefined;
      }
    } catch (error) {
      if (saveIntent.current !== intent) return;
      saveIntent.current = undefined;
      if (current(token, id, revision)) { setNotice(messageOf(error)); setPending(false); }
    }
  };
  const readback = saved?.id === project.id && saved.revision === project.revision ? saved.data : undefined;
  const active = readback?.references.find(item => item.id === selected);
  return <section className="panel" aria-label="DataViewer file references">
    <h2>DataViewer structure files</h2>
    <p>Inspect a local structure-record JSON file, then retain its exact UTF-8 contents as a project reference. Provider, geometry and rights claims are unverified. Coordinates may already be normalized or rounded. This preserves the uploaded file, not original provider response bytes. No scientific structure or study is created.</p>
    <label>Choose JSON file, up to 512 KiB <input type="file" accept=".json,application/json" disabled={busy || pending}
      onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; void read(file); }}/></label>
    {preview && <div><h3>File preview</h3><p>{preview.inspection.bytes} bytes</p><FileClaims envelope={preview.inspection.envelope}/>
      <button disabled={busy || pending} onClick={() => void save()}>Retain file reference</button>
      <button disabled={pending} onClick={() => { saveIntent.current = undefined; generation.current++; setPreview(undefined); setNotice(''); }}>Discard preview</button></div>}
    {readback?.issues.map((issue, index) => <p role="alert" key={index}>{issue}</p>)}
    {!!readback?.references.length && <label>Saved file reference <select value={selected} onChange={event => setSelected(event.currentTarget.value)}>
      <option value="">Choose a saved reference</option>{readback.references.map(item => <option key={item.id} value={item.id}>{item.rawSHA256.slice(0, 12)}</option>)}
    </select></label>}
    {active && <div><h3>Saved file reference</h3><p>{active.bytes} bytes · SHA-256 {active.rawSHA256}</p>
      <p>Captured in project {active.capturedProjectId}, revision {active.capturedProjectRevision}, at {active.capturedAt}.</p>
      <FileClaims envelope={active.envelope}/></div>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
