import React, { useEffect, useRef, useState } from 'react';
import type { ArtifactSummary, ImportResearchPackageResult } from '../../../packages/contracts/generated/dtos.js';
import type { InPageAutomation } from '../../headless/src/automation.ts';
import type { WorkbenchSnapshot } from '../../headless/src/workbench-session.ts';
import { validateResearchPackageJSON, type ResearchPackage } from '../../../packages/projects/src/research-package.ts';
import { readVerifiedImportArchive } from './import-archive-file.ts';
import { profileURL } from './ui-profile.ts';

const maxBytes = 2_097_152;
const chunkUTF16 = 65_536;
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
async function sha256(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('');
}
function safeErrorCode(error: unknown): string | undefined {
  const value = isRecord(error) && typeof error.code === 'string' ? error.code : undefined;
  return value && ['VALIDATION_FAILED', 'RESOURCE_LIMIT', 'INTEGRITY_MISMATCH', 'REFERENCE_UNRESOLVED',
    'DEPENDENCY_UNAVAILABLE', 'REVISION_CONFLICT', 'CANCELLED', 'UNAVAILABLE', 'UNSUPPORTED_CAPABILITY'].includes(value) ? value : undefined;
}
function missingDependencies(manifest: ResearchPackage) {
  return manifest.dependencies.filter(item => item.availability !== 'included' ||
    item.kind === 'license' && item.rightsStatus !== 'evidence-recorded');
}
function PackageCompleteness({ manifest }: { manifest: ResearchPackage }) {
  const missing = missingDependencies(manifest);
  return <div className="project-warning" data-testid="research-package-export-summary">
    <strong>Package status: {manifest.completeness.state}; replay: {manifest.replayCompatibility.state}.</strong>
    <p>Dependency inventory: {manifest.completeness.dependencyInventory}. {missing.length} dependencies or rights records are unavailable or unresolved.</p>
    {missing.length > 0 && <ul aria-label="Missing research package dependencies">{missing.map(item =>
      <li key={`${item.kind}:${item.id}:${item.version}`}>{item.kind}: {item.id}@{item.version} — {item.availability}{item.kind === 'license' && item.rightsStatus !== 'evidence-recorded' ? ' — rights evidence unresolved' : ''}</li>)}</ul>}
    {manifest.replayCompatibility.blockers.length > 0 && <p>Replay blockers: {manifest.replayCompatibility.blockers.join(', ')}.</p>}
    {manifest.completeness.reasons.length > 0 && <p>Completeness reasons: {manifest.completeness.reasons.join(', ')}.</p>}
    <p>This package is staged inert data. Importing it creates a separate project, keeps this project unchanged, and never executes the included source.</p>
  </div>;
}

export default function ResearchPackageControls({ api, snapshot }: { api?: InPageAutomation; snapshot: WorkbenchSnapshot }) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [selectedFile, setSelectedFile] = useState<File>();
  const [exportManifest, setExportManifest] = useState<ResearchPackage>();
  const [importResult, setImportResult] = useState<ImportResearchPackageResult>();
  const pendingRef = useRef(false);
  const alive = useRef(true);
  const activeProjectId = snapshot.project?.id;
  const activeProjectIdRef = useRef(activeProjectId);
  activeProjectIdRef.current = activeProjectId;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  if (!snapshot.project) return null;

  const operate = async (work: () => Promise<void>) => {
    if (!api || pendingRef.current) return;
    pendingRef.current = true;
    if (alive.current) { setPending(true); setMessage(''); }
    try { await work(); }
    catch (error) {
      const code = safeErrorCode(error);
      if (alive.current) setMessage(code ? `Package operation failed (${code}). Review storage status before retrying.` : 'Package operation failed. Review storage status before retrying.');
    } finally {
      pendingRef.current = false;
      if (alive.current) setPending(false);
    }
  };

  const exportPackage = () => operate(async () => {
    if (!api) return;
    setExportManifest(undefined); setImportResult(undefined);
    const summary: ArtifactSummary = await api.exportResearchPackage();
    if (!alive.current) return;
    if (summary.kind !== 'project' || summary.name !== 'research-package.json' || summary.status !== 'complete' || summary.bytes > maxBytes) {
      throw new Error('INVALID_EXPORT_SUMMARY');
    }
    let text = '', offset = 0, total: number | undefined;
    for (;;) {
      if (!alive.current) return;
      const page = await api.readArtifact({ runId: summary.runId, artifactId: summary.id, offset, limit: 1000 });
      if (!alive.current) return;
      const row = page.rows[0];
      if (total === undefined) total = page.total;
      if (page.offset !== offset || page.total !== total || !isRecord(row) || row.format !== 'json-text' || row.encoding !== 'utf-16' ||
          typeof row.text !== 'string' || typeof row.nextOffset !== 'number' || row.nextOffset !== offset + row.text.length ||
          page.truncated !== (row.nextOffset < total)) throw new Error('INVALID_EXPORT_CHUNK');
      text += row.text;
      if (row.nextOffset <= offset || row.nextOffset > maxBytes || text.length > maxBytes || new TextEncoder().encode(text).length > maxBytes) {
        throw new Error('EXPORT_LIMIT');
      }
      if (!page.truncated) break;
      offset = row.nextOffset;
    }
    const bytes = new TextEncoder().encode(text);
    if (bytes.length !== summary.bytes) throw new Error('EXPORT_SIZE_MISMATCH');
    if (!alive.current) return;
    const checked = await validateResearchPackageJSON(text, sha256);
    if (checked.manifest.format !== 'crystal-research-package' || checked.manifest.packageVersion !== 1) throw new Error('INVALID_PACKAGE_FORMAT');
    if (!alive.current) return;
    setExportManifest(checked.manifest);
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'research-package.json'; anchor.click();
    requestAnimationFrame(() => URL.revokeObjectURL(url));
    if (alive.current) setMessage('Research package downloaded. It is incomplete; review the missing dependencies and limitations below.');
  });

  const importPackage = () => operate(async () => {
    if (!api || !selectedFile) throw new Error('FILE_REQUIRED');
    setImportResult(undefined); setExportManifest(undefined);
    if (selectedFile.size < 1 || selectedFile.size > maxBytes) throw new Error('RESOURCE_LIMIT');
    const raw = new Uint8Array(await selectedFile.arrayBuffer());
    if (!alive.current) return;
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
    const bytes = new TextEncoder().encode(text);
    if (bytes.length !== raw.length || bytes.some((byte, index) => byte !== raw[index])) throw new Error('INVALID_UTF8');
    if (!alive.current) return;
    const checked = await validateResearchPackageJSON(text, sha256);
    if (checked.manifest.format !== 'crystal-research-package' || checked.manifest.packageVersion !== 1) throw new Error('INVALID_PACKAGE_FORMAT');
    const transferSHA256 = await sha256(text);
    if (!alive.current) return;
    const staged = await api.stageImport({ format: 'crystal-research-package', version: 1, bytes: bytes.length, sha256: transferSHA256 });
    if (!alive.current) return;
    if (staged.nextOffsetUTF16 !== 0 || staged.receivedBytes !== 0 || staged.maxChunkUTF16 !== chunkUTF16) throw new Error('INVALID_STAGE');
    let offsetUTF16 = 0, receivedBytes = 0;
    while (offsetUTF16 < text.length) {
      if (!alive.current) return;
      let end = Math.min(offsetUTF16 + chunkUTF16, text.length);
      if (end < text.length && end > offsetUTF16) {
        const last = text.charCodeAt(end - 1), next = text.charCodeAt(end);
        if (last >= 0xD800 && last <= 0xDBFF && next >= 0xDC00 && next <= 0xDFFF) end--;
      }
      const chunk = text.slice(offsetUTF16, end);
      if (!chunk || chunk.length > chunkUTF16) throw new Error('INVALID_CHUNK');
      const written = await api.writeImportChunk({ handle: staged.handle, offsetUTF16, text: chunk });
      if (!alive.current) return;
      if (written.handle !== staged.handle || written.nextOffsetUTF16 !== end) throw new Error('INVALID_CHUNK_RESPONSE');
      receivedBytes = new TextEncoder().encode(text.slice(0, end)).length;
      if (written.receivedBytes !== receivedBytes || written.receivedBytes > maxBytes || written.complete !== (end === text.length)) {
        throw new Error('INVALID_CHUNK_RESPONSE');
      }
      offsetUTF16 = end;
    }
    if (receivedBytes !== bytes.length) throw new Error('TRANSFER_BYTE_MISMATCH');
    if (!alive.current) return;
    const result = await api.importResearchPackage({ handle: staged.handle });
    if (!result.imported || result.executed || !result.activeProjectUnchanged || result.replayPerformed || result.scientificQualification !== 'not-assessed' ||
        result.transferSHA256 !== transferSHA256 || result.transferBytes !== bytes.length) throw new Error('INVALID_IMPORT_RESULT');
    if (!alive.current) return;
    setImportResult(result);
    setExportManifest(checked.manifest);
    setMessage('Research package imported inertly as a separate project. The current project is unchanged; imported source was not executed.');
  });

  const downloadImportedArchive = () => operate(async () => {
    if (!api || !activeProjectId) return;
    setImportResult(undefined); setExportManifest(undefined);
    let text: string;
    try {
      text = await readVerifiedImportArchive(api.readImportArchive, activeProjectId,
        () => alive.current ? activeProjectIdRef.current : undefined, sha256);
    } catch (error) {
      if (safeErrorCode(error) === 'UNAVAILABLE') {
        if (alive.current) setMessage('No retained imported package archive is available for this active project.');
        return;
      }
      throw error;
    }
    if (!alive.current || activeProjectIdRef.current !== activeProjectId) return;
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'research-package-original.json'; anchor.click();
    requestAnimationFrame(() => URL.revokeObjectURL(url));
    if (alive.current) setMessage('Original imported package downloaded as inert user data; its contents were not executed.');
  });

  return <section className="project-strip" aria-label="Research package" data-testid="research-package-controls">
    <div className="project-status"><strong>Research package</strong><span className="badge">Incomplete · inert only</span></div>
    <p>Export creates a bounded JSON package with explicit missing dependencies. Import validates and restores it under a new project ID without running source or changing this project.</p>
    <p>The original import archive belongs to that separate project. Open it to download the original file later.</p>
    <div className="project-actions">
      <button onClick={() => void exportPackage()} disabled={!api || pending || snapshot.busy}>Export research package</button>
      <label htmlFor="research-package-file">Research package JSON file</label>
      <input id="research-package-file" type="file" accept="application/json,.json" disabled={!api || pending}
        onChange={event => { setSelectedFile(event.currentTarget.files?.[0]); setImportResult(undefined); setMessage(''); }}/>
      <button onClick={() => void importPackage()} disabled={!api || !selectedFile || pending || snapshot.busy}>Import research package inertly</button>
      <button onClick={() => void downloadImportedArchive()} disabled={!api || pending || snapshot.busy}>Download original imported package</button>
    </div>
    {exportManifest && <PackageCompleteness manifest={exportManifest}/>}
    {importResult && <div className="project-warning" data-testid="research-package-import-summary">
      <strong>Separate project created: {importResult.projectId}</strong>
      <p>Imported: {String(importResult.imported)} · Executed: {String(importResult.executed)} · Current project unchanged: {String(importResult.activeProjectUnchanged)} · Replay performed: {String(importResult.replayPerformed)} · Scientific qualification: {importResult.scientificQualification}</p>
      <p>Missing dependency count: {importResult.missingDependencyCount}. Replay blockers: {importResult.replayBlockers.length ? importResult.replayBlockers.join(', ') : 'none reported'}.</p>
      <p>Durability: {importResult.durability}; unsaved: {String(importResult.unsaved)}{importResult.warning ? ' — a native storage warning was reported.' : ''}</p>
      {importResult.warning && <p>{importResult.warning}</p>}
      {importResult.durability === 'indexeddb' && !importResult.unsaved
        ? <a className="button-link" href={profileURL('r1', importResult.projectId)} target="_blank" rel="noopener noreferrer">Open imported project in new tab</a>
        : <p>This imported copy is only in memory in this tab; it cannot be reopened in another tab.</p>}
    </div>}
    <p role="status" data-testid="research-package-message">{message}</p>
  </section>;
}
