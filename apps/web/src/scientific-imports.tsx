import React, { useEffect, useRef, useState } from 'react';
import type { JsonRecord, JsonValue } from '../../../packages/contracts/generated/dtos.js';
import type { HypothesisRegistration } from '../../../packages/imports/src/types.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { ThermoelectricSourcePreview } from './thermoelectric-source-preview.tsx';
import { SiliconSourcePreview } from './silicon-source-preview.tsx';
import './scientific-imports.css';

export interface ScientificImportsAPI {
  registerHypothesis(request: { registration: HypothesisRegistration; expectedProjectRevision: number }): Promise<JsonRecord>;
  importScientificRecord(request: { text: string; expectedProjectRevision: number }): Promise<JsonRecord>;
  listImportedEvidence(request: { offset: number; limit: number }): Promise<JsonRecord>;
  compareExperiment(request: { id: string; version: string; offset: number; limit: number }): Promise<JsonRecord>;
}
export interface ScientificImportsProps {
  readonly api: ScientificImportsAPI;
  readonly project: { readonly id: string; readonly revision: number; readonly sourceHash?: string; readonly inputHash?: string; readonly packs?: readonly { readonly id: string; readonly version: string; readonly manifestSHA256: string }[] };
  /** Only an actual retained saved-route registration selected by the native UI owner. */
  readonly candidate?: { readonly registration: HypothesisRegistration; readonly label: string };
}
const sourceLimit = 524288, registrationLimit = 4096, pageSize = 20;
type Row = Record<string, JsonValue>;
interface Page { total: number; offset: number; limit: number; rows: Row[]; revision?: number }
function badResponse(): never { const error = new Error(); Object.assign(error, { code: 'INVALID_NATIVE_RESPONSE' }); throw error; }
function record(value: unknown): Row { if (!value || typeof value !== 'object' || Array.isArray(value)) badResponse(); return value as Row; }
function string(value: unknown, fallback = 'Not supplied'): string { return typeof value === 'string' ? value : fallback; }
function display(value: JsonValue | undefined): string { return value === undefined || value === null ? 'Not reported' : typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value); }
function ComparisonEvidenceDetails({ value }: { value: JsonValue | undefined }) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return <p>Original evidence unavailable</p>;
  return <details><summary>Original method, provenance and uncertainty</summary><dl>
    <dt>Method</dt><dd><pre>{display(value.method)}</pre></dd>
    <dt>Provenance</dt><dd><pre>{display(value.provenance)}</pre></dd>
    <dt>Original uncertainty</dt><dd><pre>{display(value.uncertainty)}</pre></dd>
  </dl></details>;
}
function DensityDifference({ value }: { value: JsonValue | undefined }) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || typeof value.value !== 'number' || !Number.isFinite(value.value) || typeof value.unit !== 'string' || !value.unit)
    return <span>Unavailable</span>;
  return <span>{display(value.value)} {value.unit}</span>;
}
function utf8Bytes(value: string, max: number): number {
  if (value.length > max) return max + 1; let bytes = 0;
  for (let i = 0; i < value.length; i++) { const code = value.charCodeAt(i); if (code < 128) bytes++; else if (code < 2048) bytes += 2; else if (code >= 0xd800 && code <= 0xdbff && value.charCodeAt(i + 1) >= 0xdc00 && value.charCodeAt(i + 1) <= 0xdfff) { i++; bytes += 4; } else bytes += 3; if (bytes > max) return bytes; }
  return bytes;
}
function failure(error: unknown): string {
  const data = error && typeof error === 'object' ? error as { code?: unknown; field?: unknown } : {}, code = typeof data.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(data.code) ? data.code : 'REQUEST_FAILED';
  const field = typeof data.field === 'string' && /^[A-Za-z0-9_.]{1,100}$/.test(data.field) ? ' (' + data.field + ')' : '';
  return code === 'REVISION_CONFLICT' ? 'The project changed. Refresh evidence and retry with its current revision.' : 'Request failed: ' + code + field + '. No execution or promotion was requested.';
}
function response(value: JsonRecord, projectId: string): Row {
  inspectJson(value, { maxBytes: 262144, maxDepth: 40, maxNodes: 50000 }); const result = record(value);
  if (result.project !== undefined) { const project = record(result.project); if (project.projectId !== projectId || !Number.isSafeInteger(project.revision) || (project.revision as number) < 1) badResponse(); }
  return result;
}
function page(value: Row): Page {
  if (!Number.isSafeInteger(value.total) || (value.total as number) < 0 || !Number.isSafeInteger(value.offset) || (value.offset as number) < 0 || !Number.isSafeInteger(value.limit) || (value.limit as number) < 1 || (value.limit as number) > pageSize || !Array.isArray(value.rows) || value.rows.length > pageSize) badResponse();
  const rows = value.rows.map(record); for (const row of rows) if (row.hypothesis) record(row.hypothesis);
  return { total: value.total as number, offset: value.offset as number, limit: value.limit as number, rows, ...(value.project ? { revision: record(value.project).revision as number } : {}) };
}
function Identity({ value }: { value: Row }) {
  const keys = ['id', 'version', 'hash', 'runId', 'sourceHash', 'inputHash', 'routeId', 'routeVersion', 'scenarioId', 'scenarioVersion', 'scenarioHash'];
  return <dl className="scientific-imports__identity">{keys.filter(key => value[key] !== undefined).map(key => <div key={key}><dt>{key.replace(/([A-Z])/g, ' $1')}</dt><dd>{display(value[key])}</dd></div>)}</dl>;
}
function Pager({ value, busy, label, onPage }: { value: Page; busy: boolean; label: string; onPage(offset: number): void }) {
  return <nav className="scientific-imports__pager" aria-label={label + ' pages'}><button type="button" disabled={busy || value.offset === 0} onClick={() => onPage(Math.max(0, value.offset - value.limit))}>Previous {label}</button><span>{value.total ? `${value.offset + 1}–${Math.min(value.total, value.offset + value.rows.length)} of ${value.total}` : '0 records'}</span><button type="button" disabled={busy || value.offset + value.rows.length >= value.total} onClick={() => onPage(value.offset + value.limit)}>Next {label}</button></nav>;
}

/** Native data-only controls. Scientific validation and persistence remain in the shared facade. */
export function ScientificImports({ api, project, candidate }: ScientificImportsProps) {
  const [registrationText, setRegistrationText] = useState(''), [sourceText, setSourceText] = useState(''), [busy, setBusy] = useState(false), [fileLoading, setFileLoading] = useState(false), [status, setStatus] = useState(''), [error, setError] = useState('');
  const [evidence, setEvidence] = useState<Page>(), [comparison, setComparison] = useState<Page>(), [selected, setSelected] = useState<{ id: string; version: string; hypothesis?: Row }>(), [hypothesis, setHypothesis] = useState<Row>(), [receipt, setReceipt] = useState<Row>();
  const [revision, setRevision] = useState(project.revision), [storageWarning, setStorageWarning] = useState('');
  const scope = useRef(0), mounted = useRef(false), locked = useRef(false), revisionRef = useRef(project.revision), currentProject = useRef(project.id);
  function updateProject(result: Row) {
    if (!result.project) return; const state = record(result.project), next = state.revision as number;
    revisionRef.current = Math.max(revisionRef.current, next); setRevision(revisionRef.current);
    setStorageWarning(state.unsaved === true ? 'Evidence is only in memory. Export the project before closing. ' + string(state.warning, '') : '');
  }
  async function perform(label: string, work: () => Promise<JsonRecord>, accept: (result: Row) => string | Promise<string>) {
    if (locked.current || !mounted.current) return; locked.current = true; setBusy(true); setError(''); setStatus(label + '…'); const active = scope.current, projectId = project.id;
    try { const result = response(await work(), projectId); if (!mounted.current || active !== scope.current) return; updateProject(result); const message = await accept(result); if (mounted.current && active === scope.current) setStatus(message); }
    catch (problem) { if (mounted.current && active === scope.current) { setError(failure(problem)); setStatus(''); } }
    finally { locked.current = false; if (mounted.current) setBusy(false); }
  }
  function refresh(offset = 0) { void perform('Loading evidence', () => api.listImportedEvidence({ offset, limit: pageSize }), result => { setEvidence(page(result)); return 'Evidence metadata refreshed. Every imported record remains quarantined.'; }); }
  useEffect(() => {
    mounted.current = true; scope.current++; currentProject.current = project.id; revisionRef.current = project.revision; setRevision(project.revision); setEvidence(undefined); setComparison(undefined); setSelected(undefined); setHypothesis(undefined); setReceipt(undefined); setRegistrationText(''); setSourceText(''); setFileLoading(false); setStorageWarning(''); setStatus(''); setError('');
    // The UI owner keys this panel by project/session. Late results from an old project are ignored.
    if (!locked.current) refresh();
    return () => { mounted.current = false; scope.current++; };
  }, [project.id]);
  useEffect(() => { if (currentProject.current === project.id) { revisionRef.current = Math.max(revisionRef.current, project.revision); setRevision(revisionRef.current); } }, [project.id, project.revision]);
  const expectedRevision = () => Math.max(revisionRef.current, project.revision);
  function register() {
    if (utf8Bytes(registrationText, registrationLimit) > registrationLimit) { setError('Registration JSON exceeds 4 KiB.'); return; }
    let registration: HypothesisRegistration;
    try { const parsed: unknown = JSON.parse(registrationText); inspectJson(parsed, { maxBytes: registrationLimit, maxDepth: 8, maxNodes: 64 }); registration = record(parsed) as unknown as HypothesisRegistration; }
    catch { setError('Enter bounded registration JSON. The native service will validate all saved run and artifact bindings.'); return; }
    void perform('Registering original hypothesis', () => api.registerHypothesis({ registration, expectedProjectRevision: expectedRevision() }), result => { setHypothesis(record(result.hypothesis)); return 'Original saved hypothesis registered. Imported observations cannot overwrite its predictions.'; });
  }
  function importRecord() {
    if (utf8Bytes(sourceText, sourceLimit) > sourceLimit) { setError('Scientific JSON exceeds 512 KiB in UTF-8.'); return; }
    void perform('Validating and retaining scientific JSON', () => api.importScientificRecord({ text: sourceText, expectedProjectRevision: expectedRevision() }), async result => {
      setReceipt(record(result.receipt));
      try { const latest = response(await api.listImportedEvidence({ offset: 0, limit: pageSize }), project.id); if (mounted.current && currentProject.current === project.id) { updateProject(latest); setEvidence(page(latest)); } }
      catch { return 'Import was retained as quarantined user input. Refresh evidence to see its current metadata.'; }
      return result.deduplicated === true ? 'Existing record retained; duplicate source was checked against the project revision.' : 'Record retained as quarantined, unreviewed user input. No execution or promotion occurred.';
    });
  }
  function compare(item: { id: string; version: string; hypothesis?: Row }, offset = 0) {
    void perform('Comparing retained experiment', () => api.compareExperiment({ id: item.id, version: item.version, offset, limit: pageSize }), result => { setSelected(item); setComparison(page(result)); return 'Original prediction and imported observation are shown separately. Unknown contexts remain unknown.'; });
  }
  async function chooseFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (!file || busy || fileLoading) return;
    if (file.size > sourceLimit) { setError('Scientific JSON file exceeds 512 KiB.'); return; }
    const active = scope.current; setFileLoading(true);
    try { const body = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); if (mounted.current && scope.current === active) { setSourceText(body); setError(''); setStatus('JSON text loaded locally. Select “Retain scientific JSON” to validate and save it.'); } }
    catch { if (mounted.current && scope.current === active) setError('The file must contain valid UTF-8 JSON text.'); }
    finally { if (mounted.current && scope.current === active) setFileLoading(false); }
  }
  const textBytes = utf8Bytes(sourceText, sourceLimit), working = busy || fileLoading;
  return <section className="scientific-imports" aria-labelledby="scientific-imports-title" aria-busy={working}>
    <header><h2 id="scientific-imports-title">Scientific imports and experimental evidence</h2><p>Retain canonical JSON and compare observations with an original saved hypothesis. Imports remain <strong>user input · unreviewed · quarantined</strong>.</p></header>
    <dl className="scientific-imports__identity"><div><dt>Project</dt><dd>{project.id}</dd></div><div><dt>Expected project revision</dt><dd>{revision}</dd></div><div><dt>Saved project source SHA-256</dt><dd>{project.sourceHash ?? 'Available in the original hypothesis binding'}</dd></div><div><dt>Saved project input SHA-256</dt><dd>{project.inputHash ?? 'Available in the original hypothesis binding'}</dd></div></dl>
    {project.packs && <details><summary>Exact project pack versions</summary><ul>{project.packs.map(pack => <li key={pack.id}><strong>{pack.id}</strong> · {pack.version}<code>{pack.manifestSHA256}</code></li>)}</ul></details>}
    {storageWarning && <p role="alert" className="scientific-imports__warning">{storageWarning}</p>}
    <p role="status" aria-live="polite">{status}</p>{error && <p role="alert" className="scientific-imports__error">{error}</p>}
    <div className="scientific-imports__controls">
      <fieldset disabled={working}><legend>1. Bind an original saved hypothesis</legend><p>Use saved run, route artifact and scenario reference IDs from this project. The native service verifies source, inputs, pack versions and artifact contents.</p>
        {candidate && <button type="button" onClick={() => setRegistrationText(JSON.stringify(candidate.registration, null, 2))}>Use selected saved route: {candidate.label}</button>}
        <label htmlFor="hypothesis-registration-json">Saved hypothesis registration JSON (4 KiB maximum)</label><textarea id="hypothesis-registration-json" value={registrationText} maxLength={registrationLimit} rows={6} spellCheck={false} onChange={event => setRegistrationText(event.target.value)} />
        <button type="button" disabled={!registrationText.length} onClick={register}>Register original hypothesis</button>
        {hypothesis && <details open><summary>Registered original context</summary><Identity value={hypothesis} /></details>}
      </fieldset>
      <fieldset disabled={working}><legend>2. Retain scientific JSON</legend><p>Supported envelopes: structure, property, native process recipe, scenario and experimental result. A mined source RecipeRecord is a different format. Code-like text and URLs stay data.</p>
        <label htmlFor="scientific-json-file">Load a local JSON file</label><input id="scientific-json-file" type="file" accept=".json,application/json" onChange={event => { void chooseFile(event); }} />
        <label htmlFor="scientific-record-json">Canonical scientific JSON (512 KiB UTF-8 maximum)</label><textarea id="scientific-record-json" value={sourceText} maxLength={sourceLimit} rows={9} spellCheck={false} onChange={event => setSourceText(event.target.value)} aria-describedby="scientific-json-size" />
        <p id="scientific-json-size">{textBytes > sourceLimit ? 'Over limit' : textBytes.toLocaleString()} UTF-8 bytes. Exact submitted text is retained in the project backup.</p><button type="button" disabled={!sourceText.length || textBytes > sourceLimit} onClick={importRecord}>Retain scientific JSON</button>
        {receipt && <details open><summary>Latest import receipt</summary><Identity value={{ id: receipt.id, sourceHash: receipt.sourceHash, hash: receipt.recordHash }} /><p>Native context: {string(receipt.context)}. Eligibility: {string(receipt.eligibility)}.</p><pre>{display(receipt.reasons)}</pre></details>}
      </fieldset>
    </div>
    <section aria-labelledby="imported-evidence-title"><h3 id="imported-evidence-title">Retained evidence metadata</h3><button type="button" disabled={working} onClick={() => refresh(evidence?.offset ?? 0)}>Refresh evidence</button>
      {evidence && <><Pager value={evidence} busy={working} label="evidence" onPage={refresh} />{evidence.revision !== revision && <p>Metadata page captured at project revision {evidence.revision ?? 'unknown'}; current revision is {revision}. Refresh to check newer evidence.</p>}
        {!evidence.rows.length ? <p>No imported records on this page.</p> : <ul className="scientific-imports__records">{evidence.rows.map((row, index) => <li key={string(row.receiptId, String(index))}>
          <h4>{string(row.id)} · version {string(row.version)}</h4><p>{string(row.kind)} · <strong>Quarantined · unreviewed user input</strong></p>
          <p>Availability: {string(row.state, 'Unknown')}{row.kind === 'experiment' ? ` · Outcome: ${string(row.outcome, 'Not supplied by native metadata')}` : ''}{row.code ? ` · ${string(row.code)}` : ''}</p>
          <details><summary>Receipt and original context</summary><Identity value={{ id: row.receiptId, sourceHash: row.sourceHash, hash: row.recordHash }} />{row.hypothesis && <Identity value={record(row.hypothesis)} />}</details>
          {row.kind === 'experiment' && <button type="button" disabled={working || row.state === 'unavailable' || typeof row.id !== 'string' || typeof row.version !== 'string'} onClick={() => compare({ id: string(row.id), version: string(row.version), ...(row.hypothesis ? { hypothesis: record(row.hypothesis) } : {}) })}>Compare experiment {string(row.id)}</button>}
        </li>)}</ul>}</>}
    </section>
    {comparison && selected && <section aria-labelledby="experiment-comparison-title"><h3 id="experiment-comparison-title">Original hypothesis versus experiment {selected.id}</h3><p>Version {selected.version}. Failed, partial and missing observations remain evidence; no model or prediction is replaced.</p>{selected.hypothesis && <Identity value={selected.hypothesis} />}<Pager value={comparison} busy={working} label="comparison" onPage={offset => compare(selected, offset)} />
      <div className="scientific-imports__scroll" tabIndex={0} role="region" aria-label="Scrollable exact experiment comparison"><table><caption>Original values, units, conditions and evidence; no automatic statistical conclusion</caption><thead><tr><th scope="col">Property / compatibility</th><th scope="col">Original prediction</th><th scope="col">Imported observation</th><th scope="col">Density difference (observed − predicted)</th><th scope="col">Context reasons</th></tr></thead><tbody>{comparison.rows.map((row, index) => <tr key={index}><th scope="row">{string(row.propertyId)}<br />{string(row.compatibility, 'Unknown')}</th><td><p>{string(row.predictionId, 'No prediction ID')}</p><pre>{display(row.predicted)}</pre><p>{display(row.predictedUnit)} · basis {display(row.predictedBasis)}</p><pre>{display(row.predictedConditions)}</pre><ComparisonEvidenceDetails value={row.predictedEvidence} /></td><td><p>{string(row.observationId, 'No observation ID')}</p><pre>{display(row.observed)}</pre><p>{display(row.observedUnit)} · basis {display(row.observedBasis)}</p><pre>{display(row.observedConditions)}</pre><ComparisonEvidenceDetails value={row.observedEvidence} /></td><td><DensityDifference value={row.densityDifference} /></td><td><pre>{display(row.reasons)}</pre></td></tr>)}</tbody></table></div>
    </section>}
    <SiliconSourcePreview />
    <ThermoelectricSourcePreview />
  </section>;
}
export default ScientificImports;
