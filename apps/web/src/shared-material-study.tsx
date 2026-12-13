import { useEffect, useMemo, useState } from 'react';
import type { JsonRecord } from '../../../packages/contracts/generated/dtos.js';
import type { SharedMaterialStudySelection } from '../../../packages/data/src/shared-material-study.ts';
import type { WorkbenchSession, WorkbenchSnapshot } from '../../headless/src/workbench-session.ts';

type Choice = JsonRecord & { phaseId: string; structureId: string; formulaLabel: string; phaseLabel: string };
const pretty = (value: unknown) => JSON.stringify(value, null, 2);
const row = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

export function SharedMaterialStudy({ session, project, busy }: {
  session: WorkbenchSession; project: NonNullable<WorkbenchSnapshot['project']>; busy: boolean;
}) {
  const [choices, setChoices] = useState<readonly Choice[]>([]);
  const [selected, setSelected] = useState('');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const values = useMemo(() => choices.map(value => ({ value: JSON.stringify([value.phaseId, value.structureId]), choice: value })), [choices]);
  useEffect(() => {
    let active = true;
    void session.listSharedMaterialStudyChoices().then(result => {
      if (active) { setChoices(result as readonly Choice[]); if (result.length) setSelected(JSON.stringify([result[0].phaseId, result[0].structureId])); }
    }).catch(failure => { if (active) setError(failure instanceof Error ? failure.message : String(failure)); });
    return () => { active = false; };
  }, [session, project.id]);
  const save = async () => {
    const value = values.find(option => option.value === selected)?.choice;
    if (!value) return;
    setPending(true); setError(''); setMessage('');
    try {
      const selection: SharedMaterialStudySelection = { phaseId: value.phaseId, structureId: value.structureId };
      const result = await session.saveSharedMaterialStudy(selection);
      setMessage(`${result.created ? 'Source binding saved' : 'Existing source binding confirmed'} in project revision ${result.revision} (${result.durability}). Revision SHA-256: ${result.revisionHash}`);
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setPending(false); }
  };
  return <section className="project-strip" aria-label="Shared known-material study" data-testid="shared-material-study">
    <div className="project-status"><strong>Shared known-material study</strong><span className="fineprint">Bind one exact material record from the project’s registered real pack. Saving adds an immutable project revision.</span></div>
    <div className="project-actions">
      <label htmlFor="shared-material-study-choice">Registered phase and structure</label>
      <select id="shared-material-study-choice" value={selected} onChange={event => setSelected(event.currentTarget.value)} disabled={pending || busy || !choices.length}>
        {values.map(option => {
          const originals = Array.isArray(option.choice.originalRecordIds) ? option.choice.originalRecordIds : [];
          return <option key={option.value} value={option.value}>{option.choice.formulaLabel} · {option.choice.phaseLabel} · {String(originals[0] ?? option.choice.structureId)}</option>;
        })}
      </select>
      <button onClick={() => void save()} disabled={pending || busy || !selected}>Save source binding</button>
    </div>
    {error && <p className="project-warning" role="alert">Source binding failed: {error}</p>}
    {message && <p className="project-message" role="status">{message}</p>}
    {!choices.length && !error && <p className="fineprint" role="status">No compatible phase/structure row is currently available in the registered real pack.</p>}
    {project.sharedMaterialStudyIssues.map((issue, index) => <p className="project-warning" role="alert" key={index}>A saved source binding could not be verified against the current registered source. Its stored bytes remain unchanged. <code>{String(issue.phaseId ?? '')} {String(issue.structureId ?? '')}</code></p>)}
    {project.sharedMaterialStudies.map((study, index) => {
      const material = row(study.material), pack = row(study.pack), associations = row(study.associations);
      return <details key={`${String(study.bindingSHA256)}-${index}`} data-testid="saved-shared-material-study">
        <summary>{String(material.formulaLabel ?? 'Material')} · {String(material.phaseId ?? '')} · source binding {String(study.bindingSHA256 ?? '').slice(0, 16)}</summary>
        <dl className="metadata">
          <div><dt>Registered pack</dt><dd>{String(pack.id ?? '')} / {String(pack.version ?? '')}</dd></div>
          <div><dt>Manifest SHA-256</dt><dd className="hash">{String(pack.manifestSHA256 ?? '')}</dd></div>
          <div><dt>External phase mapping</dt><dd>{String(material.externalPhaseMapping ?? 'unknown')}</dd></div>
          <div><dt>Measured specimen</dt><dd>{String(row(material.measuredSpecimen).status ?? 'unknown')}</dd></div>
          <div><dt>Physical product form</dt><dd>{String(row(material.physicalProductForm).status ?? 'unknown')}</dd></div>
        </dl>
        <p>Electronic transport, process route, cost, and device associations are all unknown until separately evidenced and admitted.</p>
        <p>Property scalars below are retained as exact source records. They are not transferred as specimen, product-form, or device values.</p>
        <details><summary>Exact source property records and conditions</summary><pre>{pretty(study.properties)}</pre></details>
        <details><summary>Saved source lineage and unknowns</summary><pre>{pretty({ material, result: study.result, associations })}</pre></details>
      </details>;
    })}
  </section>;
}
