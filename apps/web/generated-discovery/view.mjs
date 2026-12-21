import { bindProjectFeedback } from '../project-feedback.mjs';

/** Read-only view of retained native evidence. Text never issues a live handle. */
export function mountGeneratedDiscoveryInspector(container, services) {
  const document = container.ownerDocument, root = document.createElement('div');
  root.dataset.independentChainView = '';
  root.innerHTML = `<p>Inspect saved generated-discovery evidence or a pasted research package. Results remain untrusted and hypothetical. Inspection cannot resume a campaign.</p>
    <button type="button" data-saved>Inspect current project evidence</button>
    <button type="button" data-export>Export current project research package</button>
    <label>Exported whole-project package (copy explicitly) <textarea data-package rows="4" readonly></textarea></label>
    <label>Portable research package JSON <textarea data-text rows="4" maxlength="8388608"></textarea></label>
    <span data-error></span><button type="button" data-portable>Inspect pasted package</button>
    <p data-status role="status" aria-live="polite">No evidence inspected.</p>
    <details><summary>Evidence identities and coverage</summary><pre data-result></pre></details>`;
  container.append(root);
  const get = name => root.querySelector('[data-' + name + ']');
  const listeners = new AbortController();
  let generation = 0, disposed = false;
  const on = (name, event, handler) => get(name).addEventListener(event, handler, { signal: listeners.signal });
  function invalidate() {
    ++generation;
    if (disposed) return;
    feedback.clear(); get('result').textContent = ''; get('package').value = '';
    get('status').textContent = 'Inspect explicitly after changing the project or text.';
  }
  const feedback = bindProjectFeedback(get('text'), get('error'), listeners.signal, invalidate);
  const owns = token => !disposed && token === generation;
  // Project only recorded outcomes. Integrity-checked imports remain untrusted;
  // malformed nested data is reported as unavailable rather than inferred.
  function outcomes(row) {
    const decisions = row?.decisions;
    if (!Array.isArray(decisions) || decisions.length > 4096) return { status: 'unavailable' };
    const counts = Object.create(null), candidates = [];
    const allowed = new Set(['missing-evidence','duplicate','unchanged-source','out-of-domain',
      'cancelled','budget','pending','assessed','assessment-failed']);
    for (const decision of decisions) {
      if (!decision || !allowed.has(decision.outcome) ||
          !(decision.candidateId === null || typeof decision.candidateId === 'string' && decision.candidateId.length <= 160) ||
          typeof decision.reason !== 'string' || decision.reason.length > 160) return { status: 'unavailable' };
      counts[decision.outcome] = (counts[decision.outcome] ?? 0) + 1;
      if (decision.candidateId !== null) candidates.push({ candidateId: decision.candidateId,
        outcome: decision.outcome, reason: decision.reason });
    }
    const unvisited = row?.proposal?.batch?.accounting?.unvisitedTuples;
    return { counts, candidates, unvisitedTuples: Number.isSafeInteger(unvisited) && unvisited >= 0 ? unvisited : null };
  }
  function summary(inspection) {
    return inspection.entries.map(entry => {
      if (entry.status !== 'integrity-checked-untrusted') return { status: entry.status };
      const r = entry.record, e = r.evidence;
      return { status: entry.status, projectId: r.projectId, baseRevision: r.baseRevision,
        sha256: r.sha256, parent: r.parent, executionKind: r.executionKind, compiler: r.compiler,
        source: { sha256: r.dependencies.source.sha256, runtime: r.dependencies.source.runtime,
          externalBodies: r.dependencies.externalBodies },
        method: e.method, scope: e.scope, requestSHA256: e.requestSHA256, accounting: e.accounting,
        bindings: { photovoltaic: e.pvBinding, thermoelectric: e.teBinding, ceramic: e.ceramicBinding },
        rows: e.rows.map(row => ({ id: row.id, domain: row.domain, status: row.status, reason: row.reason,
          outcomes: outcomes(row) })) };
    });
  }
  on('saved', 'click', async () => {
    const token = ++generation, current = services.current();
    feedback.clear(); get('result').textContent = '';
    if (!current) { get('status').textContent = 'Open a project first.'; return; }
    const { id, revision } = current.state.project, records = current.document.authoredRecords;
    const stillCurrent = () => owns(token) && services.current() === current &&
      current.state.project.id === id && current.state.project.revision === revision;
    get('status').textContent = 'Inspecting saved evidence…';
    try {
      const result = await services.inspectSaved(records);
      if (!stillCurrent()) return;
      get('result').textContent = JSON.stringify({ projectId: id, revision, authority: 'none',
        executed: false, entries: summary(result) }, null, 2);
      get('status').textContent = 'Saved evidence inspected as untrusted data.';
    } catch {
      if (stillCurrent()) get('status').textContent = 'Saved evidence could not be inspected.';
    }
  });
  on('portable', 'click', async () => {
    const token = ++generation, text = get('text').value;
    feedback.clear(); get('result').textContent = '';
    get('status').textContent = 'Inspecting package…';
    try {
      const result = await services.inspectPortable(text);
      if (!owns(token) || get('text').value !== text) return;
      get('result').textContent = JSON.stringify({ projectId: result.originalProjectId, revision: result.revision,
        packageSHA256: result.packageSHA256, authority: result.authority, executed: result.executed,
        entries: summary(result.evidence) }, null, 2);
      get('status').textContent = 'Package inspected as untrusted data. Nothing was imported or executed.';
    } catch (error) {
      if (!owns(token) || get('text').value !== text) return;
      feedback.show(error instanceof SyntaxError ? { code: 'VALIDATION_FAILED' } : error);
      get('status').textContent = 'Package could not be inspected.';
    }
  });
  on('export', 'click', async () => {
    const token = ++generation, current = services.current();
    feedback.clear(); get('package').value = '';
    if (!current) { get('status').textContent = 'Open a project first.'; return; }
    const { id, revision } = current.state.project;
    const stillCurrent = () => owns(token) && services.current() === current &&
      current.state.project.id === id && current.state.project.revision === revision;
    get('status').textContent = 'Preparing the selected project package…';
    try {
      const text = await services.exportPackage(current, id, revision, stillCurrent);
      if (!stillCurrent()) return;
      get('package').value = text;
      get('status').textContent = 'Whole-project package ready to copy.';
    } catch {
      if (stillCurrent()) get('status').textContent = 'The selected project package could not be exported.';
    }
  });
  return { invalidate, dispose() { if (disposed) return; disposed = true; ++generation; listeners.abort(); root.remove(); } };
}
