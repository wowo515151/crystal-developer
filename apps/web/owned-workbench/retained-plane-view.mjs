import { runRetainedPlaneStudy, saveRetainedPlaneStudy, inspectRetainedPlaneRecords,
  exportRetainedPlaneProject, inspectRetainedPlanePackage } from '../../headless/src/retained-plane-project.ts';
import { projectVerifiedRetainedGeometry } from '../../../packages/chains/src/retained-geometry-projection.ts';
import { inspectVerifiedRetainedStructure } from '../../../packages/data/src/retained-structure.ts';
import { compareRetainedCellGeometry, inspectDeclaredBandRows, selectDeclaredBandShare } from '../../../packages/data/src/retained-cell-correspondence.ts';
import { canonical } from '../../../packages/imports/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { retainedElectronicMethod, queryRetainedElectronicCandidates } from '../../../packages/data/src/retained-electronic-candidates.ts';
import { assessRetainedElectronicEligibility } from '../../../packages/data/src/retained-electronic-eligibility.ts';

/** Explicit, disposable selection and execution in the owned workbench. */
export function mountRetainedPlaneView(root, host) {
  const el = part => root.querySelector('[data-part="' + part + '"]');
  const retainedPack = Object.freeze({ id: 'crystal:real:curated-v1', version: 'v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955',
    manifestSHA256: '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3' });
  let generation = 0, controller, owner = Symbol('uninitialized'), revision, prepared, displayed;
  const status = text => { el('status').textContent = text; };
  let inspection, reviewedText, studies;
  function compareSaved() {
    const panel = el('saved-comparison');
    panel.replaceChildren();
    if (!studies || !displayed?.current || displayed.current !== host.current() ||
        displayed.current.state.project.revision !== displayed.rev || displayed.token !== generation) return;
    const live = displayed.result;
    const input = live.result.inputs.projection;
    const indices = input.operatorInput.millerIndices;
    if (!studies.length) panel.textContent = 'No saved plane studies.';
    for (const entry of studies) {
      const row = document.createElement('p');
      panel.append(row);
      if (entry.status !== 'integrity-checked-untrusted') {
        row.textContent = 'Invalid record excluded.';
        continue;
      }
      const { selection, observation, baseRevision, sha256 } = entry.record;
      const id = selection.structureId.split(':').at(-2);
      const sameSelection = selection.structureId === input.structureId &&
        canonical(selection.millerIndices) === canonical(indices);
      const saved = observation.result;
      let outcome = 'Different selection. Comparison skipped.';
      if (sameSelection) {
        if (saved.inputsSHA256 !== live.result.inputsSHA256 || saved.definitionSHA256 !== live.result.definitionSHA256)
          outcome = 'Source, inputs or method differ. Comparison skipped.';
        else if (canonical(observation) === canonical(live))
          outcome = 'Exact observation match with the current calculation.';
        else
          outcome = 'Observation differs. Saved spacing ' + saved.outputs[0].artifact.value.plane.dSpacingAngstrom +
            ' Å, current spacing ' + live.result.outputs[0].artifact.value.plane.dSpacingAngstrom + ' Å.';
      }
      row.textContent = id + ' (' + selection.millerIndices.join(', ') + ') · base revision ' + baseRevision +
        ' · ' + sha256.slice(0, 12) + ' · ' + outcome;
    }
  }
  function resetInspection() {
    inspection?.abort();
    inspection = undefined;
    reviewedText = undefined;
    el('prepare-restore').disabled = true;
    el('inspection').textContent = '';
    el('inspection-status').textContent = '';
    el('inspect').disabled = !el('package').value.trim();
  }
  let eligibilityGeneration = 0, eligibilityReport;
  function clearEligibilityHints() {
    el('eligibility-sites').textContent = '';
    el('eligibility-checks').textContent = '';
  }
  const clear = () => { generation++; controller?.abort(); controller = undefined; prepared = undefined; displayed = undefined;
    el('saved-comparison').replaceChildren();
    eligibilityGeneration++; eligibilityReport = undefined;
    clearEligibilityHints();
    el('eligibility-report').textContent = '';
    el('eligibility-status').textContent = 'Selection changed. Run an explicit eligibility inspection.';
    el('inspect-eligibility').disabled = !el('structure').value;
    el('export-eligibility').disabled = true;
    if (el('comparison-export')) el('comparison-export').value = '';
    el('preview').textContent = ''; el('result').textContent = ''; el('run').disabled = true; el('save').disabled = true; };
  let choices = [];
  const fileByStructure = new Map(), structureElements = new Map();
  let coverage = [], screenedIndices, comparing = false, comparisonInterrupted = false, historyGeneration = 0;
  const comparisonHistoryKey = 'crystal-developer:retained-plane-history:v1';
  function stopComparison() {
    if (!comparing) return;
    comparing = false;
    comparisonInterrupted = true;
    for (const row of coverage) if (row.state === 'dispatched') row.state = 'cancelled';
    if (screenedIndices) for (const row of coverage) setHistoryComparison(row, screenedIndices);
    const completed = coverage.filter(row => row.state === 'completed').length;
    const cancelled = coverage.filter(row => row.state === 'cancelled').length;
    const pending = coverage.filter(row => row.applicable && row.state === 'pending').length;
    el('comparison').textContent = completed
      ? 'Comparison stopped · ' + completed + ' completed retained · ' + cancelled + ' cancelled · ' + pending + ' pending. Explicitly retain or calculate again.'
      : cancelled
        ? 'Comparison stopped · no completed rows · ' + cancelled + ' cancelled · ' + pending + ' pending. No result is available to retain.'
        : 'Comparison stopped before any row was dispatched. No result is available to retain.';
    listCoverage();
    el('compare').disabled = !coverage.some(row => row.state === 'pending' || row.state === 'cancelled');
    el('retain-comparison').disabled = !coverage.some(row => row.state === 'completed');
  }
  function resetCoverage() {
    coverage = [];
    comparing = false;
    comparisonInterrupted = false;
    screenedIndices = undefined;
    el('comparison').textContent = '';
    if (el('comparison-export')) el('comparison-export').value = '';
    el('compare').disabled = true;
    el('retain-comparison').disabled = true;
    el('restore-comparison').disabled = true;
    el('screen-panel').hidden = true;
    el('screen-summary').textContent = '';
    el('screen-rows').replaceChildren();
    el('eligible-only').checked = false;
    el('screen').disabled = !choices.length;
  }
  function exportComparisonRows() {
    const output = el('comparison-export');
    if (!output || !coverage.length || !screenedIndices || comparing) return;
    const rows = coverage.map(row => {
      const status = !row.applicable ? 'excluded' : row.state === 'completed' ? 'completed' :
        row.state === 'failed' ? 'failed' : row.state === 'cancelled' ? 'cancelled' : 'withheld';
      return { structureId: row.choice.structureId,
        source: row.source ?? null,
        sourceHash: row.source?.structureSHA256 ?? null, bindingSHA256: row.binding ?? null,
        millerIndices: [...screenedIndices], status,
        reason: status === 'excluded' ? row.reason : status === 'failed' ? 'operator-failed' :
          status === 'cancelled' ? 'comparison-cancelled-after-dispatch' :
          status === 'withheld' ? (comparisonInterrupted ? 'comparison-cancelled-before-dispatch' : 'operator-not-run') : null,
        inputs: !row.applicable ? null : row.state === 'completed' ? row.inputs : { projection: row.projection },
        output: row.state === 'completed' ? row.output : null };
    });
    output.value = JSON.stringify({ schema: 'retained-plane-comparison-rows@1',
      scope: 'read-only retained-source-cell plane geometry', pack: retainedPack,
      millerIndices: [...screenedIndices], rows }, null, 2);
  }
  function setHistoryComparison(row, indices) {
    const prior = row.historyRecord;
    if (!prior) { delete row.historyComparison; return; }
    const current = { structureId: row.choice.structureId, millerIndices: [...indices],
      sourceBinding: row.binding ?? null, state: row.state, distance: row.distance ?? null,
      unit: row.state === 'completed' ? 'angstrom' : null, digest: row.digest ?? null };
    const comparison = { structureId: row.choice.structureId, millerIndices: [...indices],
      sourceBinding: row.binding ?? null, unit: prior.unit ?? 'angstrom', previousState: prior.state,
      currentState: row.state, previousDistance: prior.distance ?? null, previousDigest: prior.digest ?? null,
      currentDistance: current.distance, currentDigest: current.digest };
    if (prior.structureId !== current.structureId || canonical(prior.millerIndices) !== canonical(current.millerIndices) ||
        prior.sourceBinding !== current.sourceBinding || prior.unit !== 'angstrom') {
      row.historyComparison = { ...comparison, state: 'unknown', reason: 'source-selection-binding-changed' };
    } else if (!row.applicable) {
      row.historyComparison = { ...comparison, state: 'unknown', reason: 'excluded-no-plane-result' };
    } else if (prior.state !== 'completed') {
      row.historyComparison = { ...comparison, state: 'unknown', reason: 'previous-' + prior.state };
    } else if (row.state !== 'completed') {
      row.historyComparison = { ...comparison, state: 'unknown', reason: 'current-' + row.state };
    } else {
      const exact = prior.distance === current.distance && prior.digest === current.digest;
      row.historyComparison = { ...comparison, state: exact ? 'matched' : 'different',
        reason: exact ? 'exact-distance-and-artifact-match' : 'distance-or-artifact-differs' };
    }
  }
  function listCoverage() {
    const body = el('screen-rows');
    body.replaceChildren();
    for (const { choice, applicable, reason, state, distance, digest, history, historyRecord, historyComparison } of coverage) {
      if (el('eligible-only').checked && !applicable) continue;
      const row = body.insertRow();
      row.dataset.structureId = choice.structureId;
      row.dataset.applicable = String(applicable);
      row.dataset.state = state;
      if (historyComparison) row.dataset.historyCheck = historyComparison.state;
      const label = document.createElement('th');
      label.scope = 'row';
      label.textContent = choice.formula + ' · ' + choice.id;
      row.append(label);
      row.insertCell().textContent = String(choice.sites);
      row.insertCell().textContent = applicable ? 'Eligible' : reason;
      const spacing = row.insertCell();
      spacing.textContent = !applicable ? 'Excluded' : state === 'completed' ? String(distance)
        : state === 'failed' ? 'Calculation failed' : state === 'cancelled' ? 'Cancelled; eligible to retry'
          : state === 'dispatched' ? 'Calculating' : 'Pending';
      if (digest) {
        const evidence = document.createElement('details');
        const label = document.createElement('summary');
        label.textContent = 'Artifact hash';
        evidence.append(label, document.createTextNode(digest));
        spacing.append(evidence);
      }
      if (history) {
        const prior = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = 'Untrusted retained history';
        prior.append(summary, document.createTextNode('Prior display: ' + history.distance + ' Å · artifact ' + history.digest +
          '. This record is not resumed or used as calculation evidence.'));
        spacing.append(prior);
      } else if (historyRecord) {
        const prior = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = 'Untrusted retained history: ' + historyRecord.state;
        prior.append(summary, document.createTextNode(choice.structureId + ' · [' + historyRecord.millerIndices.join(', ') +
          '] · source binding ' + (historyRecord.sourceBinding ?? 'unavailable') + ' · ' + historyRecord.state +
          ' has no completed distance. This record is not resumed or used as calculation evidence.'));
        spacing.append(prior);
      }
      if (historyComparison) {
        const check = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = 'Recalculation check: ' + historyComparison.state;
        const previous = historyComparison.previousState === 'completed'
          ? 'previous ' + historyComparison.previousDistance + ' Å · artifact ' + historyComparison.previousDigest
          : 'previous state ' + historyComparison.previousState + ' · no completed distance';
        const current = historyComparison.currentState === 'completed'
          ? 'current ' + historyComparison.currentDistance + ' Å · artifact ' + historyComparison.currentDigest
          : 'current state ' + historyComparison.currentState + ' · no completed distance';
        check.append(summary, document.createTextNode(choice.structureId + ' · [' + historyComparison.millerIndices.join(', ') +
          '] · source binding ' + (historyComparison.sourceBinding ?? 'unavailable') + ' · unit angstrom · ' + previous + ' · ' +
          current + ' · ' + historyComparison.reason + '.'));
        spacing.append(check);
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Select ' + choice.id;
      button.onclick = () => {
        el('structure').value = choice.structureId;
        el('structure').dispatchEvent(new Event('input'));
        el('structure').focus();
      };
      row.insertCell().append(button);
    }
  }
  async function retainComparisonHistory() {
    if (!coverage.length || comparing || !screenedIndices) return;
    const token = historyGeneration, batch = coverage, indices = screenedIndices;
    const body = {
      schema: 'retained-plane-history@3',
      projectId: host.current()?.state.project.id ?? null,
      pack: retainedPack,
      millerIndices: screenedIndices,
      rows: await Promise.all(coverage.map(async ({ choice, applicable, reason, binding, state, distance, digest }) => ({
        structureId: choice.structureId, sites: choice.sites, applicable, reason: reason ?? null,
        binding: binding ?? null, state, distance: distance ?? null, digest: digest ?? null,
        unit: state === 'completed' ? 'angstrom' : null,
        valueBindingSHA256: state === 'completed'
          ? await sha256Text(canonical({ schema: 'retained-plane-history-result@2', distance, unit: 'angstrom', artifactSHA256: digest }))
          : null
      })))
    };
    try {
      const text = JSON.stringify({ body, sha256: '' });
      if (text.length > 65536) throw Error('History exceeds the local 64 KiB limit.');
      // The envelope digest covers the exact canonical body; it detects accidental edits, not a malicious local author.
      const digest = await sha256Text(canonical(body));
      if (token !== historyGeneration || batch !== coverage || indices !== screenedIndices) return;
      const saved = JSON.stringify({ body, sha256: digest });
      if (saved.length > 65536) throw Error('History exceeds the local 64 KiB limit.');
      localStorage.setItem(comparisonHistoryKey, saved);
      el('comparison').textContent = 'Comparison history retained in this browser profile. Saved values remain untrusted and will not be resumed.';
      status('Local history saved. Reinspect it after restoring the same catalogue selection.');
    } catch (error) {
      if (token === historyGeneration) status(error?.message === 'History exceeds the local 64 KiB limit.'
        ? 'Local history exceeds the 64 KiB limit and was not saved.'
        : 'Local comparison history could not be saved.');
    }
  }
  async function inspectComparisonHistory() {
    if (!coverage.length || !screenedIndices || comparing) return;
    const token = historyGeneration, batch = coverage, indices = screenedIndices;
    let text;
    try { text = localStorage.getItem(comparisonHistoryKey); }
    catch {
      if (token === historyGeneration && batch === coverage && indices === screenedIndices)
        status('Local history storage is unavailable. Nothing was inspected or resumed.');
      return;
    }
    try {
      if (!text || text.length > 65536) throw Error();
      const envelope = JSON.parse(text);
      if (!envelope || typeof envelope !== 'object' || !envelope.body || !/^[a-f0-9]{64}$/.test(envelope.sha256)) throw Error();
      const body = envelope.body;
      const historyVersion = body.schema === 'retained-plane-history@3' ? 3 : body.schema === 'retained-plane-history@2' ? 2 : 0;
      if (!historyVersion || body.projectId !== (host.current()?.state.project.id ?? null) ||
          canonical(body.pack) !== canonical(retainedPack) || canonical(body.millerIndices) !== canonical(screenedIndices) ||
          !Array.isArray(body.rows) || body.rows.length !== coverage.length ||
          await sha256Text(canonical(body)) !== envelope.sha256 || token !== historyGeneration ||
          batch !== coverage || indices !== screenedIndices) throw Error();
      const byId = new Map(body.rows.map(row => [row.structureId, row]));
      if (byId.size !== coverage.length || coverage.some(row => !byId.has(row.choice.structureId))) throw Error();
      // Reject stale source-site summaries before reopening the catalogue for verification.
      if (coverage.some(row => byId.get(row.choice.structureId)?.sites !== row.choice.sites)) throw Error();
      const ctx = capture();
      status('Checking retained history against the current source cells…');
      const catalogue = await host.openCatalogue();
      if (!ctx.valid() || token !== historyGeneration || batch !== coverage || indices !== screenedIndices) return;
      const verified = await projectVerifiedRetainedGeometry(catalogue, {
        structureIds: coverage.map(row => row.choice.structureId), millerIndices: screenedIndices
      }, ctx.signal);
      if (!ctx.valid() || token !== historyGeneration || batch !== coverage || indices !== screenedIndices ||
          verified.operatorExecution !== 'not-run' || verified.entries.length !== coverage.length) return;
      for (const [i, current] of coverage.entries()) {
        const saved = byId.get(current.choice.structureId), now = verified.entries[i];
        const eligible = now.status === 'projected';
        checkPack(ctx.current, now.source?.pack);
        const invalidState = !['completed','failed','pending','cancelled','excluded'].includes(saved?.state) ||
          (eligible && saved?.state === 'excluded') || (!eligible && saved?.state !== 'excluded');
        const unit = historyVersion === 3 ? saved?.unit : (saved?.state === 'completed' ? 'angstrom' : null);
        const valueBinding = saved?.state === 'completed'
          ? await sha256Text(canonical(historyVersion === 3
            ? { schema: 'retained-plane-history-result@2', distance: saved.distance, unit, artifactSHA256: saved.digest }
            : { schema: 'retained-plane-history-result@1', distance: saved.distance, artifactSHA256: saved.digest })) : null;
        const invalidResult = saved?.state === 'completed'
          ? !Number.isFinite(saved.distance) || saved.distance <= 0 || !/^[a-f0-9]{64}$/.test(saved.digest) ||
            unit !== 'angstrom' || valueBinding !== saved.valueBindingSHA256
          : saved?.distance !== null || saved?.digest !== null || saved?.valueBindingSHA256 !== null ||
            (historyVersion === 3 && saved?.unit !== null);
        if (!saved || now.structureId !== current.choice.structureId || saved.sites !== current.choice.sites ||
            saved.applicable !== eligible || saved.reason !== (current.reason ?? null) ||
            saved.binding !== (now.bindingSHA256 ?? null) || invalidState || invalidResult ||
            (eligible && !/^[a-f0-9]{64}$/.test(saved.binding))) throw Error();
      }
      coverage.forEach(row => {
        const saved = byId.get(row.choice.structureId);
        row.historyRecord = { structureId: saved.structureId, millerIndices: [...body.millerIndices],
          sourceBinding: saved.binding ?? null, state: saved.state, distance: saved.distance,
          unit: historyVersion === 3 ? saved.unit : saved.state === 'completed' ? 'angstrom' : null, digest: saved.digest };
        row.history = saved.state === 'completed' ? { distance: saved.distance, unit: row.historyRecord.unit, digest: saved.digest } : undefined;
        delete row.historyComparison;
      });
      listCoverage();
      el('compare').disabled = !coverage.some(row => row.applicable && (row.historyRecord || row.state !== 'completed'));
      el('comparison').textContent = 'History identity matched. Prior results are untrusted and inert; existing live values are preserved. Choose Calculate to recompute every eligible row and compare exact values.';
      status('History inspected. No calculation ran.');
    } catch {
      if (token === historyGeneration && batch === coverage && indices === screenedIndices)
        status('History rejected. Its format, source, selection, structure identity or integrity did not match this screen.');
    }
  }
  function forgetComparisonHistory() {
    historyGeneration++;
    let removed = false;
    try { localStorage.removeItem(comparisonHistoryKey); removed = localStorage.getItem(comparisonHistoryKey) === null; }
    catch {}
    for (const row of coverage) { delete row.history; delete row.historyRecord; delete row.historyComparison; }
    listCoverage();
    el('comparison').textContent = removed ? 'Retained comparison history forgotten from this browser profile.'
      : 'Retained history display cleared; browser storage removal could not be confirmed.';
    status(removed ? 'Retained comparison history forgotten. Live comparison values remain on screen.'
      : 'Local history storage is unavailable. Retained display cleared; live comparison values remain on screen.');
  }
  async function screenPlane() {
    clear();
    resetCoverage();
    const millerIndices = ['h','k','l'].map(part => el(part).valueAsNumber);
    const requested = matchingStructures();
    if (choices.length && !requested.length) { status('No structures match the current filters.'); return; }
    if (!requested.length || millerIndices.some(x => !Number.isSafeInteger(x))) {
      status('Load structures and enter three integer indices.'); return;
    }
    let ctx;
    try {
      ctx = capture();
      status('Checking the matching cells…');
      const catalogue = await host.openCatalogue();
      if (!ctx.valid()) return;
      const projected = await projectVerifiedRetainedGeometry(catalogue, {
        structureIds: requested.map(item => item.structureId), millerIndices
      }, ctx.signal);
      if (!ctx.valid()) return;
      if (projected.operatorExecution !== 'not-run' || projected.entries.length !== requested.length)
        throw Error('Incomplete screening result.');
      const rows = projected.entries.map((item, i) => {
        if (item.structureId !== requested[i].structureId || !item.source) throw Error('Cell identity unavailable.');
        checkPack(ctx.current, item.source.pack);
        return { choice: requested[i], applicable: item.status === 'projected', reason: item.reason ?? item.status,
          binding: item.bindingSHA256, source: item.source ?? null, projection: item.status === 'projected' ? item : null,
          state: item.status === 'projected' ? 'pending' : 'excluded' };
      });
      coverage = rows;
      screenedIndices = millerIndices;
      el('compare').disabled = !projected.counts.eligible;
      el('restore-comparison').disabled = !projected.counts.eligible;
      el('comparison').textContent = 'Each cell uses its own lattice basis. Comparison does not save studies.';
      listCoverage();
      el('screen-summary').textContent = projected.counts.eligible + ' of ' + requested.length +
        ' cells support plane [' + millerIndices.join(', ') + ']. No calculation has run.';
      el('screen-panel').hidden = false;
      status('Choose a cell, then check its applicability before calculating.');
    } catch (error) {
      if (!ctx || ctx.valid()) {
        resetCoverage();
        status(error?.code === 'VALIDATION_FAILED' ? 'Enter primitive integer indices from −20 to 20. The all-zero plane is invalid.'
          : 'Plane input screening unavailable.');
      }
    }
  }
  async function comparePlanes() {
    if (comparing || !screenedIndices || !coverage.length) return;
    clear();
    const comparingHistory = coverage.some(row => row.historyRecord);
    for (const row of coverage) {
      if (row.applicable && (comparingHistory || row.state === 'cancelled')) {
        row.state = 'pending'; delete row.distance; delete row.digest; delete row.inputs; delete row.output;
      }
    }
    const comparisonIndices = screenedIndices;
    for (const row of coverage) {
      delete row.historyComparison;
      // Excluded structures have no producer dispatch, but their retained
      // history still needs an explicit unknown result for this comparison.
      if (!row.applicable) setHistoryComparison(row, comparisonIndices);
    }
    comparisonInterrupted = false;
    const ctx = capture(), batch = coverage, indices = screenedIndices;
    const active = () => ctx.valid() && batch === coverage &&
      indices.every((index, i) => index === el(['h','k','l'][i]).valueAsNumber);
    comparing = true;
    el('compare').disabled = true;
    el('screen-summary').textContent = batch.filter(row => row.applicable).length + ' of ' + batch.length +
      ' eligible for [' + indices.join(', ') + '].';
    el('comparison').textContent = 'Calculating eligible rows. Cancel to retain the completed values on screen.';
    try {
      const catalogue = await host.openCatalogue();
      for (const row of batch) {
        if (!active()) return;
        if (row.state !== 'pending') continue;
        const structureId = row.choice.structureId;
        status('Calculating plane for ' + row.choice.id + '…');
        row.state = 'dispatched';
        listCoverage();
        try {
          const study = await runRetainedPlaneStudy(catalogue, { structureId, millerIndices: indices }, ctx.signal);
          if (!active()) return;
          const projection = study.result.inputs.projection;
          checkPack(ctx.current, projection.source.pack);
          if (projection.bindingSHA256 !== row.binding || projection.structureId !== structureId) throw Error('Binding mismatch.');
          const output = study.result.outputs[0].artifact;
          row.distance = output.value.plane.dSpacingAngstrom;
          row.digest = output.sha256;
          row.inputs = study.result.inputs;
          row.output = output;
          row.state = 'completed';
          setHistoryComparison(row, indices);
        } catch {
          if (!active()) return;
          row.state = 'failed';
          setHistoryComparison(row, indices);
        }
        listCoverage();
      }
      if (!active()) return;
      const count = state => batch.filter(row => row.state === state).length;
      el('comparison').textContent = count('completed') + ' completed · ' + count('excluded') +
        ' excluded · ' + count('failed') + ' failed. Each spacing uses the selected source basis.';
      status('Comparison complete. Select and run an individual plane to save a study.');
    } catch {
      if (active()) status('Catalogue unavailable for comparison.');
    } finally {
      if (batch === coverage && ctx.valid()) {
        comparing = false;
        el('compare').disabled = !batch.some(row => row.state === 'pending');
        el('retain-comparison').disabled = false;
        exportComparisonRows();
      }
    }
  }
  let referenceCell, referenceBinding, cellCheckGeneration = 0;
  let orbitalSelection;
  let projection;
  const projectionFields = ['projection-k','projection-spin','projection-band','projection-site','projection-orbital'];
  function clearProjection() {
    projection = undefined;
    el('projection-controls').hidden = true;
    el('projection-meter').value = 0;
    el('projection-comparison').replaceChildren();
    el('projection-caption').textContent = '';
    el('projection-points').replaceChildren();
    el('projection-points-caption').textContent = '';
    for (const field of projectionFields) el(field).replaceChildren();
    for (const field of ['projection-status','projection-energy','projection-share','projection-evidence']) el(field).textContent = '';
  }
  function activeBasis() {
    const selected = orbitalSelection, current = host.current();
    return selected && selected.structure.id === el('structure').value && current === selected.project &&
      current?.state.project.revision === selected.projectRevision ? selected : undefined;
  }
  function displayProjection() {
    const selected = activeBasis();
    if (!projection || !selected || projection.selection !== selected) return clearProjection();
    const { report } = projection;
    const options = (part, choices) => {
      const node = el(part), previous = node.value;
      node.replaceChildren(...choices.map(([value,label]) => new Option(label, value)));
      if (choices.some(([value]) => value === previous)) node.value = previous;
      return node.value;
    };
    const distinct = (part, values) => options(part, [...new Set(values)].map(value => [value,value]));
    const points = new Map();
    for (const entry of report.entries) {
      const key = JSON.stringify(entry.k);
      if (!points.has(key)) points.set(key, []);
      points.get(key).push(entry);
    }
    const k = distinct('projection-k', [...points.keys()]);
    const atPoint = points.get(k);
    const spin = distinct('projection-spin', atPoint.map(row => row.spin));
    const channel = atPoint.filter(row => row.spin === spin);
    const band = distinct('projection-band', channel.map(row => String(row.band)));
    const siteId = distinct('projection-site', report.basis.sites.map(site => site.siteId));
    const orbitals = report.basis.ordered.filter(item => item.siteId === siteId);
    const index = options('projection-orbital', orbitals.map(row => [String(row.orbitalIndex), row.orbitalIndex + ' · ' + row.label]));
    const query = { k: JSON.parse(k), spin, band: Number(band), siteId, orbitalIndex: Number(index) };
    const sample = selectDeclaredBandShare(report, query);
    const { claim: item, weight: share, siteTotal: subtotal } = sample;
    el('projection-energy').textContent = sample.energy + ' eV relative to ' + report.energyZero;
    el('projection-share').textContent = 'Orbital weight ' + share + ' · site total ' + subtotal +
      ' · declared total ' + sample.total + ' · unprojected remainder ' + sample.remainder;
    el('projection-meter').value = share;
    const context = ' · spin ' + spin + ' · ' + siteId + ' · orbital ' + item.orbitalIndex +
      ' (' + item.label + ') · relative to ' + report.energyZero;
    el('projection-caption').textContent = 'Supplied bands at k = ' + k + context;
    el('projection-points-caption').textContent = 'Supplied k points for band ' + band + context;
    function appendSample(table, label, entry) {
      const row = table.insertRow();
      const heading = document.createElement('th');
      heading.scope = 'row';
      heading.textContent = label + (entry === selectedEntry ? ' (selected)' : '');
      row.append(heading);
      if (!entry) {
        const missing = row.insertCell();
        missing.colSpan = 4;
        missing.textContent = 'No supplied row for this band and spin';
        return;
      }
      const result = entry === selectedEntry ? sample :
        selectDeclaredBandShare(report, { ...query, k: entry.k, band: entry.band });
      for (const value of [result.energy, result.weight, result.siteTotal, result.remainder])
        row.insertCell().textContent = String(value);
    }
    const selectedEntry = channel.find(entry => entry.band === query.band);
    const comparison = el('projection-comparison');
    comparison.replaceChildren();
    for (const entry of channel) appendSample(comparison, String(entry.band), entry);
    const pointTable = el('projection-points');
    pointTable.replaceChildren();
    for (const [key, rows] of points)
      appendSample(pointTable, key, rows.find(entry => entry.spin === spin && entry.band === query.band));
    el('projection-evidence').textContent = 'Row evidence: ' + report.evidence + ' · orbital evidence: ' + item.evidence;
    el('projection-controls').hidden = false;
  }
  for (const field of projectionFields) el(field).addEventListener('change', displayProjection);
  el('projection-input').addEventListener('input', clearProjection);
  el('inspect-projection').onclick = () => {
    clearProjection();
    const selected = activeBasis();
    try {
      if (!selected) throw Error();
      checkPack(host.current(), selected.pack);
      const report = inspectDeclaredBandRows(selected.structure, selected, JSON.parse(el('orbital-cell').value),
        JSON.parse(el('orbital-claims').value), JSON.parse(el('projection-input').value));
      projection = { selection: selected, report };
      displayProjection();
      el('projection-status').textContent = report.entries.length + ' supplied rows. ' + report.scope;
    } catch (error) {
      clearProjection();
      el('projection-status').textContent = error?.code === 'STALE_SELECTION'
        ? 'Selection or basis changed. Restore the original binding and declarations.'
        : 'Check the cell, complete basis, eV reference, unique band identities and weight totals.';
    }
  };
  function invalidateOrbitals() {
    clearProjection();
    el('projection-pin').value = '';
    el('orbital-report').textContent = '';
    el('orbital-status').textContent = '';
  }
  for (const field of ['orbital-cell','orbital-claims']) el(field).addEventListener('input', invalidateOrbitals);
  el('review-orbitals').onclick = () => {
    invalidateOrbitals();
    const bound = orbitalSelection, project = host.current();
    if (!bound || bound.structure.id !== el('structure').value || project !== bound.project ||
        project?.state.project.revision !== bound.projectRevision) {
      el('orbital-status').textContent = 'Inspect this structure again to bind the current selection.';
      return;
    }
    try {
      checkPack(project, bound.pack);
      const checked = inspectDeclaredBandRows(bound.structure, bound, JSON.parse(el('orbital-cell').value),
        JSON.parse(el('orbital-claims').value));
      const report = checked.basis;
      el('projection-pin').value = checked.binding ?? '';
      el('orbital-report').textContent = JSON.stringify({ ...report, structureSHA256: bound.structureSHA256, pack: bound.pack }, null, 2);
      el('orbital-status').textContent = report.decision + ' · ' + report.assigned + ' of ' + report.requested +
        ' declarations mapped. ' + report.sites.map(row => row.siteId + ': ' + row.count).join(' · ') +
        '. ' + report.issues.map(issue => (issue.row ? 'Row ' + issue.row + ': ' : '') + issue.reason).join('; ') +
        ' No electronic model admitted.';
    } catch {
      el('orbital-status').textContent = 'Check the selected pack, cell and assignment JSON. No model admitted.';
    }
  };
  el('external-cell').oninput = () => { cellCheckGeneration++; el('cell-match').textContent = ''; };
  el('compare-cell').onclick = async () => {
    const source = referenceCell, input = el('external-cell').value;
    const generationAtStart = ++cellCheckGeneration;
    const selectionAtStart = el('structure').value;
    const bindingAtStart = referenceBinding;
    const projectAtStart = host.current();
    const projectRevisionAtStart = projectAtStart?.state.project.revision;
    const result = text => { el('cell-match').textContent = text; };
    if (!source) return;
    if (input.length > 16384) return result('Cell text exceeds 16,384 characters.');
    let other;
    try { other = JSON.parse(input); }
    catch { return result('Enter one JSON cell object.'); }
    try {
      const compared = compareRetainedCellGeometry(source, other);
      const selected = choices.find(row => row.structureId === selectionAtStart);
      if (!selected || !bindingAtStart) return result('Reload the selected source cell before checking eligibility.');
      const candidate = queryRetainedElectronicCandidates(choices, { operation: 'lookup', id: selected.id }).row?.candidate;
      if (!candidate) return result('No exact method-first file candidate for this selected record. Same-formula substitution is disabled.');
      const eligibility = await Promise.resolve().then(() => assessRetainedElectronicEligibility({ structure: source,
        structureSHA256: bindingAtStart.structureSHA256, pack: bindingAtStart.pack },
        { candidateFileId: candidate.fileId, sourceArticle: 12473168, externalCell: other, electronicInputs: {} }));
      if (generationAtStart !== cellCheckGeneration || el('structure').value !== selectionAtStart ||
          el('external-cell').value !== input || referenceBinding !== bindingAtStart ||
          host.current() !== projectAtStart || host.current()?.state.project.revision !== projectRevisionAtStart) return;
      const mapped = compared.state === 'matched'
        ? 'Input sites map to retained row numbers (one-based): ' + compared.sites.map(s => s.retainedIndex + 1).join(', ') + '.'
        : 'Cell comparison ' + compared.state + ': ' + compared.reason + '.';
      result(mapped + ' ' + eligibility.progress.map(item => item.prerequisite + ': ' + item.state + ' — ' + item.detail).join(' ')
        + ' ' + eligibility.blockerCount + ' blockers; 0 electronic models admitted.');
    } catch { result('Check the cell object, fields and size.'); }
  };
  function resetCell() {
    el('projection-input').value = '';
    orbitalSelection = undefined;
    invalidateOrbitals();
    el('orbital-declarations').open = false;
    for (const part of ['orbital-cell','orbital-claims']) el(part).value = '';
    el('orbital-binding').textContent = '';
    cellCheckGeneration++;
    referenceCell = undefined;
    referenceBinding = undefined;
    el('external-cell').value = '';
    el('cell-match').textContent = '';
    el('basis-review').hidden = true;
    el('basis-review').open = false;
    el('basis-reference').value = '';
    el('cell').hidden = true;
    for (const part of ['cell-title','cell-origin','cell-rows','cell-sites','cell-source']) el(part).replaceChildren();
    el('inspect-cell').disabled = !el('structure').value;
  }
  function appendRow(body, label, values) {
    const row = body.insertRow();
    const title = document.createElement('th');
    title.scope = 'row';
    title.textContent = label;
    row.append(title);
    for (const value of values) row.insertCell().textContent = String(value);
  }
  async function inspectCell() {
    const selected = choices.find(row => row.structureId === el('structure').value);
    if (!selected) return;
    clear();
    resetCell();
    const ctx = capture();
    try {
      status('Checking the selected source cell…');
      const catalogue = await host.openCatalogue();
      const data = await inspectVerifiedRetainedStructure(catalogue,
        { operation: 'inspect', structureId: selected.structureId }, ctx.signal);
      if (!ctx.valid() || el('structure').value !== selected.structureId) return;
      checkPack(ctx.current, data.pack);
      const { structure, structureSHA256, pack } = data;
      const { lattice, sites, periodic, provenance } = structure;
      if (structure.id !== selected.structureId || lattice.convention !== 'row_vectors' || lattice.unit !== 'angstrom' ||
          sites.length !== selected.sites || provenance.sources[0].originalRecord !== selected.id)
        throw Error('Source cell identity unavailable.');
      const candidate = queryRetainedElectronicCandidates(choices, { operation: 'lookup', id: selected.id }).row?.candidate;
      if (candidate) {
        const retained = { structureId: structure.id, periodic, lattice, sites: sites.map(site => {
            if (site.species.length !== 1 || site.species[0].occupancy !== 1) throw Error('Ambiguous site occupancy.');
            return { id: site.id, element: site.species[0].element, fractional: site.fractional };
          }) };
        const referenceSHA256 = await sha256Text(JSON.stringify(retained));
        if (!ctx.valid() || el('structure').value !== selected.structureId) return;
        if (referenceSHA256 !== candidate.referenceSHA256) throw Error('Source cell reference changed.');
        const reference = {
          schema: 'retained-cell-comparison@1', retained, sourceRecord: provenance.sources[0].originalRecord,
          referenceSHA256, structureSHA256, pack,
          encoding: 'SHA-256 of UTF-8 JSON.stringify(retained) in listed key order',
          source: data.sources, electronicFile: { article: 12473168, version: 1, fileId: candidate.fileId,
            bytes: candidate.bytes, md5: candidate.md5, status: 'filename-only' },
          externalCellTransform: null, sitePermutation: null, orbitalOrder: null, spinConvention: null,
          modelAvailable: false
        };
        el('basis-reference').value = JSON.stringify(reference, null, 2);
        referenceCell = structure;
        referenceBinding = { structureId: structure.id, structureSHA256, pack };
        el('basis-review').hidden = false;
      }
      el('cell-title').textContent = selected.formula + ' · ' + selected.id + ' · ' + sites.length + ' sites';
      el('cell-origin').textContent = 'Periodic axes: ' + ['a','b','c'].filter((_, i) => periodic[i]).join(', ') +
        '. Computed cell from ' + provenance.methodId + '. External phase mapping: ' + provenance.phaseMatch + '.';
      lattice.vectors.forEach((v, i) => appendRow(el('cell-rows'), ['a','b','c'][i], v.map(x => x.toFixed(6))));
      sites.forEach((site, i) => appendRow(el('cell-sites'), i + 1, [
        site.species.map(s => s.element + ' (' + s.occupancy + ')').join(', '),
        ...site.fractional.map(x => x.toFixed(6))
      ]));
      el('cell-source').textContent = JSON.stringify({ pack, structureSHA256, structure, sources: data.sources }, null, 2);
      orbitalSelection = { structure, structureSHA256, pack, project: ctx.current, projectRevision: ctx.rev };
      el('orbital-binding').textContent = JSON.stringify({ structureId: structure.id, structureSHA256, pack,
        sourceRecord: provenance.sources[0].originalRecord, siteIds: sites.map(site => site.id) }, null, 2);
      el('cell').hidden = false;
      status('Source cell inspected. Plane geometry requires a separate applicability check.');
    } catch (error) {
      if (!ctx.valid()) return;
      resetCell();
      status(error.code || 'Source cell unavailable.');
    }
  }
  async function inspectEligibility() {
    const selected = choices.find(row => row.structureId === el('structure').value);
    if (!selected) return;
    const token = ++eligibilityGeneration, structureId = selected.structureId;
    const ctx = capture();
    eligibilityReport = undefined;
    clearEligibilityHints();
    el('eligibility-report').textContent = '';
    el('export-eligibility').disabled = true;
    el('eligibility-status').textContent = 'Checking exact record, retained cell and method prerequisites…';
    try {
      let electronicInputs;
      try { electronicInputs = JSON.parse(el('eligibility-inputs').value || '{}'); }
      catch { throw Error('INVALID_INPUT_JSON'); }
      if (!electronicInputs || typeof electronicInputs !== 'object' || Array.isArray(electronicInputs))
        throw Error('INVALID_INPUT_JSON');
      const catalogue = await host.openCatalogue();
      const data = await inspectVerifiedRetainedStructure(catalogue, { operation: 'inspect', structureId }, ctx.signal);
      if (!ctx.valid() || token !== eligibilityGeneration || el('structure').value !== structureId) return;
      checkPack(ctx.current, data.pack);
      const record = data.structure.provenance.sources[0]?.originalRecord;
      if (data.structure.id !== structureId || record !== selected.id || data.structure.sites.length !== selected.sites)
        throw Error('SOURCE_IDENTITY_MISMATCH');
      const lookup = queryRetainedElectronicCandidates(choices, { operation: 'lookup', id: selected.id });
      const candidate = lookup.row?.candidate;
      const externalCell = { structureId: data.structure.id, sourceRecord: record,
        periodic: data.structure.periodic, lattice: data.structure.lattice,
        sites: data.structure.sites.map(site => {
          if (site.species.length !== 1 || site.species[0].occupancy !== 1) throw Error('AMBIGUOUS_SITE');
          return { id: site.id, element: site.species[0].element, fractional: site.fractional };
        }) };
      const report = assessRetainedElectronicEligibility(data, { candidateFileId: candidate?.fileId ?? null,
        sourceArticle: 12473168, externalCell, electronicInputs }, ctx.signal);
      if (!ctx.valid() || token !== eligibilityGeneration || el('structure').value !== structureId) return;
      eligibilityReport = Object.freeze({ schema: 'retained-electronic-inspection-export@1', method: retainedElectronicMethod, report });
      const text = JSON.stringify(eligibilityReport, null, 2);
      if (new TextEncoder().encode(text).length > 32768) throw Error('REPORT_LIMIT');
      el('eligibility-sites').textContent = record + ' retained site IDs in structure order: ' +
        JSON.stringify(externalCell.sites.map(site => site.id));
      el('eligibility-checks').textContent = report.progress
        .filter(row => ['archive', 'orbitalOrder', 'grid', 'energySpin', 'rights'].includes(row.prerequisite))
        .map(row => row.prerequisite + ' (' + row.state + '): ' + row.detail).join(' ');
      el('eligibility-report').textContent = text;
      el('eligibility-status').textContent = report.decision + ' · ' + report.blockerCount + ' blockers · 0 electronic models admitted. No archive or model was opened.';
      el('export-eligibility').disabled = false;
    } catch (error) {
      if (ctx.valid() && token === eligibilityGeneration && el('structure').value === structureId)
        el('eligibility-status').textContent = error?.code === 'CANCELLED' ? 'Eligibility inspection cancelled.' :
          'Eligibility inspection unavailable · ' + (/^[A-Z_]{1,64}$/.test(error?.message ?? '') ? error.message : 'UNCLASSIFIED');
    }
  }
  function exportEligibility() {
    if (!eligibilityReport || eligibilityReport.report.selection.structureId !== el('structure').value) return;
    const text = JSON.stringify(eligibilityReport, null, 2);
    if (new TextEncoder().encode(text).length > 32768) return;
    el('eligibility-report').textContent = text;
    el('eligibility-status').textContent = 'Bounded inert JSON inspection report is ready to copy. No saved project is required.';
  }
  function eligibilityInputsChanged() {
    eligibilityGeneration++; eligibilityReport = undefined;
    el('eligibility-checks').textContent = '';
    el('eligibility-report').textContent = '';
    el('export-eligibility').disabled = true;
    el('eligibility-status').textContent = 'Input evidence changed. Run an explicit eligibility inspection.';
  }
  // Versioned filename screen only. The electronic files are separate from the crystal pack.
  // Version 1 article metadata, GitHub run 51563436493. Sizes refer to unopened archives.
  function describeElectronicSource() {
    resetCell();
    const selected = choices.find(row => row.structureId === el('structure').value);
    el('method-selected').textContent = selected ? 'Selected: ' + selected.id + ' · ' + selected.formula : 'No retained record selected.';
    const line = el('electronic');
    line.replaceChildren();
    line.hidden = !selected;
    if (!selected) return;
    const file = queryRetainedElectronicCandidates(choices, { operation: 'lookup', id: selected.id }).row?.candidate;
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = file ? 'Electronic-file prerequisites · 0 admitted models' : 'Electronic-file prerequisites · no filename match';
    details.append(summary);
    const table = document.createElement('table');
    const head = table.createTHead().insertRow();
    for (const label of ['Requirement', 'Current evidence']) {
      const th = document.createElement('th'); th.scope = 'col'; th.textContent = label; head.append(th);
    }
    const body = table.createTBody();
    const rows = [
      ['File availability', file ? 'Filename ' + file.fileId + ' (' + file.bytes + ' bytes) is indexed; archive not opened or staged.' : 'No filename match in the three JARVIS-WTB 3D v1 lists.'],
      ['Admission', '0 electronic models admitted; a filename does not establish model identity.'],
      ['Article identity and attribution', 'DataCite identity: article 12473168, DOI 10.6084/m9.figshare.12473168.v1, version v1. Article title and item creators were not verified in the retained item record; attribution is unresolved.'],
      ['Declared terms', 'DataCite registry declares cc-by-4.0 for the article version (registry URI null). Figshare licence ID, name and URL are null. This registry declaration does not establish member-level rights.'],
      ['Member scope and custody', file ? 'Indexed member lead: file ' + file.fileId + ' under article 12473168, exact retained record ' + selected.id + '; only filename, byte count and index digest are known. Member identity, embedded notices and carry-through conditions are unverified. Archive unopened and unstaged.' : 'No article member is indexed for this retained record.'],
      ['Redistribution and operator limits', 'No archive reuse or redistribution permission is established. Reference-only; do not open, stage, export, redistribute or provide solver inputs. No electronic model is admitted.'],
      ['NIST reference', file ? 'JARVIS-DFT lists ' + file.functional + ' and SCF gap ' + file.referenceGap + '; this is the same record ID, not a verified electronic-file match.' : 'No NIST electronic reference is listed for this record ID.'],
      ['Geometry and site order', 'Retained structure has ' + selected.sites + ' sites; candidate-file cell and site correspondence are unverified.'],
      ['Spin and orbital basis', 'Unknown; candidate data has not been inspected.'],
      ['Energy reference and bands', 'Unavailable; no verified energies, band edges or energy zero.'],
      ['k-grid, weights and transport', 'Unavailable; no converged weighted mesh, band velocities or compatible transport inputs.'],
      ['Use decision', 'Electronic calculation and transport are unavailable until the missing evidence is verified.']
    ];
    for (const [requirement, evidence] of rows) {
      const row = body.insertRow();
      const label = document.createElement('th'); label.scope = 'row'; label.textContent = requirement;
      const value = row.insertCell(); value.textContent = evidence;
      row.prepend(label);
    }
    details.append(table);
    line.append(details);
    if (file) {
      const reference = document.createElement('a');
      reference.href = file.referenceUrl;
      reference.textContent = 'Open NIST JARVIS-DFT reference for ' + selected.id;
      reference.referrerPolicy = 'no-referrer';
      reference.target = '_blank';
      reference.rel = 'noopener noreferrer';
      line.append(reference);
      const citation = document.createElement('a');
      citation.href = 'https://doi.org/10.6084/m9.figshare.12473168.v1';
      citation.textContent = 'JARVIS-WTB source article';
      citation.referrerPolicy = 'no-referrer';
      citation.target = '_blank';
      citation.rel = 'noopener noreferrer';
      line.append(citation);
    }
  }
  function renderMethodCatalogue() {
    const panel = el('method-catalogue'), body = el('method-rows');
    panel.hidden = choices.length === 0;
    body.replaceChildren();
    el('method-totals').textContent = '';
    if (panel.hidden) return;
    const { method, rows, coverage: c } = queryRetainedElectronicCandidates(choices, { operation: 'browse' });
    el('method-totals').textContent = method + ' · ' + c.requested + ' requested · ' + c.retained + ' retained · ' +
      c.filenameMatches + ' exact filenames · ' + c.missingFilenames + ' missing filenames · ' +
      c.archivesInspected + ' archives inspected · ' + c.orbitalEvidenceVerified + ' verified orbital records · ' +
      c.modelsAdmitted + ' models admitted · ' + c.physicallyValidated + ' physically validated';
    for (const item of rows) {
      const tr = body.insertRow(), button = document.createElement('button');
      button.type = 'button';
      button.textContent = item.id;
      button.addEventListener('click', () => {
        el('formula').value = ''; el('wtb').value = ''; el('record-query').value = '';
        filterStructures();
        el('structure').value = item.structureId;
        el('structure').dispatchEvent(new Event('input'));
      });
      tr.insertCell().append(button);
      tr.insertCell().textContent = item.formula;
      tr.insertCell().textContent = item.candidate ? String(item.candidate.fileId) : 'Missing';
      tr.insertCell().textContent = item.blocker;
    }
  }
  function matchingStructures() {
    const formula = el('formula').value;
    const index = el('wtb').value;
    const recordQuery = el('record-query').value.trim().toUpperCase();
    const matchesRecord = recordFilter(recordQuery);
    return choices.filter(item => (!formula || item.formula === formula) &&
      matchesRecord(item) &&
      (!index || (index === 'listed' ? fileByStructure.has(item.structureId) : !fileByStructure.has(item.structureId))));
  }
  function recordFilter(query) {
    if (query.startsWith('FILE:')) {
      const number = query.slice(5).trim();
      return item => fileByStructure.get(item.structureId) === number;
    }
    if (query.startsWith('ELEMENTS:')) {
      const symbols = [...new Set(query.slice(9).trim().split(/\s+/))];
      if (!symbols.every(symbol => /^[A-Z]{1,2}$/.test(symbol))) return () => false;
      return item => symbols.every(symbol => structureElements.get(item.structureId).has(symbol));
    }
    return item => item.id.toUpperCase().includes(query);
  }
  function filterStructures() {
    clear();
    resetCoverage();
    const matches = matchingStructures();
    const listed = matches.filter(item => fileByStructure.has(item.structureId)).length;
    el('wtb-count').textContent = matches.length + ' of ' + choices.length + ' structures shown. ' +
      listed + ' exact-record filename candidates for ' + retainedElectronicMethod + '. 0 electronic models admitted.';
    const select = el('structure');
    select.replaceChildren(new Option('Select a retained structure', ''));
    el('inspect-eligibility').disabled = true;
    describeElectronicSource();
    for (const item of matches) {
      const label = item.formula + ' · ' + item.id + ' · ' + item.sites + ' sites';
      select.add(new Option(label, item.structureId));
    }
    status(matches.length ? matches.length + ' structures. Choose a source ID and check the plane indices. The 12-site limit applies to plane geometry only.'
      : 'No structures match the current filters.');
  }
  function projectChanged() {
    const current = host.current();
    if (current === owner && current?.state.project.revision === revision) return;
    clear(); owner = current; revision = current?.state.project.revision;
    studies = undefined;
    el('project-controls').hidden = !current;
    el('records').textContent = ''; el('saved-studies').replaceChildren(); el('package').value = ''; resetInspection();
    choices = [];
    fileByStructure.clear();
    structureElements.clear();
    renderMethodCatalogue();
    resetCoverage();
    describeElectronicSource();
    el('formula').replaceChildren(new Option('All formulas', ''));
    el('formula').disabled = true;
    el('wtb').disabled = true;
    el('wtb').value = '';
    el('wtb-count').textContent = '';
    el('record-query').value = '';
    el('structure').replaceChildren(new Option('Select a retained structure', ''));
    el('inspect-eligibility').disabled = true;
    el('inspect-eligibility').disabled = true;
    el('export-eligibility').disabled = true;
    el('eligibility-report').textContent = '';
    el('eligibility-status').textContent = 'Load the retained catalogue and select a record.';
    clearEligibilityHints();
    status(current ? 'Load the retained catalogue for the active project.' :
      'Project-free inspection: load the retained catalogue or paste a package below. Saving and exporting require a project.');
  }
  function capture() {
    stopComparison();
    const current = host.current();
    const rev = current?.state.project.revision, token = ++generation;
    controller?.abort(); controller = new AbortController();
    return { current, rev, token, signal: controller.signal,
      valid: () => token === generation && host.current() === current && (!current || current.state.project.revision === rev) };
  }
  function checkPack(current, pack) {
    if (!current) {
      if (pack.id !== retainedPack.id || pack.version !== retainedPack.version || pack.manifestSHA256 !== retainedPack.manifestSHA256)
        throw Error('Project-free mode permits only the fixed retained catalogue.');
      return;
    }
    if (!current.document.packs.some(p => p.id === pack.id && p.version === pack.version && p.manifestSHA256 === pack.manifestSHA256))
      throw Error('The active project does not pin this catalogue.');
  }
  async function load() {
    clear();
    resetCoverage();
    let ctx;
    try {
      ctx = capture();
      const catalogue = await host.openCatalogue();
      const listing = await inspectVerifiedRetainedStructure(catalogue, { operation: 'list' }, ctx.signal);
      if (!ctx.valid()) return;
      checkPack(ctx.current, listing.pack);
      const elements = new Map();
      const nextChoices = listing.structures.map(({ structureId, compositionId }) => {
        const sites = catalogue.get('structures', structureId).sites;
        elements.set(structureId, new Set(sites.flatMap(site => site.species.map(atom => atom.element.toUpperCase()))));
        return { structureId, id: structureId.split(':').at(-2),
          formula: catalogue.get('compositions', compositionId).formulaLabel, sites: sites.length };
      });
      const indexed = queryRetainedElectronicCandidates(nextChoices,
        { operation: 'filter', method: retainedElectronicMethod, candidatesOnly: true }).rows;
      choices = nextChoices;
      fileByStructure.clear();
      structureElements.clear();
      for (const row of indexed) fileByStructure.set(row.structureId, String(row.candidate.fileId));
      for (const [structureId, symbols] of elements) structureElements.set(structureId, symbols);
      const formulas = [...new Set(choices.map(item => item.formula))].sort();
      el('formula').replaceChildren(new Option('All formulas', ''), ...formulas.map(f => new Option(f, f)));
      el('formula').disabled = false;
      el('wtb').disabled = false;
      renderMethodCatalogue();
      filterStructures();
      return true;
    } catch (error) { if (!ctx || ctx.valid()) status(error.message || 'Catalogue unavailable.'); return false; }
  }
  async function selectSavedStudy(entry) {
    if (entry?.status !== 'integrity-checked-untrusted' || !entry.record?.selection) return;
    const { structureId, millerIndices } = entry.record.selection;
    if (typeof structureId !== 'string' || !Array.isArray(millerIndices) || millerIndices.length !== 3 ||
        millerIndices.some(value => !Number.isSafeInteger(value))) return;
    const current = host.current();
    if (!choices.length && !(await load())) return;
    if (host.current() !== current || !choices.some(choice => choice.structureId === structureId)) {
      status('Saved selection is unavailable in the current catalogue.'); return;
    }
    el('formula').value = ''; el('wtb').value = ''; el('record-query').value = '';
    filterStructures();
    const select = el('structure');
    if (![...select.options].some(option => option.value === structureId)) {
      status('Saved selection is unavailable in the current catalogue.'); return;
    }
    select.value = structureId;
    select.dispatchEvent(new Event('input'));
    ['h','k','l'].forEach((part, index) => {
      el(part).value = String(millerIndices[index]);
      el(part).dispatchEvent(new Event('input'));
    });
    status('Saved selection filled from untrusted history. Check applicability and run explicitly against the current catalogue.');
  }
  async function checkSelection() {
    clear();
    const structureId = el('structure').value;
    const indices = ['h','k','l'].map(part => el(part).valueAsNumber);
    if (!structureId || indices.some(n => !Number.isSafeInteger(n))) { status('Select a structure and enter integer indices.'); return; }
    let ctx;
    try {
      ctx = capture(); status('Checking source and operator applicability…');
      const catalogue = await host.openCatalogue();
      if (!ctx.valid()) return;
      const preview = await projectVerifiedRetainedGeometry(catalogue, { structureIds: [structureId], millerIndices: indices }, ctx.signal);
      if (!ctx.valid()) return;
      const entry = preview.entries[0];
      if (entry.status !== 'projected') { status(entry.reason || entry.status); return; }
      checkPack(ctx.current, entry.source.pack);
      prepared = { current: ctx.current, rev: ctx.rev, structureId, indices, binding: entry.bindingSHA256 };
      el('preview').textContent = JSON.stringify(entry, null, 2);
      el('run').disabled = false;
      status('Source and method input are eligible. Run explicitly.');
    } catch (error) { if (!ctx || ctx.valid()) status(error.code || error.message || 'Operation unavailable.'); }
  }
  async function run() {
    const selection = prepared;
    if (!selection || host.current() !== selection.current ||
        selection.current && selection.current.state.project.revision !== selection.rev) return;
    const { structureId, indices } = selection;
    clear();
    let ctx;
    try {
      ctx = capture(); status('Calculating reciprocal-plane geometry…');
      const catalogue = await host.openCatalogue();
      if (!ctx.valid()) return;
      const result = await runRetainedPlaneStudy(catalogue, { structureId, millerIndices: indices }, ctx.signal);
      if (!ctx.valid() || el('structure').value !== structureId) return;
      const node = result.result.outputs[0], plane = node.artifact.value.plane;
      const projection = result.result.inputs.projection, source = projection.source;
      if (projection.bindingSHA256 !== selection.binding) throw Error('Source selection changed.');
      el('preview').textContent = JSON.stringify(projection, null, 2);
      prepared = selection; el('run').disabled = false;
      status(source.structureId + ' · ' + result.method + ' · ' + plane.dSpacingAngstrom + ' Å · inverse-angstrom, no 2π');
      el('result').textContent = JSON.stringify(result, null, 2);
      displayed = { result, current: ctx.current, rev: ctx.rev, token: ctx.token };
      compareSaved();
      el('save').disabled = !ctx.current;
    } catch (error) { if (!ctx || ctx.valid()) status(error.code || error.message || 'Operation unavailable.'); }
  }
  const changed = () => {
    clear();
    for (const row of coverage) delete row.historyComparison;
    listCoverage();
    el('inspect-cell').disabled = !el('structure').value;
    status('Selection changed. Run explicitly.'); };
  async function save() {
    const shown = displayed;
    if (!shown?.current) return;
    const selected = () => displayed === shown && generation === shown.token &&
      host.current() === shown.current && shown.current.state.project.revision === shown.rev;
    el('save').disabled = true;
    try {
      const saved = await saveRetainedPlaneStudy(shown.current, shown.result, shown.current.state.project.id, shown.rev, selected);
      if (host.current() === shown.current) { host.changed(shown.current); status('Retained study saved · ' + saved.sha256); }
    } catch (error) { if (selected()) { el('save').disabled = false; status(error.code || error.message || 'Save unavailable.'); } }
  }
  async function readRecords() {
    const current = host.current();
    try {
      if (!current) return;
      const rev = current.state.project.revision;
      const read = await inspectRetainedPlaneRecords(current.document.authoredRecords);
      if (host.current() !== current || current.state.project.revision !== rev) return;
      studies = read.entries;
      el('records').textContent = JSON.stringify(read, null, 2);
      const saved = el('saved-studies');
      saved.replaceChildren();
      studies.forEach((entry, index) => {
        if (entry.status !== 'integrity-checked-untrusted') return;
        const record = entry.record, button = document.createElement('button');
        button.type = 'button'; button.dataset.part = 'select-saved-study';
        button.dataset.recordHash = record.sha256;
        button.textContent = 'Select saved ' + record.selection.structureId.split(':').at(-2) +
          ' [' + record.selection.millerIndices.join(', ') + '] · ' + record.sha256.slice(0, 12);
        button.addEventListener('click', () => { void selectSavedStudy(studies?.[index]); });
        saved.append(button);
      });
      compareSaved();
    } catch (error) { status(error.code || error.message || 'Read unavailable.'); }
  }
  async function exportPackage() {
    const current = host.current();
    try {
      if (!current) return;
      const rev = current.state.project.revision;
      const selected = () => host.current() === current && current.state.project.revision === rev;
      const text = await exportRetainedPlaneProject(current, current.state.project.id, rev, selected);
      if (selected()) { el('package').value = text; resetInspection(); }
    } catch (error) { status(error.code || error.message || 'Export unavailable.'); }
  }
  async function inspectPackage() {
    resetInspection();
    const text = el('package').value;
    if (!text.trim()) return;
    const request = inspection = new AbortController();
    el('inspect').disabled = true;
    el('inspection-status').textContent = 'Checking package integrity…';
    try {
      const read = await inspectRetainedPlanePackage(text, request.signal);
      if (request.signal.aborted || el('package').value !== text) return;
      const dependencies = read.dependencyLedger.dependencies;
      const references = dependencies.filter(item => item.availability === 'reference-only').length;
      const unresolved = dependencies.filter(item => item.kind === 'license' && item.rightsStatus === 'unresolved').length;
      const checked = read.evidence.entries.filter(item => item.status === 'integrity-checked-untrusted').length;
      const disclosure = read.disclosure;
      const missing = disclosure.content.filter(entry => entry.required && entry.availability !== 'included');
      el('inspection-status').textContent = [
        'Revision ' + read.revision, 'Saved revisions: ' + disclosure.revisionCount,
        'Plane records checked: ' + checked + ' of ' + read.evidence.entries.length,
        'Other authored records: ' + disclosure.otherRecords,
        'Package: ' + disclosure.completeness, 'Dependency inventory: ' + disclosure.inventory,
        'Required entries missing: ' + missing.length,
        'Session log: ' + (disclosure.content.find(item => item.id === 'entry:events')?.availability ?? 'undeclared'),
        'References only: ' + references, 'Unresolved licenses: ' + unresolved,
        'Untrusted evidence. No project imported or study executed.'
      ].join(' · ');
      el('inspection').textContent = JSON.stringify(read, null, 2);
      if (checked && checked === read.evidence.entries.length && typeof host.prepareRestore === 'function') {
        reviewedText = text;
        el('prepare-restore').disabled = false;
      }
    } catch (error) {
      if (request.signal.aborted || el('package').value !== text) return;
      const code = ['VALIDATION_FAILED', 'INTEGRITY_MISMATCH', 'RESOURCE_LIMIT', 'REFERENCE_UNRESOLVED']
        .includes(error?.code) ? error.code : 'INVALID_PACKAGE';
      el('inspection-status').textContent = 'Package rejected. No evidence opened.';
      el('inspection').textContent = code;
    } finally {
      if (inspection === request) { inspection = undefined; el('inspect').disabled = false; }
    }
  }
  for (const part of ['structure','h','k','l']) el(part).addEventListener('input', changed);
  el('structure').addEventListener('input', describeElectronicSource);
  for (const name of ['h','k','l']) el(name).addEventListener('input', resetCoverage);
  el('screen').addEventListener('click', screenPlane);
  el('compare').addEventListener('click', comparePlanes);
  el('retain-comparison').addEventListener('click', retainComparisonHistory);
  el('restore-comparison').addEventListener('click', inspectComparisonHistory);
  el('forget-comparison').addEventListener('click', forgetComparisonHistory);
  el('export-comparison').addEventListener('click', exportComparisonRows);
  el('structure').addEventListener('input', stopComparison);
  el('eligible-only').addEventListener('change', listCoverage);
  el('formula').addEventListener('input', filterStructures);
  el('wtb').addEventListener('input', filterStructures);
  el('record-query').addEventListener('input', filterStructures);
  el('inspect-cell').addEventListener('click', inspectCell);
  el('inspect-eligibility').addEventListener('click', inspectEligibility);
  el('export-eligibility').addEventListener('click', exportEligibility);
  el('eligibility-inputs').addEventListener('input', eligibilityInputsChanged);
  el('load').addEventListener('click', load);
  el('check').addEventListener('click', checkSelection);
  el('run').addEventListener('click', run);
  el('save').addEventListener('click', save);
  el('read').addEventListener('click', readRecords);
  el('export').addEventListener('click', exportPackage);
  el('inspect').addEventListener('click', inspectPackage);
  el('prepare-restore').addEventListener('click', () => {
    if (!reviewedText || reviewedText !== el('package').value) { resetInspection(); return; }
    if (!host.prepareRestore(reviewedText)) {
      el('inspection-status').textContent = 'Finish the current restore or clear the text in the restore panel first.';
      return;
    }
    el('package').value = '';
    resetInspection();
  });
  el('package').addEventListener('input', resetInspection);
  el('clear-package').addEventListener('click', () => { el('package').value = ''; resetInspection(); });
  el('cancel').addEventListener('click', () => { stopComparison(); clear(); status('Operation cancelled.'); });
  projectChanged();
  return { projectChanged, dispose() { clear(); el('package').value = ''; resetInspection(); } };
}
