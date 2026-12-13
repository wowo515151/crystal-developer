import { useState } from 'react';
import type { WorkbenchSession, WorkbenchSnapshot } from '../../headless/src/workbench-session.ts';

const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

export function TransportSourceObservation({ session, project, busy }: {
  session: WorkbenchSession; project: NonNullable<WorkbenchSnapshot['project']>; busy: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const observation = project.transportSourceObservations[0];
  const payload = object(observation?.excerpt);
  const row = object(payload.record), quantity = object(payload.quantity), value = object(payload.value);
  const conditions = object(payload.conditions), source = object(payload.observation), reuse = object(payload.reuseBasis);
  const nearby = object(payload.nearbyMethodContext), reader = object(payload.webReaderMetadata);
  const save = async () => {
    setPending(true); setMessage(''); setError('');
    try {
      const result = await session.saveTransportSourceObservation();
      setMessage(`${result.created ? 'Source observation reference saved' : 'Existing source observation reference confirmed'} in project revision ${result.revision} (${result.durability}).`);
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setPending(false); }
  };
  return <section className="project-strip" aria-label="Documentary transport source observation" data-testid="transport-source-observation">
    <div className="project-status"><strong>Documentary transport source observation</strong><span className="fineprint">One fixed attributed excerpt; it is not added to the scientific property catalogue.</span></div>
    {!observation && <><p>This project has no saved reference to the approved NIST/JARVIS-DFT Bi₂Te₃, JVASP-25 source excerpt.</p>
      <button type="button" onClick={() => void save()} disabled={pending || busy || project.transportSourceObservationIssues.length > 0}>Save fixed source observation to this project</button></>}
    {error && <p role="alert" className="project-warning">Saving the documentary source observation failed: {error}</p>}
    {message && <p role="status" className="project-message">{message}</p>}
    {project.transportSourceObservationIssues.map((issue, index) => <p key={index} role="alert" className="project-warning">Saved source reference is inert because its project binding or artifact integrity failed. Its original bytes remain unchanged. <code>{String(issue.reason ?? 'Validation issue')}</code></p>)}
    {observation && <>
      <p><strong>Upstream computed source fact</strong> — this is not a measurement and not a CrystalDeveloper prediction.</p>
      <dl className="metadata">
        <div><dt>Material/source record</dt><dd>{String(row.chemicalFormula ?? 'Bi₂Te₃')} · {String(row.jarvisId ?? 'JVASP-25')} · {String(row.crystalSystem ?? 'trigonal')} · {String(row.spaceGroup ?? 'R-3m (166)')}</dd></div>
        <div><dt>Source table cell</dt><dd>{String(quantity.sourceRow ?? 'n-Seebeck')} · column {String(value.sourceColumn ?? quantity.sourceColumn ?? 'zz')} · {String(value.sourceDecimal ?? '')} {String(quantity.unit ?? 'µV/K')}</dd></div>
        <div><dt>Source column basis</dt><dd>Unmapped. The `zz` label is retained as source text; no Miller direction, specimen axis, tensor frame or isotropic value is inferred.</dd></div>
        <div><dt>Reported conditions</dt><dd>{String(conditions.temperatureK ?? '')} K · {String(conditions.carrierType ?? '')} · n={String(conditions.dopingCmMinus3 ?? '')} cm⁻³</dd></div>
        <div><dt>Source method context</dt><dd>{String(payload.sourceMethodContext ?? 'BoltzTrap reported by the page; method release/version unknown.')}</dd></div>
        <div><dt>Nearby CRTA context</dt><dd>{String(nearby.appliesTo ?? 'Nearby source ZT paragraph only; not verified as the row-level Seebeck assumption.')}: {String(nearby.text ?? '')}</dd></div>
        <div><dt>Observed by</dt><dd>{String(source.observer ?? 'web text reader')} · {String(source.observedAtUTC ?? '')}. This observation time does not establish upstream freshness.</dd></div>
        <div><dt>Upstream freshness/version</dt><dd>{String(reader.crawledAgeAsReported ?? 'Unverified')}; {String(reader.originHTTPFreshness ?? 'origin HTTP freshness unverified')}; page/data version {String(reader.sourcePageVersion ?? 'unknown')}.</dd></div>
        <div><dt>Unknown limits</dt><dd>Uncertainty, physical specimen, product form, phase/material-pack subject join, and independent numerical reference are unknown.</dd></div>
      </dl>
      <p><strong>Attribution:</strong> {String(payload.attribution ?? 'National Institute of Standards and Technology (NIST), JARVIS-DFT JVASP-25_Bi2Te3')}.</p>
      <p>NIST public-information copy/distribution statement is retained for this limited factual text display and credit is provided; it does not confer a software, model, image, weights or blanket dataset license.</p>
      <p>Source: <code>{String(source.sourceURL ?? '')}</code><br/>Policy: <code>{String(reuse.policyURL ?? '')}</code><br/>Locator: <code>{String(source.sourceLocator ?? '')}</code></p>
      <p>This saved documentary reference is not joined to an MgO study, material subject, device, property query, solver, PF/ZT calculation, interpolation, or extrapolation.</p>
      <details><summary>Exact approved source excerpt text and artifact binding</summary>
        <blockquote>{String(source.capturedTextExcerpt ?? '')}</blockquote>
        <p>Bundled excerpt SHA-256: <code>{String(object(object(observation.record).artifact).sha256 ?? '')}</code></p>
      </details>
    </>}
  </section>;
}
