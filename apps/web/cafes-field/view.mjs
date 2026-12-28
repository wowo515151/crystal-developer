import { listBrowserCafesFields, inspectBrowserCafesField, listBrowserCafesOrbitalLevels,
  buildBrowserCafesCatalogueParityPlan } from '../../../packages/data/src/cafes-browser-catalogue.mjs';
import { reduceCafesParityReceipts } from '../../../packages/data/src/cafes-parity-reduction.mjs';
import { matchCafesFields, matchCafesText } from '../../../packages/data/src/cafes-catalogue-selection.mjs';

/** Standalone inspection, with optional host-owned project retention. */
export function mountCafesField(root, project = null) {
  root.setAttribute('data-independent-chain-view', '');
  root.innerHTML = `<h2>CAFES stored fields</h2>
    <p>Source RHF orbitals and CCSD density from Li and Sun, <a href="https://doi.org/10.5281/zenodo.23068308">CAFES-QM9</a> (CC BY 4.0). Display sampling has no independent scientific qualification.</p>
    <button data-part="load">Load provisioned catalogue</button>
    <label>Formula or sample ID <input type="search" data-part="filter" maxlength="64" disabled></label>
    <label><input type="checkbox" data-part="compatible" disabled> Only samples supporting the chosen field and index</label>
    <p data-part="coverage" role="status"></p>
    <button type="button" data-part="parity-plan" disabled>Review 100-record parity coverage</button>
    <p data-part="parity-status" role="status">Field comparison has not run.</p>
    <label>Source sample <select data-part="sample"></select></label>
    <label>Field <select data-part="field"><option value="rhf-mo">RHF MO</option><option value="ccsd-density">CCSD density</option></select></label>
    <label>Source MO index <input data-part="mo" type="number" min="1" value="1"></label>
    <button type="button" data-part="levels" disabled>Browse orbital energies</button>
    <fieldset data-part="level-panel" hidden>
      <legend data-part="level-caption"></legend>
      <label>Source occupation group <select data-part="frontier-group"><option value="all">All supplied orbitals</option></select></label>
      <label>Orbital · energy in Hartree · occupation
        <select data-part="level-options" size="7"></select>
      </label>
      <button type="button" data-part="choose-level">Use selected orbital</button>
      <p data-part="frontier-note">Stored RHF values in source order. The energy zero and orbital spin labels are unspecified.</p>
    </fieldset>
    <label>Grid indices <input data-part="indices" value="0,1" maxlength="250"></label>
    <button data-part="inspect">Inspect field</button><button data-part="cancel" disabled>Cancel</button>
    <p data-part="status" role="status">Load the catalogue to begin.</p>
    <section data-part="observation" aria-label="Stored field samples" hidden>
      <h3 data-part="identity"></h3>
      <p data-part="method"></p>
      <table><caption data-part="quantity"></caption>
        <thead><tr><th scope="col">Grid index</th><th scope="col">Sample value</th>
          <th scope="col">Grid (i, j, k)</th><th scope="col">Position (x, y, z) in Å</th></tr></thead>
        <tbody data-part="values"></tbody>
      </table>
    </section>
    <details><summary>Observation or package JSON</summary><pre data-part="result"></pre></details>
    ${project ? `<fieldset><legend>Project study</legend>
      <button data-part="save" disabled>Save displayed observation to project</button>
      <button data-part="saved">List saved observations</button>
      <label>Saved observation <select data-part="selection"></select></label>
      <button data-part="open" disabled>Inspect saved observation</button>
      <button data-part="export">Export project package</button>
      <p>Packages include revision history and may contain private inputs. Review the full package before sharing.</p>
      <section data-part="separate-export" hidden>
        <label>Current project export <textarea data-part="generated" readonly rows="4" spellcheck="false" autocomplete="off"></textarea></label>
        <button data-part="inspect-generated">Inspect current export without execution</button>
      </section>
      <label>Research package JSON <textarea data-part="package" rows="4" maxlength="2097152"></textarea></label>
      <button data-part="reopen">Inspect package without execution</button>
      <section data-part="review" hidden aria-label="Project package contents">
        <h3>Before sharing this package</h3>
        <p data-part="history"></p>
        <p data-part="completeness"></p>
        <p data-part="attribution"></p>
      </section>
    </fieldset>` : ''}`;
  const el = name => root.querySelector('[data-part="' + name + '"]');
  let rows = [], levelRows = [], frontierGroups = null, epoch = 0, controller = null, disposed = false, live = null, snapshot = null, saved = [], saving = false;
  let owner, ownerRevision, exportedText;
  const current = token => !disposed && token === epoch;
  const status = text => { el('status').textContent = text; };
  function explainFailure(error, loading) {
    const item = loading ? 'retained catalogue' : 'selected field';
    switch (error?.reason) {
      case 'ACCESS': return 'Access denied for the ' + item + '. Check host permissions.';
      case 'MISSING': return loading ? 'Catalogue files are missing from this build.' : 'Selected field assets unavailable.';
      case 'SERVICE': return 'Host error while retrieving the ' + item + '.';
      case 'CONNECTION': return 'Connection interrupted or blocked while retrieving the ' + item + '.';
      case 'DIGEST': return 'Integrity check failed for the ' + item + '.';
      case 'PARSE': return 'Catalogue metadata could not be parsed.';
      case 'LICENSE': return 'The retained catalogue license does not match the reviewed terms.';
      case 'DECOMPRESSION': return 'This browser lacks the required gzip reader.';
      default:
        if (error?.code === 'VALIDATION_FAILED') return 'Check the field, orbital number and grid indices.';
        if (error?.code === 'DATA_CORRUPT') return 'The ' + item + ' failed content validation.';
        if (error?.code === 'COVERAGE_UNAVAILABLE') return 'Selected field assets unavailable.';
        return loading ? 'Provisioned CAFES catalogue unavailable.' : 'Field evaluation failed.';
    }
  }
  const show = value => { el('result').textContent = JSON.stringify(value, null, 2); };
  function displayField(value, saved = false) {
    const mo = value.field === 'rhf-mo';
    el('identity').textContent = value.sampleId + ' · ' + (mo ? 'RHF MO ' + value.sourceOrbitalIndex : 'CCSD density');
    el('method').textContent = (saved ? 'Saved, untrusted observation. ' : 'Current display samples. ') +
      value.method + ' · ' + value.basis + ' · ' + value.dimensions.join(' × ') + ' grid · ' +
      (mo ? 'Orbital phase is arbitrary. These signed values are amplitudes.'
        : 'This is the stored molecular density summed over spins.');
    el('quantity').textContent = (mo ? 'Orbital amplitude' : 'Electron density') + ' (' + value.units + ')';
    // Stored-QH9 writes the CUBE array with the third axis varying fastest.
    const [,ny,nz] = value.dimensions;
    for (const { index, value: sample } of value.samples) {
      const row = el('values').insertRow();
      const header = document.createElement('th');
      header.scope = 'row';
      header.textContent = String(index);
      row.append(header);
      row.insertCell().textContent = String(sample);
      const ijk = [Math.floor(index / (ny * nz)), Math.floor(index / nz) % ny, index % nz];
      row.insertCell().textContent = ijk.join(', ');
      const point = value.origin.map((origin, component) => origin +
        ijk.reduce((sum, step, axis) => sum + step * value.axes[axis][component], 0));
      row.insertCell().textContent = point.map(x => Number.isFinite(x) ? x.toFixed(6) : 'unavailable').join(', ');
    }
    el('observation').hidden = false;
    show(value);
  }
  function controls() {
    if (!project) return;
    el('save').disabled = saving || !live || !snapshot;
    for (const name of ['load','sample','field','mo','indices','inspect','cancel','saved','selection','open','export','package','reopen'])
      el(name).disabled = saving;
    if (!saving) el('cancel').disabled = !controller;
    if (!saving) el('open').disabled = !saved.length;
    if (!saving) el('selection').disabled = !saved.length;
    updateIndex();
  }
  function invalidate() {
    epoch++; controller?.abort(); controller = null; live = null; snapshot = null;
    el('level-panel').hidden = true;
    el('level-options').replaceChildren();
    el('frontier-group').replaceChildren(new Option('All supplied orbitals','all'));
    el('frontier-group').value = 'all';
    el('frontier-note').textContent = 'Stored RHF values in source order. The energy zero and orbital spin labels are unspecified.';
    levelRows = []; frontierGroups = null;
    el('level-caption').textContent = '';
    el('result').textContent = ''; el('cancel').disabled = true;
    el('observation').hidden = true;
    for (const name of ['identity','method','quantity','values']) el(name).replaceChildren();
    if (project) el('save').disabled = true;
    if (project) {
      el('review').hidden = true;
      for (const part of ['history','completeness','attribution']) el(part).replaceChildren();
    }
  }
  function clearSavedChoices() {
    saved = [];
    el('selection').replaceChildren();
    el('selection').disabled = el('open').disabled = true;
  }
  function clearGenerated() {
    el('generated').value = '';
    el('separate-export').hidden = true;
  }
  function projectChanged(session) {
    if (!project || disposed) return;
    const revision = session?.state.project.revision;
    if (owner === session && revision === ownerRevision) return;
    const sameSession = owner === session;
    owner = session;
    ownerRevision = revision;
    clearSavedChoices();
    clearGenerated();
    if (exportedText !== undefined && el('package').value === exportedText) el('package').value = '';
    exportedText = undefined;
    // The save callback publishes its committed revision before the promise resolves.
    if (sameSession && saving && snapshot?.session === session && revision === snapshot.revision + 1) return;
    invalidate();
    controls();
    status('Project changed. Inspect the field or list the current observations again.');
  }
  function updateIndex() {
    const row = rows.find(r => r.sampleId === el('sample').value);
    el('mo').disabled = saving || el('field').value !== 'rhf-mo';
    el('levels').disabled = el('mo').disabled || !row;
    el('mo').max = String(row?.rhfMoCount ?? 256);
    el('filter').disabled = el('compatible').disabled = saving || !rows.length;
    el('inspect').disabled = saving || !row || !eligible(row);
  }
  function eligible(row) {
    if (el('field').value === 'ccsd-density') return row.density === true;
    const index = el('mo').valueAsNumber;
    return Number.isSafeInteger(index) && index >= 1 && index <= row.rhfMoCount;
  }
  function listMatches() {
    const text = el('filter').value;
    const previous = el('sample').value;
    const field = el('field').value, index = el('mo').valueAsNumber;
    const invalid = field === 'rhf-mo' && (!Number.isSafeInteger(index) || index < 1 || index > 256);
    const { matches, compatible } = invalid ? { matches: matchCafesText(rows, text), compatible: [] }
      : matchCafesFields(rows, field === 'rhf-mo' ? { text, field, index } : { text, field });
    const visible = el('compatible').checked ? compatible : matches;
    el('sample').replaceChildren(...visible.map(row =>
      new Option(row.sampleId + ' · ' + row.formula + ' · ' + row.rhfMoCount + ' MOs', row.sampleId)));
    if (visible.some(row => row.sampleId === previous)) el('sample').value = previous;
    updateIndex();
    el('coverage').textContent = visible.length + ' of ' + rows.length + ' retained samples shown. ' +
      compatible.length + ' of ' + matches.length + ' matches support this selection. ' +
      'Payload availability is checked on inspection.';
  }
  for (const name of ['sample', 'field', 'mo', 'indices', 'filter', 'compatible']) el(name).oninput = el(name).onchange = () => {
    invalidate();
    if (rows.length && name !== 'indices' && name !== 'sample') listMatches();
    else updateIndex();
    status(!el('sample').value ? 'No sample selected. Check your filter or load the catalogue.'
      : el('inspect').disabled ? 'Choose another sample or change the MO index.' : 'Selection changed. Inspect explicitly.');
  };
  updateIndex();
  el('cancel').onclick = () => { if (saving) return; invalidate(); status('Inspection cancelled.'); };
  el('parity-plan').onclick = async () => {
    if (saving) return;
    const token = epoch, abort = new AbortController();
    el('parity-plan').disabled = true;
    el('parity-status').textContent = 'Checking source metadata only; no field values are evaluated.';
    try {
      const summary = reduceCafesParityReceipts(await buildBrowserCafesCatalogueParityPlan(abort.signal), {});
      if (!current(token)) return;
      el('parity-status').textContent = summary.recordCount + ' records; ' + summary.plannedSelections +
        ' planned channels. Field evaluations: 0. Scientific qualification: withheld.';
      show(summary);
    } catch {
      if (current(token)) el('parity-status').textContent = 'Parity source metadata unavailable; missing records remain counted.';
    } finally { if (current(token)) el('parity-plan').disabled = false; }
  };
  el('levels').onclick = async () => {
    if (saving || el('levels').disabled) return;
    invalidate();
    const token = epoch, sampleId = el('sample').value;
    controller = new AbortController();
    el('cancel').disabled = false;
    status('Reading the selected frame’s orbital energies…');
    try {
      const table = await listBrowserCafesOrbitalLevels(sampleId,controller.signal);
      if (!current(token) || el('sample').value !== table.sampleId || el('field').value !== 'rhf-mo') return;
      levelRows = table.rows;
      frontierGroups = table.frontierGroups;
      const menu = el('level-options');
      const fillLevels = selectedRows => menu.replaceChildren(...selectedRows.map(row =>
        new Option([row.index,row.energyHartree ?? 'unknown',row.occupation ?? 'unknown'].join(' · '),String(row.index))));
      fillLevels(levelRows);
      const groups = el('frontier-group');
      groups.replaceChildren(new Option('All supplied orbitals','all'));
      if (table.frontierGroups.status === 'available') {
        groups.add(new Option('Occupied frontier · MO '+table.frontierGroups.occupied.indices.join(', '),'occupied'));
        groups.add(new Option('Empty frontier · MO '+table.frontierGroups.empty.indices.join(', '),'empty'));
        el('frontier-note').textContent = 'Frontier ties include every source index within '+table.frontierGroups.tolerance+
          ' Hartree. Energy zero and orbital spin labels are unspecified. Select a group to inspect its members; rendering still takes one MO at a time.';
      } else {
        el('frontier-note').textContent = 'Frontier groups withheld: '+table.frontierGroups.reasons.join(', ')+
          '. Stored source rows remain available. No spin label is inferred.';
      }
      groups.value = 'all';
      menu.selectedIndex = eligible(rows.find(row => row.sampleId === sampleId)) ? el('mo').valueAsNumber-1 : 0;
      el('level-caption').textContent = sampleId + ' · ' + table.rows.length + ' orbitals';
      el('level-panel').hidden = false;
      status('Choose a row, then use the selected orbital to set the field index.');
    } catch (error) {
      if (current(token)) status(explainFailure(error,false));
    } finally {
      if (current(token)) { controller = null; el('cancel').disabled = true; }
    }
  };
  el('frontier-group').onchange = () => {
    const selected = el('frontier-group').value;
    const ids = selected === 'occupied' ? frontierGroups?.occupied?.indices : selected === 'empty' ? frontierGroups?.empty?.indices : null;
    const visible = ids ? levelRows.filter(row => ids.includes(row.index)) : levelRows;
    el('level-options').replaceChildren(...visible.map(row => new Option(
      [row.index,row.energyHartree ?? 'unknown',row.occupation ?? 'unknown'].join(' · '),String(row.index))));
    if (visible.length) el('level-options').selectedIndex = 0;
  };
  el('choose-level').onclick = () => {
    if (saving || el('level-panel').hidden || !el('level-options').value) return;
    el('mo').value = el('level-options').value;
    el('mo').dispatchEvent(new Event('input'));
    el('inspect').focus();
  };
  el('load').onclick = async () => {
    if (saving) return;
    invalidate(); const token = epoch; controller = new AbortController(); el('cancel').disabled = false;
    try {
      const list = await listBrowserCafesFields(controller.signal);
      if (!current(token)) return;
      rows = list;
      el('parity-plan').disabled = false;
      listMatches(); status('Catalogue listed. Field assets are checked on inspection.');
    } catch (error) {
      if (current(token)) {
        rows = [];
        el('parity-plan').disabled = true;
        el('sample').replaceChildren();
        el('coverage').textContent = '';
        updateIndex();
        status(explainFailure(error, true));
      }
    }
    finally { if (current(token)) { controller = null; el('cancel').disabled = true; } }
  };
  el('inspect').onclick = async () => {
    if (saving) return;
    invalidate(); const token = epoch; controller = new AbortController(); el('cancel').disabled = false;
    const sampleId = el('sample').value, field = el('field').value;
    const parts = el('indices').value.split(',').map(s => s.trim());
    if (!rows.some(r => r.sampleId === sampleId) || !parts.length || parts.length > 32
      || parts.some(s => !/^\d+$/.test(s) || Number(s) >= 35000) || new Set(parts.map(Number)).size !== parts.length) {
      status('Select a sample and enter 1–32 distinct grid indices.'); controller = null; el('cancel').disabled = true; return;
    }
    const selection = { sampleId, field, indices: parts.map(Number), ...(field === 'rhf-mo' ? { index: Number(el('mo').value) } : {}) };
    try {
      let captured = null;
      if (project) { try { captured = project.capture(); } catch { /* Inspection remains available without a project. */ } }
      const result = await (project ? project.inspect(selection, controller.signal) : inspectBrowserCafesField(selection, controller.signal));
      if (!current(token)) return;
      live = result; snapshot = captured; displayField(result); controls();
      status('Derived display samples · ' + result.units + ' · CC BY 4.0.' + (project && !snapshot ? ' Open a project to save a new inspection.' : ''));
    } catch (error) {
      if (current(token)) status(explainFailure(error, false));
    } finally { if (current(token)) { controller = null; el('cancel').disabled = true; } }
  };
  if (project) {
    el('save').onclick = async () => {
      if (saving || !live || !snapshot) return;
      const token = epoch, value = live, captured = snapshot;
      saving = true; controls();
      try {
        const result = await project.save(value, captured, () => current(token) && live === value);
        if (current(token)) { snapshot = null; status('Displayed observation saved · revision ' + result.revision + ' · ' + result.accepted + '.'); }
      } catch { if (current(token)) { snapshot = null; status('Save unavailable. Reinspect in the active project.'); } }
      finally { saving = false; if (!disposed) controls(); }
    };
    el('saved').onclick = async () => {
      invalidate(); clearSavedChoices(); const token = epoch;
      try {
        const read = await project.list(); if (!current(token)) return;
        saved = read.entries.filter(row => row.status === 'integrity-checked-untrusted');
        el('selection').replaceChildren(...saved.map((row, i) => {
          const option = document.createElement('option'); option.value = String(i);
          option.textContent = row.record.selection.sampleId + ' · ' + row.record.sha256; return option;
        }));
        status(saved.length + ' saved untrusted observations · ' + (read.entries.length - saved.length) + ' invalid.'); controls();
      } catch { if (current(token)) status('Open a project to inspect saved observations.'); }
    };
    el('open').onclick = () => {
      const row = saved[Number(el('selection').value)]; if (!row) return;
      invalidate(); displayField(row.record.observation, true);
      status('Saved observation inspected as untrusted data. No evaluation was run.'); controls();
    };
    el('export').onclick = async () => {
      invalidate(); const token = epoch;
      clearGenerated();
      try {
        const text = await project.exportPackage();
        if (!current(token)) return;
        if (el('package').value && el('package').value !== exportedText) {
          el('generated').value = text;
          el('separate-export').hidden = false;
          status('Export ready in a separate box. Your draft is preserved.');
          return;
        }
        el('package').value = text;
        exportedText = text;
        status('Project package exported to text.');
      }
      catch { if (current(token)) status('Project package unavailable.'); }
    };
    async function inspectText(input) {
      invalidate(); const token = epoch, text = input.value;
      try {
        const opened = await project.inspectPackage(text); if (!current(token) || text !== input.value) return;
        const r = opened.review;
        el('history').textContent = 'Project ' + opened.projectId + ' · ' + r.revisionCount + ' revisions. ' +
          'Latest revision: ' + r.fieldRecords + ' field records across ' + r.distinctFrames +
          ' frames, ' + r.invalidRecords + ' invalid fields and ' + r.otherAuthoredRecords + ' other authored records.';
        el('completeness').textContent = 'Package: ' + r.completeness + ' · Dependency inventory: ' + r.inventory +
          ' · Required gaps: ' + r.requiredGaps.length + ' · External field payloads: ' + r.externalFieldPayloads +
          '. The saved field records omit payloads and runtime. Review all revisions before sharing.';
        const credit = r.fieldAttribution;
        el('attribution').textContent = credit ? credit.creators.join(' and ') + ', ' + credit.title + '. DOI ' +
          credit.doi + ' · ' + credit.license + ' · ' + credit.licenseURL + ' · ' + credit.changes
          : 'No integrity-checked CAFES attribution is available.';
        el('review').hidden = false;
        clearSavedChoices(); show(opened); status('Package inspected as untrusted data. No evaluation was run.');
      } catch { if (current(token)) status('Package rejected.'); }
    };
    el('reopen').onclick = () => inspectText(el('package'));
    el('inspect-generated').onclick = () => inspectText(el('generated'));
    el('package').oninput = () => { exportedText = undefined; invalidate(); status('Package changed. Inspect explicitly.'); };
    controls();
  }
  return { projectChanged, dispose() { invalidate(); disposed = true; for (const node of root.querySelectorAll('[data-part]'))
    node.onclick = node.onchange = node.oninput = null; } };
}
