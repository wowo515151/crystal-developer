import { useLayoutEffect, useMemo, useState } from 'react';
import type { WorkbenchSession, WorkbenchSnapshot } from '../../headless/src/workbench-session.ts';
import { TeBi2Te3CardActionGuard } from '../../../packages/thermoelectric/src/source-reference.ts';
import type { SnSeReference, SnSeReferenceReadback } from '../../../packages/thermoelectric/src/snse-project-reference.ts';

/** Explicit project selection only. Inspecting never runs a calculation. */
export function SnSeProjectReferenceControls({ session, project, busy, reference }: {
  session: WorkbenchSession; project: NonNullable<WorkbenchSnapshot['project']>; busy: boolean; reference: SnSeReference;
}) {
  const guard = useMemo(() => new TeBi2Te3CardActionGuard(), [session, reference]);
  const [readback, setReadback] = useState<SnSeReferenceReadback>();
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  useLayoutEffect(() => {
    if (guard.update(project.id, project.revision)) { setReadback(undefined); setMessage(''); setPending(false); }
  }, [guard, project.id, project.revision]);
  useLayoutEffect(() => {
    setReadback(undefined); setMessage(''); setPending(false);
    return () => guard.invalidate();
  }, [guard]);

  const act = async (action: 'inspect' | 'save') => {
    const request = guard.begin(action);
    if (request === undefined) return;
    setPending(true); setMessage('');
    try {
      if (action === 'inspect') {
        const saved = await session.inspectSnSeReference(reference, project.id, project.revision);
        if (guard.current(request)) setReadback(saved);
      } else {
        const saved = await session.saveSnSeReference(reference, project.id, project.revision);
        if (guard.acceptSave(request, saved.revision)) {
          setReadback(saved.readback);
          setMessage(saved.created ? saved.accepted === 'durable' ? 'Source reference saved to this project.'
            : 'Source reference is in the unsaved memory copy. Export the project before closing.'
            : 'This source reference is already present; no duplicate was added.');
        }
      }
    } catch (error) {
      if (guard.atOriginalRevision(request)) setMessage(error instanceof Error ? error.message : 'Source selection could not be inspected or saved.');
      else if (guard.current(request)) { setReadback(undefined); setMessage('Project changed during selection. Inspect the project before retrying.'); }
    } finally { if (guard.current(request)) setPending(false); guard.finish(request); }
  };
  return <section aria-label="Project source reference selection">
    <p>Save the attributed source selection to this project. This does not join a physical specimen or calculate a result.</p>
    <button type="button" disabled={busy || pending} onClick={() => void act('inspect')}>Inspect project reference</button>
    <button type="button" disabled={busy || pending} onClick={() => void act('save')}>Save source selection</button>
    {pending && <p role="status">Checking the project reference…</p>}
    {message && <p role="status">{message}</p>}
    {readback && <div role="status">
      {readback.status === 'current' ? <>
        <p>Source selection from {readback.capturedAtUTC} matches the current source and curve bytes. No calculation was run.</p>
        <details><summary>Saved reference provenance</summary>
          {reference === 'nguyen'
            ? <p>Nguyen et al., Nanoscale Research Letters 13, 200 (2018), <a href="https://doi.org/10.1186/s11671-018-2500-y">DOI</a>. CC BY 4.0 source-class selection. Thermal conductivity is author-derived; specimen identity and thermal boundary remain unknown.</p>
            : <p>Zhou et al., Nature Materials 20, 1378–1384 (2021), <a href="https://doi.org/10.1038/s41563-021-01064-6">DOI</a>. CC BY 4.0 electrical source-class selection. The separate thermal observation is not joined to these curves.</p>}
          <p>The portable project retains the exact source snapshot and curve inputs. No scientific admission or device result is implied.</p>
          <p>Snapshot SHA-256: <code>{readback.sourceSnapshotSHA256}</code></p>
        </details>
      </> : <p>Selection status: {readback.status}. {readback.reason ?? 'No current selection is available.'}</p>}
    </div>}
  </section>;
}
