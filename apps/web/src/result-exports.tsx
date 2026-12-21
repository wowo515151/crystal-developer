import React, { useEffect, useRef, useState } from 'react';
import type { ArtifactSummary, JsonRecord, JsonValue } from '../../../packages/contracts/generated/dtos.js';
import type { InPageAutomation } from '../../headless/src/automation.ts';
import type { WorkbenchSnapshot } from '../../headless/src/workbench-session.ts';
import { parseConsoleJSON } from './console-json.ts';
import { checkResultTransferPage } from './scientific-view-data.ts';
import './result-exports.css';

function record(value: unknown): value is JsonRecord { return Boolean(value && typeof value === 'object' && !Array.isArray(value)); }
async function hash(text: string): Promise<string> { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(value => value.toString(16).padStart(2, '0')).join(''); }
function download(text: string, filename: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type })), anchor = document.createElement('a');
  anchor.href = url; anchor.download = filename.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 160); anchor.click();
  requestAnimationFrame(() => URL.revokeObjectURL(url));
}
/** Reads the same bounded native export artifact used by the JSON console. */
export async function readResultTransfer(api: InPageAutomation, summary: ArtifactSummary): Promise<JsonRecord> {
  let text = '', offset = 0, total: number | undefined;
  for (;;) {
    const page = await api.readArtifact({ runId: summary.runId, artifactId: summary.id, offset, limit: 1000 });
    checkResultTransferPage(page, summary, offset, total);
    const row = page.rows[0];
    if (total === undefined) total = page.total;
    if (page.offset !== offset || page.total !== total || !record(row) || row.format !== 'json-text' || row.encoding !== 'utf-16'
      || typeof row.text !== 'string' || typeof row.nextOffset !== 'number' || row.nextOffset !== offset + row.text.length
      || page.truncated !== (row.nextOffset < total)) throw new Error('Native export chunk identity or count changed.');
    text += row.text;
    if (text.length > 2097152 || new TextEncoder().encode(text).length > 2097152) throw new Error('Native export exceeds the 2 MiB transfer bound.');
    if (!page.truncated) break;
    if (row.nextOffset <= offset) throw new Error('Native export chunk did not advance.');
    offset = row.nextOffset;
  }
  const value: unknown = JSON.parse(text);
  if (!record(value) || value.format !== 'crystal-result-text' || value.version !== 1 || value.encoding !== 'utf-8'
    || typeof value.text !== 'string' || typeof value.filename !== 'string' || value.filename.length > 160
    || !['application/json', 'text/csv'].includes(String(value.mediaType)) || typeof value.bytes !== 'number'
    || value.bytes !== new TextEncoder().encode(value.text).length || value.bytes > 2097152
    || typeof value.sha256 !== 'string' || await hash(value.text) !== value.sha256) throw new Error('Native export transfer failed its exact text hash or byte check.');
  return value;
}

export default function ResultExports({ api, snapshot }: { api?: InPageAutomation; snapshot: WorkbenchSnapshot }) {
  const [selected, setSelected] = useState(''), [pending, setPending] = useState(false), [message, setMessage] = useState('');
  const [columns, setColumns] = useState(''), [csvManifest, setCsvManifest] = useState<JsonRecord>();
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const artifact = snapshot.artifacts.find(row => row.id === selected) ?? snapshot.artifacts[0];
  const runId = artifact?.runId ?? snapshot.runId;
  const absentCsvFields = csvManifest && typeof csvManifest.rows === 'number' && csvManifest.rows > 0 && Array.isArray(csvManifest.columnPresence)
    ? csvManifest.columnPresence.filter(item => record(item) && typeof item.field === 'string' && item.absentPathCount === csvManifest.rows)
      .map(item => (item as JsonRecord).field as string) : [];
  const operate = async (work: () => Promise<void>) => {
    if (!api || pending) return; setPending(true); setMessage('Preparing a complete bounded export…');
    try { await work(); } catch (error) { if (alive.current) setMessage(error instanceof Error ? error.message : 'Export failed. No partial result was downloaded.'); }
    finally { if (alive.current) setPending(false); }
  };
  const snapshotFile = (kind: 'source' | 'inputs') => operate(async () => {
    if (!api) return;
    const value = kind === 'source' ? await api.getSource() : await api.getInputs();
    download(JSON.stringify(value, null, 2), kind === 'source' ? 'source-snapshot.json' : 'input-snapshot.json', 'application/json');
    if (alive.current) setMessage(`Current ${kind} snapshot downloaded with its exact revision and hash. Completed results retain their own immutable snapshots.`);
  });
  const exportResult = (kind: 'artifact' | 'run', format: 'json' | 'csv') => operate(async () => {
    if (!api || !runId) return;
    const arguments_: JsonRecord = { kind, format, runId, ...(kind === 'artifact' ? { artifactId: artifact!.id } : {}) };
    if (format === 'csv' && columns.trim()) {
      const declared = parseConsoleJSON(columns);
      if (!Array.isArray(declared)) throw new Error('CSV columns must be a JSON array.');
      arguments_.columns = declared as JsonValue[];
    }
    const response = await api.dispatch({ protocolVersion: 1, requestId: 'export:' + crypto.randomUUID(), method: 'exportResult', arguments: arguments_ });
    if (!response.ok || !record(response.value) || typeof response.value.id !== 'string' || typeof response.value.runId !== 'string') throw new Error(`Export rejected: ${response.error?.code ?? 'INVALID_RESPONSE'}.`);
    const value = await readResultTransfer(api, response.value as unknown as ArtifactSummary);
    if (!alive.current) return;
    download(value.text as string, value.filename as string, value.mediaType as string);
    setCsvManifest(format === 'csv' && record(value.presentation) ? value.presentation : undefined);
    setMessage(format === 'csv' ? 'Complete CSV downloaded. Download its presentation manifest below; authoritative JSON keeps the unmodified scientific values.'
      : 'Complete retained JSON downloaded with source, inputs, manifest, exact versions and provenance. Referenced packs are required for replay.');
  });
  return <section className="panel result-exports" aria-labelledby="result-exports-heading" data-testid="result-exports">
    <div className="panel-heading"><h2 id="result-exports-heading">Export study evidence</h2><span className="badge">Exact snapshots and retained data</span></div>
    <div className="export-body">
      <p>Export the current source or inputs, or the immutable data belonging to a completed run. A result file includes its exact snapshot, conditions, provenance and versions. Published packs are referenced by hash and are required for replay.</p>
      <div className="export-actions"><button disabled={!api || pending} onClick={() => void snapshotFile('source')}>Download source snapshot</button><button disabled={!api || pending} onClick={() => void snapshotFile('inputs')}>Download input snapshot</button></div>
      <label htmlFor="export-artifact">Retained artifact<select id="export-artifact" aria-label="Artifact to export" value={artifact?.id ?? ''} onChange={event => { setSelected(event.currentTarget.value); setCsvManifest(undefined); }} disabled={!snapshot.artifacts.length || pending}>
        {snapshot.artifacts.map(row => <option value={row.id} key={row.id}>{row.kind} · {row.name}</option>)}
        {!snapshot.artifacts.length && <option value="">Run a study to retain artifacts</option>}
      </select></label>
      <div className="export-actions"><button disabled={!api || !artifact || pending || snapshot.busy} onClick={() => void exportResult('artifact', 'json')}>Download artifact evidence JSON</button><button disabled={!api || !runId || pending || snapshot.busy} onClick={() => void exportResult('run', 'json')}>Download complete run JSON</button><button disabled={!api || !artifact || pending || snapshot.busy} onClick={() => void exportResult('artifact', 'csv')}>Download complete table CSV</button></div>
      <details><summary>CSV column types</summary><p>Default columns retain nested records as JSON cells. For explicit fields, declare an array of <code>{'{"field":"cost.perKgAccepted.value","label":"Exact cost","kind":"decimal"}'}</code>. Kinds are text, number, decimal or json. Decimal fields must contain actual ordinary decimal strings. Include the corresponding status and conditions fields when inspecting unknowns. Text escaping is recorded separately.</p><label htmlFor="csv-export-columns">Optional CSV columns JSON<textarea id="csv-export-columns" value={columns} onChange={event => setColumns(event.currentTarget.value)} maxLength={65536} spellCheck={false} placeholder="[]"/></label></details>
      {csvManifest && <button onClick={() => download(JSON.stringify(csvManifest, null, 2), 'csv-presentation-manifest.json', 'application/json')}>Download CSV presentation manifest</button>}
      {absentCsvFields.length > 0 && <p role="status">These CSV fields were absent in every row and appear blank: {absentCsvFields.join(', ')}. Review the field paths or download the authoritative JSON.</p>}
      {(snapshot.project?.unsaved || snapshot.durability === 'memory') && <p className="export-warning">Some data are kept in memory only. Export the project and retained results before closing this tab.</p>}
      <p className="fineprint">Exports are limited to 2 MiB including their transport metadata, 10,000 rows and 64 artifacts. Oversized exports fail explicitly; select individual artifacts. CSV is presentation data. Use the original JSON for scientific inspection and project import.</p>
      <p role="status" data-testid="export-message">{message}</p>
    </div>
  </section>;
}
