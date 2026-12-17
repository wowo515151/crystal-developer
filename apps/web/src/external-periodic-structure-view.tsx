import React, { useMemo } from 'react';
import type { CrystalDisplay } from './crystal-display.ts';
import { CrystalScene } from './crystal-scene.tsx';
import { describeExternalDimensionTypes, prepareExternalPeriodicDisplay } from './external-crystal-display.ts';

const row = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error);

export function ExternalPeriodicStructureView({ value }: { value: unknown }) {
  const sourceState = row(value), preview = Boolean(sourceState.captureId && sourceState.record);
  const source = preview ? row(sourceState.record) : sourceState;
  const saved = source.kind === 'external-periodic-structure-reference';
  const representation = saved ? row(source.representation) : source;
  const metadata = saved ? row(representation.metadata) : row(source.metadata);
  const providerId = saved ? source.providerId : source.source;
  const recordId = saved ? source.providerRecordId : source.id;
  const sourceUrl = source.sourceUrl;
  const sourceFormula = saved ? representation.providerFormula : metadata.chemicalFormula;
  const sourceLicense = saved ? row(source.rights).declaredLicense : metadata.sourceLicense ?? source.license;
  const rightsState = saved ? row(source.rights).status : sourceState.rightsMessage ?? 'transient only; source rights not independently verified';
  const capturedAt = saved ? source.capturedAt : sourceState.capturedAt;
  const retrievedAt = saved ? source.retrievedAt : metadata.retrievedAt;
  const displayKey = saved ? String(source.recordSHA256 ?? source.id) : String(sourceState.captureId ?? `${String(recordId)}:${String(source.data).length}`);
  const prepared = useMemo(() => {
    try { return { display: prepareExternalPeriodicDisplay(source), error: '' }; }
    catch (failure) { return { display: undefined, error: messageOf(failure) }; }
  }, [value]);
  if (prepared.error) return <div className="project-warning" role="alert">NOMAD reference is not displayed: {prepared.error}</div>;
  const display = prepared.display as CrystalDisplay | undefined;
  if (!display) return <p className="fineprint" role="status">Preparing normalized source geometry…</p>;
  const dimensionsText = describeExternalDimensionTypes(metadata);
  return <div data-testid="external-periodic-structure-view">
    <div className="view-heading"><span className="eyebrow">External NOMAD structure reference · {display.points.length} displayed sites</span>
      <h3>Normalized provider geometry</h3>
      <p>This display uses provider-supplied coordinates and cell vectors. The vector frame does not establish periodic boundary conditions, a registered phase, a physical specimen, or model applicability.</p></div>
    <dl className="metadata">
      <dt>Provider record</dt><dd>{String(providerId ?? 'unknown')} · {String(recordId ?? 'unknown')}</dd>
      <dt>Provider-reported formula</dt><dd>{typeof sourceFormula === 'string' ? sourceFormula : 'not supplied'}</dd>
      <dt>Provider-reported site count</dt><dd>{String(representation.siteCount ?? metadata.siteCount ?? 'unknown')} · rendered markers: {display.points.length}</dd>
      <dt>Coordinate / cell units</dt><dd>{String(representation.coordinateUnits ?? metadata.coordinateUnits ?? 'unknown')}</dd>
      <dt>Source dimension_types</dt><dd>{dimensionsText}</dd>
      <dt>Source representation</dt><dd>{String(representation.sourceFormat ?? metadata.sourceFormat ?? 'unknown')} normalized as XYZ; original provider bytes were not retained.</dd>
      <dt>Retrieval mode</dt><dd>{String(representation.retrievalMode ?? metadata.retrievalMode ?? 'unknown')}</dd>
      <dt>Adapter retrieval time</dt><dd>{String(retrievedAt ?? 'unknown')} · provider-origin time/revision unknown</dd>
      <dt>Project capture time</dt><dd>{String(capturedAt ?? 'unknown')}</dd>
      <dt>Rights field</dt><dd>{String(sourceLicense ?? 'not supplied')} · {String(rightsState)}</dd>
      <dt>Source page</dt><dd>{typeof sourceUrl === 'string' && /^https:\/\/nomad-lab\.eu\//u.test(sourceUrl) ? <a href={sourceUrl} target="_blank" rel="noreferrer">Open NOMAD source page</a> : 'unavailable'}</dd>
    </dl>
    {saved && <details>
      <summary>Retained reference diagnostics</summary>
      <dl className="metadata">
        <dt>Owning project</dt><dd><code>{String(source.projectId ?? 'unknown')}</code></dd>
        <dt>Project revision at capture</dt><dd>{String(source.capturedProjectRevision ?? 'unknown')}</dd>
        <dt>Saved reference ID</dt><dd><code>{String(source.id ?? 'unknown')}</code></dd>
        <dt>Saved reference SHA-256</dt><dd><code>{String(source.recordSHA256 ?? 'unknown')}</code></dd>
        <dt>Normalized XYZ SHA-256</dt><dd><code>{String(representation.dataSHA256 ?? 'unknown')}</code></dd>
        <dt>Original provider body</dt><dd>Not retained; no original-body digest is available.</dd>
        <dt>Registered phase or physical specimen</dt><dd>No join is established by this reference.</dd>
      </dl>
      <p className="fineprint">The reference digest covers the canonical saved record without its digest field. The XYZ digest covers the normalized text, not the original provider response.</p>
    </details>}
    <p className="fineprint">Cartesian positions in this normalized XYZ were rounded by the existing adapter to six decimal places. No bonds, formula matching, phase identity, property transfer, or physical-form join is inferred.</p>
    <CrystalScene key={displayKey} display={display} unitCell identityLabel="NOMAD provider structure reference" cellLabel="source cell-vector frame; raw source dimensions shown above"/>
  </div>;
}
