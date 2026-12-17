import React, { useLayoutEffect, useRef, useState } from 'react';
import type { ArtifactSummary, ImportResearchPackageResult } from '../../../packages/contracts/generated/dtos.js';
import type { InPageAutomation } from '../../headless/src/automation.ts';
import type { WorkbenchSnapshot } from '../../headless/src/workbench-session.ts';
import { researchPackageContentGaps, validateResearchPackageJSON, type ResearchPackage } from '../../../packages/projects/src/research-package.ts';
import { inspectImportedResearchPackageDependencies } from '../../../packages/projects/src/research-package-dependencies.ts';
import { readVerifiedImportArchive } from './import-archive-file.ts';
import { inspectOriginalPackageZip } from './original-package-zip-status.ts';
import { decodeResearchPackageZip, encodeResearchPackageZip, readOriginalResearchPackageZip, saveOriginalResearchPackageZip } from './research-package-zip.ts';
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
  const gaps = researchPackageContentGaps(manifest);
  return <div className="project-warning" data-testid="research-package-export-summary">
    <strong>Package status: {manifest.completeness.state}; replay: {manifest.replayCompatibility.state}.</strong>
    <p>Dependency inventory: {manifest.completeness.dependencyInventory}. {missing.length} dependencies or rights records are unavailable or unresolved.</p>
    {missing.length > 0 && <ul aria-label="Missing research package dependencies">{missing.map(item =>
      <li key={`${item.kind}:${item.id}:${item.version}`}>{item.kind}: {item.id}@{item.version} — {item.availability}{item.kind === 'license' && item.rightsStatus !== 'evidence-recorded' ? ' — rights evidence unresolved' : ''}</li>)}</ul>}
    {gaps.length > 0 && <ul aria-label="Research package entries not embedded">{gaps.map(item =>
      <li key={item.id}>{item.path} ({item.id}) — {item.kind} · {item.required ? 'required' : 'optional'} · {item.availability}{item.reason ? ' · ' + item.reason : ''}</li>)}</ul>}
    {manifest.replayCompatibility.blockers.length > 0 && <p>Replay blockers: {manifest.replayCompatibility.blockers.join(', ')}.</p>}
    {manifest.completeness.reasons.length > 0 && <p>Completeness reasons: {manifest.completeness.reasons.join(', ')}.</p>}
    <p>This package is staged inert data. Importing it creates a separate project, keeps this project unchanged, and never executes the included source.</p>
  </div>;
}

export default function ResearchPackageControls({ api, snapshot }: { api?: InPageAutomation; snapshot: WorkbenchSnapshot }) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [selectedFile, setSelectedFile] = useState<File>();
  const [zipStatus, setZipStatus] = useState<{ projectId: string; state: 'available' | 'absent' | 'unverified' }>();
  const [originalZipWarning, setOriginalZipWarning] = useState(false);
  const [exportManifest, setExportManifest] = useState<ResearchPackage>();
  const [importResult, setImportResult] = useState<ImportResearchPackageResult>();
  const [importDetails, setImportDetails] = useState<{ projectId: string; transferSHA256: string;
    dependencies: ResearchPackage['dependencies'] }>();
  const pendingRef = useRef(false);
  const alive = useRef(true);
  const activeProjectId = snapshot.project?.id;
  const activeProjectIdRef = useRef(activeProjectId);
  activeProjectIdRef.current = activeProjectId;
  const displayGeneration = useRef(0);
  useLayoutEffect(() => {
    alive.current = true;
    displayGeneration.current++;
    setImportResult(undefined); setImportDetails(undefined); setExportManifest(undefined);
    setMessage(''); setOriginalZipWarning(false); setZipStatus(undefined);
    return () => { alive.current = false; displayGeneration.current++; };
  }, [api, activeProjectId]);
  if (!snapshot.project) return null;

  const operate = async (work: (isCurrent: () => boolean) => Promise<void>) => {
    if (!api || pendingRef.current) return;
    pendingRef.current = true;
    const generation = displayGeneration.current;
    const isCurrent = () => alive.current && displayGeneration.current === generation && activeProjectIdRef.current === activeProjectId;
    if (isCurrent()) { setPending(true); setMessage(''); }
    try { await work(isCurrent); }
    catch (error) {
      const code = safeErrorCode(error);
      if (isCurrent()) setMessage(code ? `Package operation failed (${code}). Review storage status before retrying.` : 'Package operation failed. Review storage status before retrying.');
    } finally {
      pendingRef.current = false;
      if (alive.current) setPending(false);
    }
  };

  const exportPackage = (format: 'json' | 'zip') => operate(async isCurrent => {
    if (!api) return;
    setExportManifest(undefined); setImportResult(undefined); setImportDetails(undefined);
    const summary: ArtifactSummary = await api.exportResearchPackage();
    if (!isCurrent()) return;
    if (summary.kind !== 'project' || summary.name !== 'research-package.json' || summary.status !== 'complete' || summary.bytes > maxBytes) {
      throw new Error('INVALID_EXPORT_SUMMARY');
    }
    let text = '', offset = 0, total: number | undefined;
    for (;;) {
      if (!isCurrent()) return;
      const page = await api.readArtifact({ runId: summary.runId, artifactId: summary.id, offset, limit: 1000 });
      if (!isCurrent()) return;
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
    if (!isCurrent()) return;
    const checked = await validateResearchPackageJSON(text, sha256);
    if (checked.manifest.format !== 'crystal-research-package' || checked.manifest.packageVersion !== 1) throw new Error('INVALID_PACKAGE_FORMAT');
    if (!isCurrent()) return;
    setExportManifest(checked.manifest);
    const output = format === 'zip' ? await encodeResearchPackageZip(checked.manifest, sha256) : bytes;
    if (!isCurrent()) return;
    const url = URL.createObjectURL(new Blob([output.slice().buffer as ArrayBuffer], { type: format === 'zip' ? 'application/zip' : 'application/json;charset=utf-8' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = format === 'zip' ? 'research-package.crystal.zip' : 'research-package.json'; anchor.click();
    requestAnimationFrame(() => URL.revokeObjectURL(url));
    if (isCurrent()) setMessage(format === 'json'
      ? 'Research package downloaded. It is incomplete; review the missing dependencies and limitations below.'
      : 'Research package ZIP downloaded. It is incomplete; review the missing dependencies and limitations below.');
  });

  const importPackage = () => operate(async isCurrent => {
    if (!api || !selectedFile) throw new Error('FILE_REQUIRED');
    setImportResult(undefined); setImportDetails(undefined); setExportManifest(undefined);
    const maxZipBytes = 4 * 1024 * 1024;
    if (selectedFile.size < 1 || selectedFile.size > maxZipBytes) throw new Error('RESOURCE_LIMIT');
    const raw = new Uint8Array(await selectedFile.arrayBuffer());
    if (!alive.current) return;
    const looksLikeZip = raw.length >= 4 && raw[0] === 0x50 && raw[1] === 0x4b && raw[2] === 0x03 && raw[3] === 0x04;
    let text: string;
    let checked: Awaited<ReturnType<typeof validateResearchPackageJSON>>;
    if (looksLikeZip) {
      const decoded = await decodeResearchPackageZip(raw, sha256);
      text = decoded.text; checked = await validateResearchPackageJSON(text, sha256);
    } else {
      if (raw.length > maxBytes) throw new Error('RESOURCE_LIMIT');
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
      const bytes = new TextEncoder().encode(text);
      if (bytes.length !== raw.length || bytes.some((byte, index) => byte !== raw[index])) throw new Error('INVALID_UTF8');
      checked = await validateResearchPackageJSON(text, sha256);
    }
    if (!alive.current) return;
    if (checked.manifest.format !== 'crystal-research-package' || checked.manifest.packageVersion !== 1) throw new Error('INVALID_PACKAGE_FORMAT');
    const bytes = new TextEncoder().encode(text);
    if (bytes.length > maxBytes) throw new Error('RESOURCE_LIMIT');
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
    if (isCurrent()) {
      setImportResult(result);
      // The successful native restore validated this exact transfer. Failure to
      // inspect details must not turn an already committed import into a failure.
      try {
        const dependencies = inspectImportedResearchPackageDependencies(checked.manifest);
        if (dependencies.length === result.missingDependencyCount)
          setImportDetails({ projectId: result.projectId, transferSHA256, dependencies });
      } catch { /* the committed result remains authoritative */ }
    }
    let originalZipRetained = false;
    if (looksLikeZip && result.durability === 'indexeddb' && !result.unsaved) {
      try {
        await saveOriginalResearchPackageZip(result.projectId, checked.manifest.packageId, transferSHA256, raw);
        originalZipRetained = true;
        if (isCurrent()) setOriginalZipWarning(false);
      } catch {
        if (isCurrent()) setOriginalZipWarning(true);
      }
    } else if (looksLikeZip) {
      originalZipRetained = false;
      if (isCurrent()) setOriginalZipWarning(true);
    } else if (isCurrent()) setOriginalZipWarning(false);
    if (!isCurrent()) return;
    setExportManifest(checked.manifest);
    setMessage(`${looksLikeZip ? 'Research package ZIP' : 'Research package'} imported inertly as a separate project. The current project is unchanged; imported source was not executed.${looksLikeZip && !originalZipRetained ? ' Exact original ZIP preservation is unavailable; keep the source file.' : ''}`);
  });

  const downloadImportedArchive = (format: 'json' | 'zip') => operate(async isCurrent => {
    if (!api || !activeProjectId || !api.readImportArchive) throw new Error('UNAVAILABLE');
    setImportResult(undefined); setImportDetails(undefined); setExportManifest(undefined);
    try {
      const text = await readVerifiedImportArchive(api.readImportArchive, activeProjectId,
        () => isCurrent() ? activeProjectIdRef.current : undefined, sha256);
      if (!isCurrent()) return;
      let output: Blob;
      if (format === 'zip') {
        const native = await validateResearchPackageJSON(text, sha256);
        if (!isCurrent()) return;
        const digest = await sha256(text);
        if (!isCurrent()) return;
        const zip = await inspectOriginalPackageZip(() => readOriginalResearchPackageZip(activeProjectId, native.manifest.packageId, digest));
        if (!isCurrent()) return;
        setZipStatus({ projectId: activeProjectId, state: zip.state });
        if (zip.state !== 'available') {
          setMessage(zip.state === 'unverified'
            ? 'The original ZIP could not be verified. Retry the ZIP download or keep the source file. Retained JSON is available separately.'
            : 'No verified original ZIP is retained. Retained package JSON is available separately.');
          return;
        }
        output = new Blob([zip.bytes.slice().buffer as ArrayBuffer], { type: 'application/zip' });
      } else {
        output = new Blob([text], { type: 'application/json;charset=utf-8' });
      }
      if (!isCurrent()) return;
      const url = URL.createObjectURL(output);
      const anchor = document.createElement('a'); anchor.href = url;
      anchor.download = format === 'zip' ? 'research-package-original.crystal.zip' : 'research-package-retained.json';
      anchor.click(); requestAnimationFrame(() => URL.revokeObjectURL(url));
      if (isCurrent()) setMessage(format === 'zip'
        ? 'Original imported ZIP downloaded byte-for-byte as inert user data.'
        : 'Verified retained package JSON downloaded as inert user data.');
    } catch (error) {
      if (isCurrent()) {
        const code = safeErrorCode(error);
        if (format === 'zip') setZipStatus(code === 'UNAVAILABLE' ? undefined : { projectId: activeProjectId, state: 'unverified' });
        setMessage(code === 'UNAVAILABLE' ? 'No retained package is available for this project.'
          : code ? 'Package download could not be verified (' + code + '). Retry the selected format.'
          : 'Package download could not be verified. Retry the selected format.');
      }
    }
  });

  return <section className="project-strip" aria-label="Research package" data-testid="research-package-controls">
    <div className="project-status"><strong>Research package</strong><span className="badge">Incomplete · inert only</span></div>
    <p>Export creates a bounded JSON or ZIP package with explicit missing dependencies. Validated imports create a separate project without running source or changing this project.</p>
    <p>The exact original ZIP bytes are retained separately in this browser after a durable import; JSON imports use the native archive. Open the imported project to download its original file later.</p>
    <div className="project-actions">
      <button onClick={() => void exportPackage('json')} disabled={!api || pending || snapshot.busy}>Export research package JSON</button>
      <button onClick={() => void exportPackage('zip')} disabled={!api || pending || snapshot.busy}>Export research package ZIP</button>
      <label htmlFor="research-package-file">Research package JSON or ZIP file</label>
      <input id="research-package-file" type="file" accept="application/json,.json,application/zip,.zip,.crystal.zip" disabled={!api || pending}
        onChange={event => { setSelectedFile(event.currentTarget.files?.[0]); setImportResult(undefined); setImportDetails(undefined); setMessage(''); }}/>
      <button onClick={() => void importPackage()} disabled={!api || !selectedFile || pending || snapshot.busy}>Import research package inertly</button>
      <button onClick={() => void downloadImportedArchive('json')} disabled={!api || pending || snapshot.busy}>Download retained package JSON</button>
      <button onClick={() => void downloadImportedArchive('zip')} disabled={!api || pending || snapshot.busy}>
        {zipStatus && zipStatus.projectId === activeProjectId && zipStatus.state === 'unverified'
          ? 'Retry original ZIP download' : 'Download original ZIP (if retained)'}
      </button>
    </div>
    {zipStatus && zipStatus.projectId === activeProjectId && zipStatus.state === 'unverified' &&
      <p className="project-warning" role="status">The original ZIP could not be verified. Retry its download or retain the JSON separately.</p>}
    {exportManifest && <PackageCompleteness manifest={exportManifest}/>}
    {importResult && <div className="project-warning" data-testid="research-package-import-summary">
      <strong>Separate project created: {importResult.projectId}</strong>
      <p>Imported: {String(importResult.imported)} · Executed: {String(importResult.executed)} · Current project unchanged: {String(importResult.activeProjectUnchanged)} · Replay performed: {String(importResult.replayPerformed)} · Scientific qualification: {importResult.scientificQualification}</p>
      <p>Missing dependency count: {importResult.missingDependencyCount}. Replay readiness: {importResult.replayBlockers.length ? 'blocked' : 'no blockers reported'}. Replay blockers: {importResult.replayBlockers.length ? importResult.replayBlockers.join(', ') : 'none reported'}.</p>
      {importDetails?.projectId === importResult.projectId && importDetails.transferSHA256 === importResult.transferSHA256
        ? importDetails.dependencies.length > 0 && <ul aria-label="Imported package missing dependencies">{importDetails.dependencies.map(item =>
          <li key={JSON.stringify([item.kind, item.id, item.version])}>{item.kind}: {item.id}@{item.version} · {item.availability}
            {item.unavailableReason ? ' · ' + item.unavailableReason : ''}
            {item.sha256 === null ? ' · payload hash and size unknown' : ' · payload SHA-256 ' + item.sha256 + ' · ' + item.bytes + ' bytes'}</li>)}</ul>
        : <p>Exact dependency details could not be verified against the import result.</p>}
      <p>Durability: {importResult.durability}; unsaved: {String(importResult.unsaved)}{importResult.warning ? ' — a native storage warning was reported.' : ''}</p>
      {importResult.warning && <p>{importResult.warning}</p>}
      {originalZipWarning && <p>The project imported successfully, but the exact original ZIP could not be retained in browser storage. Keep the selected source file.</p>}
      {importResult.durability === 'indexeddb' && !importResult.unsaved
        ? <a className="button-link" href={profileURL('r1', importResult.projectId)} target="_blank" rel="noopener noreferrer">Open imported project in new tab</a>
        : <p>This imported copy is only in memory in this tab; it cannot be reopened in another tab.</p>}
    </div>}
    <p role="status" data-testid="research-package-message">{message}</p>
  </section>;
}
