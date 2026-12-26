const root = document.getElementById('retained-plane-panel');
const el = p => root.querySelector('[data-part="' + p + '"]');
// Persistence may reorder object keys. Preserve exact array order and values.
const comparable = value => JSON.stringify(value, (_, item) =>
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const wait = async f => {
  const deadline = Date.now() + 40000;
  while (!f()) { if (Date.now() > deadline) throw Error('TIMEOUT'); await new Promise(r => setTimeout(r, 20)); }
};
const exporterCodes = new Set(['EXPORT_TIMEOUT','EXPORT_STATUS_CHANGED','EXPORT_VALIDATION_FAILED',
  'EXPORT_RESOURCE_LIMIT','EXPORT_INTEGRITY_MISMATCH','EXPORT_REFERENCE_UNRESOLVED']);
let phase = 'project';
async function report(value) {
  const body = JSON.stringify(value);
  if (body.length >= 131072) throw Error('RESULT_LIMIT');
  await fetch('/__plane-result', { method: 'POST', headers: { 'content-type': 'application/json',
    'x-fixture-nonce': new URL(location.href).searchParams.get('nonce') }, body });
}
async function inspectInFreshProfile(restoreRequested) {
  phase = 'transfer';
  const noProject = () => document.getElementById('project-id').value === '' && el('project-controls').hidden &&
    el('save').disabled && !el('result').textContent && !el('records').textContent;
  if (!noProject() || el('package').value || !el('inspect').disabled) throw Error('PROJECT_PRESENT');
  const response = await fetch('/__plane-transfer', { headers: {
    'x-fixture-nonce': new URL(location.href).searchParams.get('nonce') }, cache: 'no-store' });
  if (!response.ok) throw Error('TRANSFER');
  const text = await response.text();
  const paste = value => {
    el('package').value = value;
    el('package').dispatchEvent(new Event('input'));
    if (el('inspection').textContent || el('inspection-status').textContent) throw Error('STALE');
    el('inspect').click();
  };
  phase = 'isolated-inspection';
  paste(text);
  await wait(() => !!el('inspection').textContent);
  const inspected = JSON.parse(el('inspection').textContent);
  if (!el('inspection-status').textContent.includes('Package: incomplete') ||
      !el('inspection-status').textContent.includes('Dependency inventory: unknown') ||
      !el('inspection-status').textContent.includes('Session log: unavailable')) throw Error('GAPS');
  if (!noProject() || !el('inspection-status').textContent.includes('References only: 1') ||
      !el('inspection-status').textContent.includes('Unresolved licenses: 1')) throw Error('DECLARATIONS');
  phase = 'isolated-tamper';
  const modified = text.replace('retained-jarvis-plane-study@1', 'retained-jarvis-plane-study@2');
  if (modified === text) throw Error('TAMPER_FIXTURE');
  paste(modified);
  await wait(() => !!el('inspection').textContent);
  if (el('inspection').textContent !== 'INTEGRITY_MISMATCH' || !noProject()) throw Error('TAMPER');
  phase = 'isolated-clear';
  paste(text);
  el('clear-package').click();
  await new Promise(resolve => setTimeout(resolve, 100));
  if (el('package').value || el('inspection').textContent || el('inspection-status').textContent ||
      !el('inspect').disabled || !noProject()) throw Error('CLEAR');
  if (!restoreRequested) {
    await report({ ok: true, inspected, projectless: true, rejectedModification: true, cleared: true });
    return;
  }
  phase = 'prepare';
  const part = name => document.querySelector('#project-restore-panel [data-part="' + name + '"]');
  paste(text);
  await wait(() => !el('prepare-restore').disabled);
  const edit = value => { part('text').value = value; part('text').dispatchEvent(new Event('input')); };
  edit('{}');
  el('prepare-restore').click();
  if (part('text').value !== '{}' || !part('restore').disabled || !noProject()) throw Error('OVERWRITE');
  edit('');
  el('prepare-restore').click();
  await wait(() => !part('inspect').disabled);
  const checked = JSON.parse(part('status').textContent);
  if (part('restore').disabled || !part('open').disabled || part('text').value !== text || el('package').value ||
      checked.originalProjectId !== inspected.projectId || checked.packageSHA256 !== inspected.packageSHA256 ||
      checked.executed !== false || checked.replayPerformed !== false || !noProject()) throw Error('STAGE');
  phase = 'restore';
  part('restore').click();
  await wait(() => !part('inspect').disabled);
  const restored = JSON.parse(part('status').textContent);
  if (!noProject() || part('open').disabled || restored.projectId === inspected.projectId ||
      restored.durability !== 'indexeddb' || restored.importedInert !== true || restored.executed !== false ||
      restored.replayPerformed !== false || restored.scientificQualification !== 'not-assessed' ||
      !restored.replayBlockers.includes('DEPENDENCY_UNAVAILABLE')) throw Error('RESTORE');
  phase = 'dependencies';
  for (const item of inspected.dependencyLedger.dependencies) {
    if (!restored.missingDependencies.some(d => d.id === item.id && d.version === item.version &&
        d.kind === item.kind && d.availability === item.availability && d.sha256 === item.sha256 &&
        d.bytes === item.bytes && (d.rightsStatus ?? null) === item.rightsStatus &&
        (d.unavailableReason ?? null) === item.unavailableReason)) throw Error('LEDGER');
  }
  // Pass only the new ID and the expected hashes across navigation.
  sessionStorage.setItem('plane-restore', JSON.stringify({ target: restored.projectId,
    savedRevision: restored.revision, digest: inspected.packageSHA256,
    sourceId: inspected.projectId, owner: inspected.evidence.entries[0].record.projectId,
    recordHash: inspected.evidence.entries[0].record.sha256 }));
  history.replaceState(null, '', '#restart');
  location.reload();
}
async function reopenInertStudy() {
  phase = 'restart';
  const binding = JSON.parse(sessionStorage.getItem('plane-restore'));
  sessionStorage.removeItem('plane-restore');
  if (!binding || !el('project-controls').hidden || el('package').value || el('result').textContent ||
      document.getElementById('project-id').value || document.querySelector('#project-restore-panel textarea').value)
    throw Error('ACTIVE');
  document.getElementById('project-id').value = binding.target;
  document.getElementById('open').click();
  await wait(() => document.getElementById('project-state').textContent.startsWith(binding.target + ' ') &&
    document.getElementById('status').textContent === 'Completed.');
  phase = 'imported-record';
  el('read').click();
  await wait(() => !!el('records').textContent);
  const evidence = JSON.parse(el('records').textContent);
  if (evidence.entries.length !== 2 || evidence.entries[0].record.sha256 !== binding.recordHash ||
      evidence.entries[0].record.projectId !== binding.owner || el('result').textContent ||
      !el('save').disabled || !el('run').disabled) throw Error('RECORD');
  phase = 'restored-select';
  const savedSelection = [...document.querySelectorAll('[data-part="select-saved-study"]')]
    .find(button => button.dataset.recordHash === binding.recordHash);
  if (!savedSelection) throw Error('SAVED_SELECTOR_MISSING');
  savedSelection.click();
  await wait(() => el('structure').value === evidence.entries[0].record.selection.structureId &&
    ['h','k','l'].map(part => el(part).value).join(',') === evidence.entries[0].record.selection.millerIndices.join(','));
  if (el('result').textContent || !el('run').disabled) throw Error('SELECT_RAN_AUTOMATICALLY');
  el('check').click(); await wait(() => !el('run').disabled && !!el('preview').textContent);
  if (el('result').textContent) throw Error('CHECK_RAN_AUTOMATICALLY');
  el('run').click(); await wait(() => !!el('result').textContent);
  const current = JSON.parse(el('result').textContent);
  const original = evidence.entries[0].record.observation;
  if (current.result.inputs.projection.bindingSHA256 !== original.result.inputs.projection.bindingSHA256 ||
      current.result.outputs[0].artifact.sha256 !== original.result.outputs[0].artifact.sha256 ||
      current.result.outputs[0].artifact.value.plane.dSpacingAngstrom !== original.result.outputs[0].artifact.value.plane.dSpacingAngstrom ||
      !el('saved-comparison').textContent.includes('Exact observation match'))
    throw Error('RESTORED_CURRENT_RECALCULATION_MISMATCH');
  await report({ ok: true, binding, evidence, savedInIndexedDB: true,
    restoredSavedSelection: true, noAutomaticCalculation: true, explicitCurrentRecalculation: true,
    sourceBindingMatched: true, artifactMatched: true, distanceMatched: true });
}
async function exportAfterRestart() {
  phase = 'process-restart';
  const id = location.hash.slice('#reexport/'.length);
  if (!/^project:[a-f0-9-]{36}$/.test(id) || document.getElementById('project-id').value ||
      el('package').value || el('records').textContent || el('result').textContent) throw Error('START');
  document.getElementById('project-id').value = id;
  document.getElementById('open').click();
  await wait(() => document.getElementById('project-state').textContent.startsWith(id + ' ') &&
    document.getElementById('status').textContent === 'Completed.');
  phase = 'reexport';
  el('export').click();
  await wait(() => !!el('package').value);
  el('inspect').click();
  await wait(() => !!el('inspection').textContent);
  const inspected = JSON.parse(el('inspection').textContent);
  const packageValue = JSON.parse(el('package').value);
  const nativeEntry = packageValue.entries.find(item => item.id === 'entry:native-project');
  const native = nativeEntry?.availability === 'included' && typeof nativeEntry.data === 'string'
    ? JSON.parse(nativeEntry.data) : null;
  const data = inspected.dependencyLedger.dependencies.filter(item => item.kind === 'data'
    && item.id === 'crystal:real:curated-v1'
    && item.version === 'v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955');
  const licenses = inspected.dependencyLedger.dependencies.filter(item => item.kind === 'license'
    && item.id === 'jarvis-dft-6815699-v11' && item.version === 'figshare-v11');
  const references = native?.revisions.flatMap(row => row.document.packs)
    .filter(pack => pack.id === 'crystal:real:curated-v1') ?? [];
  const planeRecords = native?.revisions.at(-1)?.document.authoredRecords
    .filter(item => item.kind === 'retained-jarvis-plane-study@1') ?? [];
  const reexportFailures = [];
  if (!el('save').disabled || !el('run').disabled || el('result').textContent) reexportFailures.push('CONTROLS');
  if (!el('inspection-status').textContent.includes('Unresolved licenses: 1')) reexportFailures.push('LICENSE_STATUS');
  if (inspected.projectId !== id || inspected.executed !== false || inspected.imported !== false || inspected.authority !== 'none')
    reexportFailures.push('PROJECT_IDENTITY');
  if (inspected.disclosure.completeness !== 'incomplete' || inspected.disclosure.inventory !== 'unknown' ||
      inspected.disclosure.declaredReplay !== 'requires-dependencies' ||
      !inspected.disclosure.declaredBlockers.includes('LICENSE_NOT_INCLUDED') ||
      inspected.disclosure.declaredBlockers.includes('LICENSE_INVENTORY_MISSING')) reexportFailures.push('DISCLOSURE');
  if (native?.id !== id || native?.revisions?.length !== inspected.disclosure.revisionCount ||
      native?.revision !== inspected.revision || native?.revisions?.at(-1)?.revision !== inspected.revision)
    reexportFailures.push('NATIVE_HISTORY');
  if (!native || references.length !== native.revisions.length || references.some(pack => pack.version !==
      'v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955' || pack.manifestSHA256 !==
      '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3')) reexportFailures.push('PACK_REFERENCE');
  if (planeRecords.length !== inspected.evidence.entries.length || !planeRecords.length) reexportFailures.push('PLANE_RECORD_COUNT');
  if (planeRecords.some(item => item.projectId === id)) reexportFailures.push('PLANE_RECORD_OWNER');
  if (planeRecords.some(item => !/^[a-f0-9]{64}$/.test(item.sha256))) reexportFailures.push('PLANE_RECORD_HASH');
  if (data.length !== 1) reexportFailures.push('DATA_COUNT');
  if (data.length === 1 && data[0].availability !== 'reference-only') reexportFailures.push('DATA_AVAILABILITY');
  if (data.length === 1 && data[0].sha256 !== '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3')
    reexportFailures.push('DATA_HASH');
  if (data.length === 1 && data[0].bytes !== 452146) reexportFailures.push('DATA_BYTES');
  if (licenses.length !== 1) reexportFailures.push('LICENSE_COUNT');
  if (licenses.length === 1 && licenses[0].availability !== 'unavailable') reexportFailures.push('LICENSE_AVAILABILITY');
  if (licenses.length === 1 && (licenses[0].unavailableReason !== 'rights-unresolved' || licenses[0].rightsStatus !== 'unresolved'))
    reexportFailures.push('LICENSE_RIGHTS');
  if (reexportFailures.length) throw Error('REEXPORT_DEPENDENCY_DISCLOSURE_' + reexportFailures.join('_'));
  await report({ ok: true, inspected, packageText: el('package').value, nativeProject: {
    id: native.id, revision: native.revision, revisionCount: native.revisions.length,
    retainedPlanePackReferences: native.revisions.flatMap(row => row.document.packs)
      .filter(pack => pack.id === 'crystal:real:curated-v1')
      .map(pack => ({ id: pack.id, version: pack.version, manifestSHA256: pack.manifestSHA256 })),
    retainedPlaneRecordCount: native.revisions.reduce((count, row) => count +
      row.document.authoredRecords.filter(item => item.kind === 'retained-jarvis-plane-study@1').length, 0),
    revisions: native.revisions.map(row => ({ revision: row.revision,
      sourceHash: row.document.source.hash, inputHash: row.document.input.hash,
      planeRecordHashes: row.document.authoredRecords.filter(item => item.kind === 'retained-jarvis-plane-study@1')
        .map(item => item.sha256) }))
  } });
}
async function study() {
  document.getElementById('title').value = 'Authored retained plane fixture';
  document.getElementById('create').click();
  await wait(() => document.getElementById('project-state').textContent.includes('revision'));
  phase = 'load';
  const beforeLoad = el('status').textContent;
  el('load').click();
  await wait(() => el('structure').options.length === 29 || el('status').textContent !== beforeLoad);
  if (el('structure').options.length !== 29) throw Error('LOAD_UNAVAILABLE');
  phase = 'record-first-filter';
  el('wtb').value = 'listed'; el('wtb').dispatchEvent(new Event('input'));
  const fileLeads = [...el('structure').options].slice(1).map(option => option.value.split(':').at(-2)).sort();
  if (fileLeads.join(',') !== 'JVASP-1002,JVASP-48,JVASP-5' ||
      !el('wtb-count').textContent.includes('3 exact-record filename candidates'))
    throw Error('ELECTRONIC_FILE_LEADS');
  el('record-query').value = 'jvasp-1002'; el('record-query').dispatchEvent(new Event('input'));
  if (el('structure').options.length !== 2 || !el('structure').options[1].value.endsWith(':JVASP-1002:structure'))
    throw Error('RECORD_ID_FILTER');
  el('structure').value = el('structure').options[1].value;
  el('structure').dispatchEvent(new Event('input'));
  if (!el('electronic').textContent.includes('0 electronic models admitted')) throw Error('MODEL_ADMISSION');
  el('record-query').value = 'not-a-retained-record'; el('record-query').dispatchEvent(new Event('input'));
  if (el('structure').options.length !== 1 || !el('wtb-count').textContent.startsWith('0 of 28'))
    throw Error('EMPTY_RECORD_FILTER');
  el('record-query').value = ''; el('record-query').dispatchEvent(new Event('input'));
  el('wtb').value = ''; el('wtb').dispatchEvent(new Event('input'));
  if (el('structure').options.length !== 29) throw Error('FILTER_RESET');
  const choose = name => {
    const option = [...el('structure').options].find(o => o.value.endsWith(':' + name + ':structure'));
    if (!option) throw Error('SELECTION');
    el('structure').value = option.value; el('structure').dispatchEvent(new Event('input'));
  };
  phase = 'nist-record-references';
  const nistReferences = new Map([
    ['JVASP-1002', ['https://www.ctcms.nist.gov/~knc6/jsmol/JVASP-1002.html', '0.731 eV']],
    ['JVASP-48', ['https://www.ctcms.nist.gov/~knc6/jsmol/JVASP-48.html', '0.008 eV']],
    ['JVASP-5', ['https://www.ctcms.nist.gov/~knc6/jsmol/JVASP-5.html', '1.769 eV']]
  ]);
  for (const [record, [url, gap]] of nistReferences) {
    el('record-query').value = record; el('record-query').dispatchEvent(new Event('input'));
    choose(record);
    const reference = [...el('electronic').querySelectorAll('a')].find(link => link.href === url);
    if (!reference || reference.textContent !== 'Open NIST JARVIS-DFT reference for ' + record ||
        !reference.rel.includes('noopener') || !reference.rel.includes('noreferrer') ||
        !el('electronic').textContent.includes('optB88-vdW') ||
        !el('electronic').textContent.includes('SCF gap ' + gap) ||
        !el('electronic').textContent.includes('not a verified electronic-file match'))
      throw Error('NIST_RECORD_REFERENCE');
  }
  el('record-query').value = 'JVASP-104'; el('record-query').dispatchEvent(new Event('input'));
  choose('JVASP-104');
  if ([...el('electronic').querySelectorAll('a')].some(link => link.href.includes('ctcms.nist.gov')) ||
      !el('electronic').textContent.includes('No NIST electronic reference is listed for this record ID.'))
    throw Error('NIST_REFERENCE_ISOLATION');
  el('record-query').value = ''; el('record-query').dispatchEvent(new Event('input'));
  if (el('structure').options.length !== 29 || !el('electronic').hidden ||
      [...el('electronic').querySelectorAll('a')].some(link => link.href.includes('ctcms.nist.gov')))
    throw Error('NIST_REFERENCE_CLEAR');
  phase = 'cell-inspect'; choose('JVASP-1002');
  if (el('inspect-cell').disabled) throw Error('CELL_INSPECT_DISABLED');
  el('inspect-cell').click();
  await wait(() => !el('cell').hidden && !el('basis-review').hidden);
  const cellReference = JSON.parse(el('basis-reference').value);
  const retained = { ...cellReference.retained, sourceRecord: cellReference.sourceRecord };
  const compareCell = async value => {
    el('external-cell').value = JSON.stringify(value);
    el('external-cell').dispatchEvent(new Event('input'));
    el('compare-cell').click();
    await wait(() => !!el('cell-match').textContent);
  };
  phase = 'cell-match'; await compareCell(retained);
  if (!el('cell-match').textContent.includes('Input sites map to retained row numbers') ||
      !el('cell-match').textContent.includes('orbitalOrder: missing') ||
      !el('cell-match').textContent.includes('0 electronic models admitted')) throw Error('CELL_MATCH');
  const shuffled = structuredClone(retained), periodicAxis = shuffled.periodic.findIndex(Boolean);
  if (periodicAxis < 0) throw Error('CELL_PERIODIC');
  shuffled.sites.reverse();
  for (const site of shuffled.sites) site.fractional[periodicAxis] += 1;
  phase = 'cell-shuffled'; await compareCell(shuffled);
  if (!el('cell-match').textContent.includes('Input sites map to retained row numbers')) throw Error('CELL_SHUFFLED');
  const speciesMismatch = structuredClone(retained);
  speciesMismatch.sites[0].element = speciesMismatch.sites[0].element === 'H' ? 'He' : 'H';
  phase = 'cell-species'; await compareCell(speciesMismatch);
  if (!el('cell-match').textContent.includes('site-species-mismatch')) throw Error('CELL_SPECIES');
  const offLattice = structuredClone(retained); offLattice.sites[0].fractional[periodicAxis] += 0.01;
  phase = 'cell-off-lattice'; await compareCell(offLattice);
  if (!el('cell-match').textContent.includes('site-position-mismatch')) throw Error('CELL_OFF_LATTICE');
  const duplicate = structuredClone(retained); duplicate.sites[1].fractional = [...duplicate.sites[0].fractional];
  phase = 'cell-ambiguous'; await compareCell(duplicate);
  if (!el('cell-match').textContent.includes('ambiguous')) throw Error('CELL_AMBIGUOUS');
  phase = 'cell-malformed'; await compareCell({ ...retained, extra: true });
  if (!el('cell-match').textContent.includes('Check the cell object')) throw Error('CELL_MALFORMED');
  phase = 'cell-source-mismatch'; await compareCell({ ...retained, structureId: 'different-record' });
  if (!el('cell-match').textContent.includes('source-identity-mismatch')) throw Error('CELL_SOURCE');
  phase = 'cell-stale-input';
  el('external-cell').value = JSON.stringify(retained); el('external-cell').dispatchEvent(new Event('input'));
  el('compare-cell').click();
  el('external-cell').value = JSON.stringify({ ...retained, structureId: 'changed-during-review' });
  el('external-cell').dispatchEvent(new Event('input'));
  await new Promise(resolve => setTimeout(resolve, 0));
  if (el('cell-match').textContent) throw Error('CELL_STALE_INPUT_PUBLISHED');
  choose('JVASP-104');
  if (!el('cell').hidden || el('cell-match').textContent || el('inspect-cell').disabled)
    throw Error('CELL_SELECTION_RESET');
  phase = 'check'; choose('JVASP-104'); el('k').value = '1'; el('h').value = '0';
  el('check').click(); await wait(() => !el('run').disabled);
  if (el('result').textContent) throw Error('AUTO_RUN');
  phase = 'run'; el('run').click(); await wait(() => el('result').textContent.length > 0);
  const result = JSON.parse(el('result').textContent);
  phase = 'unsupported'; choose('JVASP-42723'); el('check').click();
  await wait(() => el('status').textContent.includes('12 sites'));
  const unsupported = el('run').disabled && !el('result').textContent;
  phase = 'cancel'; choose('JVASP-104'); el('check').click(); el('cancel').click();
  await new Promise(r => setTimeout(r, 100));
  const cancelled = el('status').textContent.startsWith('Operation cancelled.') &&
    el('run').disabled && el('save').disabled && !el('result').textContent && !el('preview').textContent &&
    el('projection-controls').hidden && !el('projection-energy').textContent &&
    !el('density-samples').rows.length && !el('density-plane-svg').childNodes.length &&
    !el('spectral-rows').rows.length && !el('motion-values').rows.length;
  phase = 'stale'; el('check').click(); choose('JVASP-101');
  await new Promise(r => setTimeout(r, 100));
  const stale = el('run').disabled && !el('preview').textContent && !el('result').textContent;
  phase = 'save';
  const saveSuppressed = el('save').disabled;
  choose('JVASP-104'); el('check').click(); await wait(() => !el('run').disabled);
  el('run').click(); await wait(() => !!el('result').textContent);
  const displayed = JSON.parse(el('result').textContent);
  el('save').click(); await wait(() => el('status').textContent.startsWith('Retained study saved'));
  const projectId = document.getElementById('project-id').value;
  phase = 'second-study';
  if (el('structure').options.length !== 29) {
    el('load').click();
    await wait(() => el('structure').options.length === 29);
  }
  el('formula').value = 'Si';
  el('formula').dispatchEvent(new Event('input'));
  if (el('structure').options.length !== 3 || el('structure').value || !el('run').disabled) throw Error('SILICON_CHOICES');
  choose('JVASP-1002');
  el('h').value = '1'; el('k').value = '0'; el('l').value = '1';
  el('check').click();
  await wait(() => !el('run').disabled);
  el('run').click();
  await wait(() => !!el('result').textContent);
  const silicon = JSON.parse(el('result').textContent);
  el('save').click();
  await wait(() => el('status').textContent.startsWith('Retained study saved'));
  phase = 'read';
  el('read').click(); await wait(() => !!el('records').textContent);
  const saved = JSON.parse(el('records').textContent);
  if (comparable(saved.entries[1]?.record.observation) !== comparable(silicon)) throw Error('SILICON_DISPLAY');
  phase = 'recalculate';
  const panel = el('saved-comparison');
  if (panel.textContent || el('result').textContent) throw Error('IMPLICIT_RUN');
  el('load').click();
  await wait(() => el('structure').options.length === 29);
  choose('JVASP-1002');
  el('check').click();
  await wait(() => !el('run').disabled);
  el('run').click();
  await wait(() => !!el('result').textContent);
  const outcomes = [...panel.children].map(row => row.textContent);
  if (outcomes.length !== 2 || !outcomes[0].includes('Different selection') ||
      !outcomes[1].includes('Exact observation match') || comparable(JSON.parse(el('result').textContent)) !== comparable(silicon))
    throw Error('COMPARISON');
  el('l').value = '2';
  el('l').dispatchEvent(new Event('input'));
  if (panel.textContent || !el('save').disabled) throw Error('STALE_COMPARISON');
  el('check').click();
  await wait(() => !el('run').disabled);
  el('run').click();
  await wait(() => !!el('result').textContent);
  if (panel.children.length !== 2 || ![...panel.children].every(row => row.textContent.includes('Different selection')))
    throw Error('INDICES');
  el('cancel').click();
  if (panel.textContent) throw Error('CANCEL_COMPARISON');
  phase = 'export';
  el('package').value = '';
  const priorStatus = el('status').textContent;
  el('export').click(); await wait(() => !!el('package').value || !!el('status').textContent && el('status').textContent !== priorStatus);
  if (!el('package').value) {
    const status = el('status').textContent;
    const code = 'EXPORT_' + status;
    throw Error(exporterCodes.has(code) ? code : 'EXPORT_STATUS_CHANGED');
  }
  const packageText = el('package').value;
  el('inspect').click(); await wait(() => !!el('inspection').textContent);
  const inspected = JSON.parse(el('inspection').textContent);
  phase = 'tamper';
  const tampered = packageText.replace('retained-jarvis-plane-study@1', 'retained-jarvis-plane-study@2');
  if (tampered === packageText) throw Error('TAMPER_FIXTURE');
  el('package').value = tampered; el('package').dispatchEvent(new Event('input'));
  el('inspect').click(); await wait(() => !!el('inspection').textContent);
  const tamperRejected = el('inspection').textContent === 'INTEGRITY_MISMATCH';
  phase = 'reopen';
  document.getElementById('project-id').value = projectId;
  document.getElementById('open').click();
  await wait(() => document.getElementById('status').textContent === 'Completed.');
  el('read').click(); await wait(() => !!el('records').textContent);
  const reopened = JSON.parse(el('records').textContent);
  if (comparable(reopened) !== comparable(saved)) throw Error('REOPEN_PARITY');
  // Keep a single copy of the records on the bounded loopback channel.
  if (comparable(inspected.evidence) !== comparable(saved) || comparable(displayed) !== comparable(result))
    throw Error('TRANSFER_PARITY');
  await report({ ok: true, result, unsupported, cancelled, stale, saveSuppressed,
    inspected, reopenedParity: true, tamperRejected, packageText, siliconParity: true, transferParity: true,
    outcomes, changedIndicesSkipped: true, staleComparisonCleared: true });
}
try {
  await import('../apps/web/owned-workbench/entry.mjs');
  await wait(() => document.getElementById('create'));
  if (location.hash.startsWith('#reexport/')) await exportAfterRestart();
  else if (location.hash === '#restart') await reopenInertStudy();
  else if (location.hash === '#inspect' || location.hash === '#restore') await inspectInFreshProfile(location.hash === '#restore');
  else await study();
} catch (error) {
  const code = phase === 'export'
    ? exporterCodes.has(error?.message) ? error.message : error?.message === 'TIMEOUT' ? 'EXPORT_TIMEOUT' : 'UNCLASSIFIED'
    : phase === 'record-first-filter' && ['ELECTRONIC_FILE_LEADS', 'RECORD_ID_FILTER', 'MODEL_ADMISSION',
      'EMPTY_RECORD_FILTER', 'FILTER_RESET'].includes(error?.message) ? error.message
      : phase.startsWith('cell-') && ['CELL_MATCH', 'CELL_PERIODIC', 'CELL_INSPECT_DISABLED', 'CELL_SHUFFLED', 'CELL_SPECIES',
        'CELL_OFF_LATTICE', 'CELL_AMBIGUOUS', 'CELL_MALFORMED', 'CELL_SOURCE', 'CELL_SELECTION_RESET'].includes(error?.message)
        ? error.message : phase === 'cell-inspect' && error?.message === 'TIMEOUT' ? 'CELL_INSPECT_TIMEOUT'
        : phase === 'reexport' && typeof error?.message === 'string' &&
          /^REEXPORT_(?:DEPENDENCY_DISCLOSURE(?:_[A-Z_]+)?|RESULT_LIMIT)$/.test(error.message) ? error.message
      : error?.message === 'LOAD_UNAVAILABLE' ? 'LOAD_UNAVAILABLE' : 'UNCLASSIFIED';
  await report({ ok: false, phase, code });
}
