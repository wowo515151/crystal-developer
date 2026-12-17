import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { JsonRecord } from '../../../packages/contracts/generated/dtos.js';
import type { WorkbenchSession, WorkbenchSnapshot } from '../../headless/src/workbench-session.ts';
import { ExternalPeriodicStructureView } from './external-periodic-structure-view.tsx';
import { beginStructureOperation, clearStructureSelection, currentStructureSelection, retainedStructureSelection, sameStructureContext, structureOperationIsCurrent, type ScopedStructureSelection, type StructureProjectContext } from './project-structure-source-state.ts';

type Project = NonNullable<WorkbenchSnapshot['project']>;
const records = (value: unknown): readonly JsonRecord[] => Array.isArray(value) ? value.filter(item => item && typeof item === 'object' && !Array.isArray(item)) as JsonRecord[] : [];
const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error);
type SearchResults = { readonly context: StructureProjectContext; readonly requestId: number; readonly searchId: string; readonly values: readonly JsonRecord[] };
type Selection = ScopedStructureSelection<JsonRecord>;
type Retention = {
  readonly requestId: number;
  readonly context: StructureProjectContext;
  result?: { readonly projectId: string; readonly revision: number; readonly created: boolean; readonly record: unknown };
};

export function ProjectStructureSource({ session, project, busy }: { session: WorkbenchSession; project: Project; busy: boolean }) {
  const context: StructureProjectContext = { projectId: project.id, revision: project.revision };
  const contextRef = useRef(context); contextRef.current = context;
  const projectRef = useRef(project); projectRef.current = project;
  const [query, setQuery] = useState('ZnO');
  const [results, setResults] = useState<SearchResults>();
  const [selectedId, setSelectedId] = useState('');
  const [selection, setSelection] = useState<Selection>({ kind: 'none' });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const request = useRef(0), controller = useRef<AbortController | undefined>(undefined);
  const retention = useRef<Retention | undefined>(undefined);
  const saved = project.externalStructureReferences;
  const scopedResults = results && sameStructureContext(results.context, context) ? results : undefined;
  const selectedResult = useMemo(() => scopedResults?.values.find(value => value.id === selectedId), [scopedResults, selectedId]);
  const viewSource = currentStructureSelection(selection, context, request.current, saved);
  const beginOperation = () => {
    const next = beginStructureOperation<JsonRecord>(request.current);
    request.current = next.requestId;
    retention.current = undefined;
    controller.current?.abort(); controller.current = undefined;
    setSelection(next.selection); setError(''); setMessage(''); setPending(false);
    return next.requestId;
  };
  const isCurrent = (requestId: number, captured: StructureProjectContext) => structureOperationIsCurrent(requestId, request.current, captured, contextRef.current);
  const finishRetention = () => {
    const pendingRetention = retention.current, current = contextRef.current;
    if (!pendingRetention?.result || pendingRetention.requestId !== request.current) return;
    const result = pendingRetention.result;
    if (current.projectId !== result.projectId || current.revision !== result.revision) return;
    const linked = retainedStructureSelection(pendingRetention.requestId, request.current, pendingRetention.context,
      result, current, projectRef.current.externalStructureReferences);
    if (linked) setSelection(linked);
    setMessage(linked
      ? `NOMAD structure reference ${result.created ? 'retained' : 'confirmed'} in project revision ${result.revision}.`
      : `Reference ${result.created ? 'retained' : 'confirmed'} in revision ${result.revision}, but the exact saved reference could not be linked. Select it from the saved references.`);
    setPending(false);
  };
  useEffect(() => {
    const pendingRetention = retention.current;
    if (pendingRetention && pendingRetention.requestId === request.current && pendingRetention.context.projectId === project.id
      && (pendingRetention.result ? pendingRetention.result.revision === project.revision
        : project.revision === pendingRetention.context.revision || project.revision === pendingRetention.context.revision + 1)) {
      setResults(undefined); setSelectedId(''); setSelection(clearStructureSelection<JsonRecord>()); setError(''); setMessage('');
      if (pendingRetention.result) finishRetention();
      return;
    }
    retention.current = undefined;
    request.current++; controller.current?.abort(); controller.current = undefined;
    setResults(undefined); setSelectedId(''); setSelection(clearStructureSelection<JsonRecord>()); setError(''); setMessage(''); setPending(false);
  }, [project.id, project.revision]);
  useLayoutEffect(() => {
    setResults(undefined); setSelectedId(''); setSelection(clearStructureSelection<JsonRecord>());
    setPending(false); setError(''); setMessage('');
    return () => {
      request.current++; retention.current = undefined;
      controller.current?.abort(); controller.current = undefined;
    };
  }, [session, project.id]);
  const cancel = () => {
    if (!sameStructureContext(context, contextRef.current)) return;
    request.current++; retention.current = undefined; controller.current?.abort(); controller.current = undefined;
    setResults(undefined); setSelectedId(''); setSelection(clearStructureSelection<JsonRecord>()); setPending(false); setError(''); setMessage('Retrieval cancelled.');
  };
  const search = async () => {
    if (!sameStructureContext(context, contextRef.current)) return;
    const captured = { ...context }, requestId = beginOperation();
    const abort = new AbortController(); controller.current = abort; setResults(undefined); setSelectedId(''); setPending(true);
    try {
      const result = await session.searchExternalPeriodicStructures(query, captured.projectId, captured.revision, abort.signal);
      if (!isCurrent(requestId, captured)) return;
      const found = records(result.results);
      setResults({ context: captured, requestId, searchId: typeof result.searchId === 'string' ? result.searchId : '', values: found });
      if (!found.length) setMessage('No NOMAD structure records matched this search.');
    } catch (failure) { if (isCurrent(requestId, captured)) setError(messageOf(failure)); }
    finally { if (isCurrent(requestId, captured)) setPending(false); }
  };
  const load = async () => {
    if (!sameStructureContext(context, contextRef.current)) return;
    if (!scopedResults?.searchId || !selectedResult || typeof selectedResult.id !== 'string') return;
    const captured = { ...context }, searchId = scopedResults.searchId, recordId = selectedResult.id;
    const requestId = beginOperation(), abort = new AbortController(); controller.current = abort; setPending(true);
    try {
      const loaded = await session.loadExternalPeriodicStructure(searchId, recordId, captured.projectId, captured.revision, abort.signal);
      if (!isCurrent(requestId, captured)) return;
      setSelection({ kind: 'preview', context: captured, requestId, value: loaded });
      setMessage(typeof loaded.rightsMessage === 'string' ? loaded.rightsMessage : 'Retrieved structure is an external provider reference.');
    } catch (failure) { if (isCurrent(requestId, captured)) setError(messageOf(failure)); }
    finally { if (isCurrent(requestId, captured)) setPending(false); }
  };
  const retain = async () => {
    if (!sameStructureContext(context, contextRef.current)) return;
    const visible = currentStructureSelection(selection, context, request.current, saved);
    if (!visible || selection.kind !== 'preview' || !sameStructureContext(selection.context, context)
      || typeof visible.captureId !== 'string' || visible.licenseEligible !== true) return;
    const captured = { ...context }, captureId = visible.captureId;
    const requestId = beginOperation(); setPending(true);
    const pendingRetention: Retention = { requestId, context: captured };
    retention.current = pendingRetention;
    try {
      const result = await session.saveExternalPeriodicStructureReference(captureId, captured.projectId, captured.revision);
      if (retention.current !== pendingRetention || request.current !== requestId) return;
      const current = contextRef.current;
      if (result.projectId !== captured.projectId || result.revision !== captured.revision + (result.created ? 1 : 0)
        || current.projectId !== captured.projectId || (current.revision !== captured.revision && current.revision !== result.revision)) {
        retention.current = undefined;
        setPending(false);
        if (current.projectId === captured.projectId) setError('The save result could not be linked to the current project revision. Inspect the saved references.');
        return;
      }
      pendingRetention.result = result;
      finishRetention();
    } catch (failure) {
      if (retention.current !== pendingRetention || request.current !== requestId) return;
      retention.current = undefined;
      if (isCurrent(requestId, captured)) setError(messageOf(failure));
      if (contextRef.current.projectId === captured.projectId) setPending(false);
    }
  };
  const selectSaved = (id: string) => {
    if (!sameStructureContext(context, contextRef.current)) return;
    const requestId = beginOperation(); setResults(undefined); setSelectedId('');
    if (!saved.some(value => value.id === id)) return;
    setSelection({ kind: 'saved', context: { ...context }, requestId, id });
  };
  const selectResult = (id: string) => {
    if (!sameStructureContext(context, contextRef.current)) return;
    beginOperation(); setSelectedId(id);
  };
  return <section className="project-strip" aria-label="External NOMAD structure references" data-testid="external-periodic-structure-reference">
    <div className="project-status"><strong>External structure reference</strong><span className="fineprint">Search NOMAD and load a selected structure for temporary inspection. The project checks that the returned public record matches your selection. Saving is available only when the provider supplies a recognized reuse license.</span></div>
    <div className="project-actions">
      <label htmlFor="external-structure-query">Exact formula or NOMAD entry ID</label>
      <input id="external-structure-query" value={query} maxLength={120} onChange={event => setQuery(event.currentTarget.value)} disabled={pending || busy}/>
      <button type="button" onClick={() => void search()} disabled={pending || busy || !query.trim()}>Search NOMAD</button>
      {pending && !retention.current && <button type="button" onClick={cancel}>Cancel</button>}
      {scopedResults?.values.length ? <><label htmlFor="external-structure-result">NOMAD result</label><select id="external-structure-result" value={selectedId} onChange={event => selectResult(event.currentTarget.value)} disabled={pending || busy}>
        <option value="">Choose a result</option>{scopedResults.values.map(value => <option key={String(value.id)} value={String(value.id)}>{String(value.title ?? value.id)}</option>)}
      </select><button type="button" onClick={() => void load()} disabled={pending || busy || !selectedId || !scopedResults.searchId}>Load selected record</button></> : null}
      {saved.length > 0 && <><label htmlFor="saved-external-structure">Saved project reference</label><select id="saved-external-structure" value={selection.kind === 'saved' && selection.requestId === request.current && sameStructureContext(selection.context, context) ? selection.id : ''} onChange={event => selectSaved(event.currentTarget.value)} disabled={pending || busy}>
        <option value="">Choose a saved reference</option>{saved.map(value => <option key={String(value.id)} value={String(value.id)}>{String(value.providerRecordId ?? value.id)}</option>)}
      </select></>}
      {selection.kind === 'preview' && viewSource && <button type="button" onClick={() => void retain()} disabled={pending || busy || viewSource.licenseEligible !== true || typeof viewSource.captureId !== 'string'}>Retain in this project</button>}
    </div>
    {error && <p className="project-warning" role="alert">External structure operation failed: {error}</p>}
    {message && <p className="project-message" role="status">{message}</p>}
    {project.externalStructureReferenceIssues.map((issue, index) => <p className="project-warning" role="alert" key={index}>A saved external structure reference failed project or integrity validation. Its stored bytes remain unchanged. {String(issue.id ?? '')}</p>)}
    {saved.length === 0 && !viewSource && <p className="fineprint">No external NOMAD structure reference is saved in this project. Retrieval is user-triggered and no source/catalogue join is made.</p>}
    {viewSource && <ExternalPeriodicStructureView value={viewSource}/>}
  </section>;
}
