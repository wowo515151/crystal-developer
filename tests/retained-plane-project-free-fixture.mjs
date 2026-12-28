const root = document.getElementById('retained-plane-panel');
const el = part => root.querySelector('[data-part="' + part + '"]');
const canonicalPackJson = value => Array.isArray(value) ? '[' + value.map(canonicalPackJson).join(',') + ']'
  : value && typeof value === 'object' ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalPackJson(value[key])).join(',') + '}'
    : JSON.stringify(value);
const sha256Text = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(text))), byte => byte.toString(16).padStart(2, '0')).join('');
const wait = async (predicate, timeoutMs = 40000) => {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) { if (Date.now() > deadline) throw Error('TIMEOUT'); await new Promise(resolve => setTimeout(resolve, 20)); }
};
const settlePreview = async () => {
  try { await wait(() => el('electronic-invalidation-cancel').disabled, 8000); }
  catch { throw Error('PREVIEW_TIMEOUT'); }
};
async function loadDensityExample(inspected, band) {
  phase = 'density-example';
  const status = el('density-status');
  el('density-example').click();
  // A prior draft can remain in the field while the new digest is computed.
  await wait(() => !status.textContent.startsWith('Preparing a synthetic'));
  if (!status.textContent.startsWith('Synthetic scalar probability-density declaration loaded'))
    throw Error('DENSITY_LOAD_FAILED');
  const { product } = JSON.parse(el('density-input').value);
  if (product.structureId !== inspected.structure.id || product.structureSHA256 !== inspected.structureSHA256 ||
      product.state.bandIndex !== band) throw Error('DENSITY_STALE_DRAFT');
  await checkDensity(false);
}
async function checkDensity(tampered) {
  phase = tampered ? 'density-tampered' : 'density-inspect';
  await settlePreview();
  const status = el('density-status');
  el('check-density').click();
  await wait(() => !status.textContent.startsWith('Checking supplied state-density'));
  if (tampered) {
    if (!status.textContent.startsWith('Withheld') || !status.textContent.includes('volumetric-product-digest-mismatch'))
      throw Error('DENSITY_DIGEST_GUARD');
  } else if (!status.textContent.includes('Normalization-consistent arithmetic only')) {
    if (status.textContent.includes('selected-v2-projection-does-not-match')) throw Error('DENSITY_PROJECTION');
    if (status.textContent.includes('retained-selection')) throw Error('DENSITY_SELECTION');
    if (status.textContent.startsWith('Withheld')) throw Error('DENSITY_DECLARATION');
    throw Error('DENSITY_INSPECTION');
  }
  phase = 'motion';
}
async function inspectSelectedProducts({ structure, structureSHA256, pack }) {
  const change = (part, value) => {
    el(part).value = value;
    el(part).dispatchEvent(new Event('change'));
  };
  const mode = el('electronic-chooser-mode').value, output = el('electronic-chooser-output-select').value;
  change('electronic-chooser-mode', 'method-first');
  change('electronic-chooser-output-select', 'orbital');
  el('electronic-chooser-inspect').click();
  const rows = el('electronic-chooser-rows').rows;
  await wait(() => rows.length || el('electronic-chooser-status').textContent.includes('unavailable'));
  if (rows.length !== 1 || rows[0].cells[0].textContent !== structure.id ||
      !rows[0].textContent.includes('23102750') || !rows[0].textContent.includes('archive unopened') ||
      !rows[0].querySelector('details summary')?.textContent.includes('storage redirect') ||
      el('structure').value !== structure.id) throw Error('CHOOSER_SILICON');
  change('electronic-chooser-mode', mode);
  change('electronic-chooser-output-select', output);
  const kind = el('periodic-review-kind').value;
  change('periodic-review-kind', 'materials-products');
  const sites = structure.sites.map(site => ({ id: site.id, element: site.species[0].element, fractional: site.fractional }));
  const request = { selection: { providerId: 'materials-cloud', recordId: 'synthetic-record',
    recordSHA256: 'a'.repeat(64), workflowUUID: '00000000-1010-4100-8100-000000000001',
    structureId: structure.id, structureSHA256,
    pack: { id: pack.id, version: pack.version, manifestSHA256: pack.manifestSHA256 },
    methodId: 'fixture:only', basisSHA256: 'b'.repeat(64),
    reference: { phase: 'synthetic', formula: 'Si2', siteCount: sites.length,
      periodicity: structure.periodic, minimumBands: 1, projection: null,
      cell: { periodicity: structure.periodic, latticeVectorsAngstrom: structure.lattice.vectors, sites } } },
    candidates: [], purpose: 'local-review', retain: 1 };
  const report = el('periodic-coverage-report'), status = el('periodic-coverage-status');
  const submit = async () => {
    el('periodic-coverage-input').value = JSON.stringify(request);
    el('periodic-coverage-input').dispatchEvent(new Event('input'));
    el('inspect-periodic-coverage').click();
    await wait(() => report.textContent || status.textContent.includes('withheld'));
  };
  await submit();
  if (![structure.id, structureSHA256, pack.manifestSHA256, 'Archive bytes opened: 0', 'models admitted: 0']
      .every(value => report.textContent.includes(value))) throw Error('PRODUCT_BINDING');
  sites.reverse();
  await submit();
  el('materials-product-filter').dispatchEvent(new Event('input'));
  if (!status.textContent.includes('STALE_SELECTION') || report.textContent) throw Error('PRODUCT_STALE');
  el('clear-periodic-coverage').click();
  change('periodic-review-kind', kind);
  return true;
}
async function report(value) {
  await fetch('/__plane-result', { method: 'POST', headers: { 'content-type': 'application/json',
    'x-fixture-nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify(value) });
}
const choose = id => {
  const option = [...el('structure').options].find(item => item.value.endsWith(':' + id + ':structure'));
  if (!option) throw Error('SELECTION');
  el('structure').value = option.value; el('structure').dispatchEvent(new Event('input'));
  if (el('eligibility-report').textContent || el('eligibility-sites').textContent ||
      el('eligibility-checks').textContent || !el('export-eligibility').disabled)
    throw Error('ELIGIBILITY_STALE_SELECTION');
};
const historyKey = 'crystal-developer:retained-plane-history:v1';
const sentinelKey = 'retained-plane-unrelated-sentinel';
const campaign = name => document.getElementById('workbench-campaign-' + name);
// This isolated fixture retains the receipt across the real reload solely for
// automation. Production never writes the receipt alongside the checkpoint.
const receiptKey = 'fixture-declared-receipt';
async function saveInterruptedExample() {
  campaign('run').click();
  await wait(() => campaign('status').textContent.includes('repeat · duplicate · duplicate'));
  campaign('cancel').click();
  await wait(() => !campaign('checkpoint-save').disabled);
  campaign('checkpoint-save').click();
  await wait(() => /^[a-f0-9]{64}$/.test(campaign('receipt').value));
  sessionStorage.setItem(receiptKey, campaign('receipt').value);
}
async function checkReloadedExample() {
  const original = sessionStorage.getItem(receiptKey);
  sessionStorage.removeItem(receiptKey);
  if (!original || !campaign('resume').disabled || campaign('rows').children.length) throw Error('CAMPAIGN_AUTO_RESTORE');
  const input = campaign('receipt');
  async function review(value) {
    input.value = value;
    input.dispatchEvent(new Event('input'));
    if (campaign('checkpoint-read').disabled) throw Error('CHECKPOINT_CONTROL');
    campaign('checkpoint-read').click();
    await wait(() => !input.disabled);
  }
  await review((original[0] === '0' ? '1' : '0') + original.slice(1));
  if (!campaign('resume').disabled || campaign('rows').children.length) throw Error('WRONG_RECEIPT_ACCEPTED');
  await review(original);
  if (campaign('resume').disabled) throw Error('MISSING_CHECKPOINT');
  async function rows() {
    campaign('project').value = '';
    campaign('export').click();
    await wait(() => !campaign('export').disabled && campaign('project').value.length > 0);
    const project = JSON.parse(campaign('project').value);
    return project.revisions.at(-1).document.authoredRecords[0].evidence.rows;
  }
  const partial = await rows();
  campaign('reopen').click();
  await wait(() => !campaign('reopen').disabled);
  if (!campaign('resume').disabled || !campaign('checkpoint-save').disabled ||
      !campaign('coverage').textContent.includes('Imported')) throw Error('IMPORT_AUTHORITY');
  await review(original);
  if (campaign('resume').disabled) throw Error('REVIEW_MISSING_AFTER_IMPORT');
  campaign('checkpoint-clear').click();
  campaign('resume').click();
  await wait(() => !campaign('export').disabled);
  const resumed = await rows();
  campaign('run').click();
  await wait(() => !campaign('export').disabled);
  const fresh = await rows();
  if (partial[0].status !== 'succeeded' || partial[2].status !== 'skipped' || resumed[2].status !== 'succeeded' ||
      canonicalPackJson(partial[0]) !== canonicalPackJson(resumed[0]) || canonicalPackJson(resumed) !== canonicalPackJson(fresh))
    throw Error('CAMPAIGN_RESTART_MISMATCH');
  await review(original);
  if (!campaign('status').textContent.includes('rejected')) throw Error('DELETED_CHECKPOINT_REUSED');
}
let phase = 'entry';
try {
  await import('../apps/web/owned-workbench/entry.mjs');
  await wait(() => document.getElementById('create'));
  if (sessionStorage.getItem('retained-plane-forget-check') === '1') {
    sessionStorage.removeItem('retained-plane-forget-check');
    phase = 'forgotten-reload';
    const beforeReload = JSON.parse(sessionStorage.getItem('retained-plane-forget-report') || '{}');
    sessionStorage.removeItem('retained-plane-forget-report');
    const absentAfterReload = localStorage.getItem(historyKey) === null;
    const unrelatedPreserved = localStorage.getItem(sentinelKey) === 'keep-this';
    const projectless = document.getElementById('project-id').value === '';
    await report({ ...beforeReload, phase, ok: absentAfterReload && unrelatedPreserved && projectless,
      absentAfterReload, unrelatedPreserved, projectless });
    await new Promise(() => {});
  }
  if (location.hash === '#partial-history') {
    phase = 'partial-history-profile';
    const projectless = document.getElementById('project-id').value === '' && el('project-controls').hidden;
    if (!projectless) throw Error('PARTIAL_PROFILE_PROJECT');
    el('load').click();
    await wait(() => el('structure').options.length === 29);
    el('formula').value = 'TiO2'; el('formula').dispatchEvent(new Event('input'));
    el('h').value = '0'; el('k').value = '1'; el('l').value = '0';
    el('screen').click();
    await wait(() => !el('screen-panel').hidden);
    const initialRows = [...el('screen-rows').rows];
    if (initialRows.length !== 2 || !el('screen-summary').textContent.includes('2 of 2'))
      throw Error('PARTIAL_PROFILE_SCOPE');
    const cancelAfterOne = new Promise((resolve, reject) => {
      const observer = new MutationObserver(() => {
        const completed = [...el('screen-rows').rows].find(row => row.dataset.state === 'completed');
        if (!completed) return;
        observer.disconnect(); clearTimeout(timer); el('cancel').click(); resolve(completed.dataset.structureId);
      });
      const timer = setTimeout(() => { observer.disconnect(); reject(Error('TIMEOUT')); }, 30000);
      observer.observe(el('screen-rows'), { childList: true, subtree: true, attributes: true });
    });
    el('compare').click();
    const completedId = await cancelAfterOne;
    await wait(() => el('comparison').textContent.includes('stopped'));
    const partialExport = (() => { el('export-comparison').click(); return JSON.parse(el('comparison-export').value); })();
    const partialStates = [...el('screen-rows').rows];
    if (partialExport.rows.filter(row => row.status === 'completed').length !== 1 ||
        partialExport.rows.filter(row => row.status === 'excluded').length !== 0 || partialStates.length !== 2 ||
        partialStates.find(row => row.dataset.structureId === completedId)?.dataset.state !== 'completed')
      throw Error('PARTIAL_PROFILE_FIRST_RESULT');
    el('retain-comparison').click();
    await wait(() => el('status').textContent.startsWith('Local history saved.'));
    const saved = localStorage.getItem(historyKey);
    const savedEnvelope = JSON.parse(saved);
    const savedCompleted = savedEnvelope.body.rows.find(row => row.state === 'completed');
    const savedOther = savedEnvelope.body.rows.find(row => row.structureId !== completedId);
    if (!saved || saved.length > 65536 || savedEnvelope.body.schema !== 'retained-plane-history@3' ||
        savedEnvelope.body.rows.length !== 2 || !savedCompleted || savedCompleted.structureId !== completedId ||
        !savedOther || !['cancelled','pending'].includes(savedOther.state)) throw Error('PARTIAL_PROFILE_SAVE');
    const liveBeforeInspect = [...el('screen-rows').rows].map(row => [row.dataset.structureId, row.dataset.state,
      row.cells[3].firstChild.textContent]);
    el('restore-comparison').click();
    await wait(() => el('status').textContent === 'History inspected. No calculation ran.');
    const inspectRows = [...el('screen-rows').rows];
    const inspectedInertly = JSON.stringify(inspectRows.map(row => [row.dataset.structureId, row.dataset.state,
      row.cells[3].firstChild.textContent])) === JSON.stringify(liveBeforeInspect) &&
      !el('result').textContent && el('run').disabled && localStorage.getItem(historyKey) === saved &&
      inspectRows.filter(row => [...row.querySelectorAll('summary')]
        .some(summary => summary.textContent === 'Untrusted retained history')).length === 1 &&
      inspectRows.some(row => [...row.querySelectorAll('summary')]
        .some(summary => summary.textContent === 'Untrusted retained history: ' + savedOther.state));
    if (!inspectedInertly) throw Error('PARTIAL_PROFILE_INSPECTION');
    el('compare').click();
    await wait(() => el('comparison').textContent.includes('2 completed'), 30000);
    const recomputedRows = [...el('screen-rows').rows];
    const matched = recomputedRows.find(row => row.dataset.structureId === completedId);
    const unknown = recomputedRows.find(row => row.dataset.structureId !== completedId);
    const explicitComparison = recomputedRows.length === 2 && recomputedRows.every(row => row.dataset.state === 'completed') &&
      matched?.dataset.historyCheck === 'matched' && unknown?.dataset.historyCheck === 'unknown' &&
      unknown.textContent.includes('previous state ' + savedOther.state) &&
      matched.textContent.includes('unit angstrom') && matched.textContent.includes('previous ' + savedCompleted.distance + ' Å') &&
      matched.textContent.includes('current ' + savedCompleted.distance + ' Å') &&
      localStorage.getItem(historyKey) === saved && !el('result').textContent && el('run').disabled;
    if (!explicitComparison) throw Error('PARTIAL_PROFILE_COMPARISON');
    await report({ ok: true, phase,
      partialHistory: { saved: true, twoRows: true, interruptedState: savedOther.state,
        noAutorunInspection: inspectedInertly, explicitRecalculation: explicitComparison,
        exactMatch: matched?.dataset.historyCheck === 'matched', unknownPriorPartial: unknown?.dataset.historyCheck === 'unknown',
        previousRecordPreserved: localStorage.getItem(historyKey) === saved, projectless } });
    await new Promise(() => {});
  }
  if (sessionStorage.getItem('retained-plane-reload-check') === '1') {
    sessionStorage.removeItem('retained-plane-reload-check');
    phase = 'declared-campaign-recovery';
    await checkReloadedExample();
    phase = 'reload-history';
    el('load').click();
    await wait(() => el('structure').options.length === 29);
    el('h').value = '0'; el('k').value = '1'; el('l').value = '0';
    el('screen').click();
    await wait(() => !el('screen-panel').hidden);
    if (el('compare').disabled || el('result').textContent || el('preview').textContent) throw Error('AUTO_RUN');
    const originalHistory = localStorage.getItem(historyKey);
    if (!originalHistory) throw Error('HISTORY_MISSING');
    const altered = JSON.parse(originalHistory);
    const completed = altered.body?.rows?.find(row => row.state === 'completed');
    if (!completed || !Number.isFinite(completed.distance) || completed.unit !== 'angstrom' ||
        !/^[a-f0-9]{64}$/.test(completed.valueBindingSHA256 ?? '')) throw Error('HISTORY_VALUE_BINDING_MISSING');
    completed.distance = completed.distance * 2;
    const alteredHistory = JSON.stringify({ body: altered.body,
      sha256: await sha256Text(canonicalPackJson(altered.body)) });
    localStorage.setItem(historyKey, alteredHistory);
    const exportBeforeReject = el('comparison-export').value;
    const liveBeforeReject = [...el('screen-rows').rows].map(row => [row.dataset.structureId,
      row.dataset.state, row.cells[3].firstChild.textContent]);
    el('restore-comparison').click();
    await wait(() => el('status').textContent.startsWith('History rejected.'));
    const semanticMismatchRejected = localStorage.getItem(historyKey) === alteredHistory &&
      localStorage.getItem(sentinelKey) === 'keep-this' && el('comparison-export').value === exportBeforeReject &&
      JSON.stringify([...el('screen-rows').rows].map(row => [row.dataset.structureId,
        row.dataset.state, row.cells[3].firstChild.textContent])) === JSON.stringify(liveBeforeReject) &&
      ![...el('screen-rows').rows].some(row => row.textContent.includes('Untrusted retained history')) &&
      !el('result').textContent && el('run').disabled;
    localStorage.setItem(historyKey, originalHistory);
    const legacyBody = JSON.parse(originalHistory).body;
    legacyBody.schema = 'retained-plane-history@1';
    const legacyHistory = JSON.stringify({ body: legacyBody,
      sha256: await sha256Text(canonicalPackJson(legacyBody)) });
    localStorage.setItem(historyKey, legacyHistory);
    el('restore-comparison').click();
    await wait(() => el('status').textContent.startsWith('History rejected.'));
    const oldSchemaRejected = localStorage.getItem(historyKey) === legacyHistory &&
      el('status').textContent.includes('format') && localStorage.getItem(sentinelKey) === 'keep-this' &&
      el('comparison-export').value === exportBeforeReject &&
      JSON.stringify([...el('screen-rows').rows].map(row => [row.dataset.structureId,
        row.dataset.state, row.cells[3].firstChild.textContent])) === JSON.stringify(liveBeforeReject);
    localStorage.setItem(historyKey, originalHistory);
    const v2Body = JSON.parse(originalHistory).body;
    v2Body.schema = 'retained-plane-history@2';
    for (const row of v2Body.rows) {
      delete row.unit;
      row.valueBindingSHA256 = row.state === 'completed'
        ? await sha256Text(canonicalPackJson({ schema: 'retained-plane-history-result@1',
          distance: row.distance, artifactSHA256: row.digest })) : null;
    }
    const v2History = JSON.stringify({ body: v2Body, sha256: await sha256Text(canonicalPackJson(v2Body)) });
    localStorage.setItem(historyKey, v2History);
    el('restore-comparison').click();
    await wait(() => el('status').textContent === 'History inspected. No calculation ran.');
    const v2Compatibility = localStorage.getItem(historyKey) === v2History &&
      [...el('screen-rows').rows].filter(row => row.dataset.applicable === 'true')
        .every(row => [...row.querySelectorAll('summary')].some(summary => summary.textContent === 'Untrusted retained history')) &&
      [...el('screen-rows').rows].filter(row => row.dataset.applicable === 'true')
        .every(row => row.textContent.includes('Å')) && !el('result').textContent && el('run').disabled;
    localStorage.setItem(historyKey, originalHistory);
    el('restore-comparison').click();
    await wait(() => el('status').textContent === 'History inspected. No calculation ran.');
    const inertRows = [...el('screen-rows').rows];
    if (inertRows.length !== 28 || inertRows.filter(row => row.dataset.applicable === 'true').length !== 25 ||
        inertRows.filter(row => [...row.querySelectorAll('summary')]
          .some(summary => summary.textContent === 'Untrusted retained history')).length !== 25 ||
        !el('comparison').textContent.includes('untrusted and inert') || el('result').textContent) throw Error('AUTO_RUN');
    if (inertRows.some(row => row.dataset.historyCheck) || !el('compare').disabled === false || el('comparison-export').value)
      throw Error('HISTORY_INSPECTION_MUTATED_LIVE_STATE');
    const firstRow = JSON.parse(originalHistory).body.rows.find(row => row.state === 'completed');
    const firstStructureId = firstRow.structureId;
    const alteredBody = JSON.parse(originalHistory).body;
    const alteredRow = alteredBody.rows.find(row => row.structureId === firstStructureId);
    const priorDistance = alteredRow.distance;
    alteredRow.distance *= 2;
    alteredRow.valueBindingSHA256 = await sha256Text(canonicalPackJson({ schema: 'retained-plane-history-result@2',
      distance: alteredRow.distance, unit: alteredRow.unit, artifactSHA256: alteredRow.digest }));
    const inconsistentHistory = JSON.stringify({ body: alteredBody,
      sha256: await sha256Text(canonicalPackJson(alteredBody)) });
    localStorage.setItem(historyKey, inconsistentHistory);
    el('screen').click(); await wait(() => !el('screen-panel').hidden);
    el('restore-comparison').click();
    await wait(() => el('status').textContent === 'History inspected. No calculation ran.');
    const beforeMismatchCalculation = [...el('screen-rows').rows];
    const selfConsistentInspection = localStorage.getItem(historyKey) === inconsistentHistory &&
      beforeMismatchCalculation.every(row => !row.dataset.historyCheck) && !el('result').textContent && el('run').disabled;
    choose('JVASP-104'); choose('JVASP-101'); choose('JVASP-104');
    const staleSelectionComparisonCleared = [...el('screen-rows').rows].every(row => !row.dataset.historyCheck) &&
      ![...el('screen-rows').rows].some(row => [...row.querySelectorAll('summary')]
        .some(summary => summary.textContent.startsWith('Recalculation check:')));
    if (!selfConsistentInspection || !staleSelectionComparisonCleared)
      throw Error('HISTORY_RECALCULATION_CONTROLS');
    el('screen').click(); await wait(() => !el('screen-panel').hidden);
    localStorage.setItem(historyKey, inconsistentHistory);
    el('restore-comparison').click();
    await wait(() => el('status').textContent === 'History inspected. No calculation ran.');
    const cancelAfterOne = new Promise((resolve, reject) => {
      const observer = new MutationObserver(() => {
        const completed = [...el('screen-rows').rows].find(row => row.dataset.state === 'completed');
        if (!completed) return;
        observer.disconnect(); clearTimeout(timer); resolve(completed.dataset.structureId);
      });
      const timer = setTimeout(() => { observer.disconnect(); reject(Error('TIMEOUT')); }, 90000);
      observer.observe(el('screen-rows'), { childList: true, subtree: true, attributes: true });
    });
    el('compare').click();
    const cancelledCompletedId = await cancelAfterOne;
    el('cancel').click();
    const interruptedRows = [...el('screen-rows').rows];
    const cancelledRows = interruptedRows.filter(row => row.dataset.state === 'cancelled');
    const pendingRows = interruptedRows.filter(row => row.dataset.applicable === 'true' && row.dataset.state === 'pending');
    const excludedRows = interruptedRows.filter(row => row.dataset.applicable === 'false');
    const cancelledUnknown = cancelledRows.length === 1 && cancelledRows.every(row => row.dataset.historyCheck === 'unknown' &&
      row.textContent.includes('current-cancelled')) && pendingRows.length === 23 &&
      pendingRows.every(row => row.dataset.historyCheck === 'unknown' && row.textContent.includes('current-pending')) &&
      excludedRows.length === 3 && excludedRows.every(row => row.dataset.historyCheck === 'unknown') &&
      interruptedRows.find(row => row.dataset.structureId === firstStructureId)?.dataset.historyCheck === 'different' &&
      cancelledCompletedId === firstStructureId && localStorage.getItem(historyKey) === inconsistentHistory;
    if (!cancelledUnknown) throw Error('HISTORY_CANCELLED_UNKNOWN');
    el('compare').click();
    await wait(() => el('comparison').textContent.includes('25 completed'), 90000);
    const recoveredRows = [...el('screen-rows').rows];
    const differentRow = recoveredRows.find(row => row.dataset.structureId === firstStructureId);
    const recoveredAfterPartial = recoveredRows.filter(row => row.dataset.applicable === 'true')
      .filter(row => row.dataset.structureId !== firstStructureId).every(row => row.dataset.historyCheck === 'matched') &&
      differentRow?.dataset.historyCheck === 'different' &&
      differentRow.textContent.includes(firstStructureId) && differentRow.textContent.includes('[0, 1, 0]') &&
      differentRow.textContent.includes('unit angstrom') && differentRow.textContent.includes('source binding') &&
      differentRow.textContent.includes('previous ' + (priorDistance * 2) + ' Å') &&
      differentRow.textContent.includes('current ' + priorDistance + ' Å') &&
      recoveredRows.filter(row => row.dataset.applicable === 'false').every(row => row.dataset.historyCheck === 'unknown') &&
      localStorage.getItem(historyKey) === inconsistentHistory;
    if (!recoveredAfterPartial) throw Error('HISTORY_PARTIAL_RECOVERY');
    const previousRecordPreserved = localStorage.getItem(historyKey) === inconsistentHistory;
    const valuesBeforeForget = [...el('screen-rows').rows].map(row => [row.dataset.structureId,row.dataset.state,
      row.cells[3].firstChild.textContent]);
    el('restore-comparison').click();
    el('forget-comparison').click();
    const livePreserved = JSON.stringify([...el('screen-rows').rows].map(row => [row.dataset.structureId,row.dataset.state,
      row.cells[3].firstChild.textContent])) === JSON.stringify(valuesBeforeForget);
    const displayCleared = ![...el('screen-rows').rows].some(row => row.textContent.includes('Untrusted retained history') ||
      row.textContent.includes('Recalculation check:')) && el('comparison').textContent.includes('forgotten');
    const staleReadCleared = localStorage.getItem(historyKey) === null &&
      ![...el('screen-rows').rows].some(row => row.textContent.includes('Untrusted retained history'));
    const absentImmediately = localStorage.getItem(historyKey) === null;
    const unrelatedPreserved = localStorage.getItem(sentinelKey) === 'keep-this';
    if (!livePreserved || !displayCleared || !staleReadCleared || !absentImmediately || !unrelatedPreserved)
      throw Error('FORGET');
    if (!semanticMismatchRejected || !oldSchemaRejected || !v2Compatibility) throw Error('SEMANTIC_HISTORY_MISMATCH');
    const beforeReload = JSON.parse(sessionStorage.getItem('retained-plane-reload-report') || '{}');
    sessionStorage.removeItem('retained-plane-reload-report');
    sessionStorage.setItem('retained-plane-forget-report', JSON.stringify({ ...beforeReload,
      restoredAfterReload: true, inertOnRestore: true, noAutomaticWork: true,
      recomputedEligible: 25, excluded: 3, livePreserved, displayCleared, absentImmediately, unrelatedPreserved,
      staleReadCleared, semanticMismatchRejected, oldSchemaRejected,
      v2Compatibility,
      selfConsistentInspection, cancelledUnknown, recoveredAfterPartial,
      staleSelectionComparisonCleared,
      historyCompareExact:true, previousRecordPreserved,
      matchedRows:recoveredRows.filter(row=>row.dataset.historyCheck==='matched').length,
      differentRows:recoveredRows.filter(row=>row.dataset.historyCheck==='different').length,
      unknownRows:interruptedRows.filter(row=>row.dataset.historyCheck==='unknown').length }));
    sessionStorage.setItem('retained-plane-forget-check', '1');
    location.reload();
    await new Promise(() => {});
  }
  localStorage.setItem(sentinelKey, 'keep-this');
  const projectlessAtStart = document.getElementById('project-id').value === '' && el('project-controls').hidden;
  if (!projectlessAtStart) throw Error('PROJECT_PRESENT');
  const compute = document.querySelector('[data-gpujs-workbench]');
  const probe = compute.querySelector('[data-part="check-compute"]');
  const features = compute.querySelector('[data-part="compute-report"]');
  const studyBefore = ['input','result','status','package'].map(key => {
    const field = compute.querySelector('[data-part="' + key + '"]');
    return field.value ?? field.textContent;
  });
  if (features.textContent || probe.disabled) throw Error('COMPUTE_INITIAL');
  probe.closest('details').open = true;
  probe.click();
  await wait(() => !probe.disabled && features.textContent.length > 0, 8000);
  if (!features.textContent.includes('cross-origin isolation: ' + globalThis.crossOriginIsolated) ||
      !features.textContent.includes('Worker API: ' + (typeof Worker === 'function')) ||
      !features.textContent.includes('SharedArrayBuffer: ' + (typeof SharedArrayBuffer === 'function')) ||
      !features.textContent.includes('Select a study') ||
      ['input','result','status','package'].some((key,i) => {
        const field = compute.querySelector('[data-part="' + key + '"]');
        return (field.value ?? field.textContent) !== studyBefore[i];
      })) throw Error('COMPUTE_SCOPE');
  probe.closest('details').open = false;
  phase = 'load';
  el('load').click();
  await wait(() => el('structure').options.length === 29 || !el('status').textContent.startsWith('Project-free'));
  if (el('structure').options.length !== 29) throw Error('LOAD_UNAVAILABLE');
  const filter = formula => {
    el('formula').value = formula;
    el('formula').dispatchEvent(new Event('input'));
  };
  if (el('formula').options.length !== 15) throw Error('FORMULA_COUNT');
  let productSelectionVerified = false;
  const candidates = new Map([['JVASP-1002',23102750],['JVASP-48',23102561],['JVASP-5',23102543]]);
  const references = new Map([
    ['JVASP-1002', { url: 'https://www.ctcms.nist.gov/~knc6/jsmol/JVASP-1002.html', gap: '0.731 eV', bytes: 1670211 }],
    ['JVASP-48', { url: 'https://www.ctcms.nist.gov/~knc6/jsmol/JVASP-48.html', gap: '0.008 eV', bytes: 2103160 }],
    ['JVASP-5', { url: 'https://www.ctcms.nist.gov/~knc6/jsmol/JVASP-5.html', gap: '1.769 eV', bytes: 6782014 }]
  ]);
  const seen = new Set();
  const cells = [];
  const eligibility = [];
  for (const option of [...el('formula').options].slice(1)) {
    filter(option.value);
    if (!el('electronic').hidden || el('electronic').textContent) throw Error('FORMULA_METHOD_PANEL');
    if (el('structure').options.length !== 3 || el('structure').value ||
        ![...el('structure').options].slice(1).every(o => o.textContent.startsWith(option.value + ' · ')))
      throw Error('FORMULA_FILTER_RESULTS');
    for (const cell of [...el('structure').options].slice(1)) {
      const id = cell.value.split(':').at(-2);
      if (seen.has(id)) throw Error('RECORD_DUPLICATE');
      seen.add(id);
      choose(id);
      if (el('orbital-report').textContent || el('orbital-binding').textContent ||
          el('orbital-cell').value || el('orbital-claims').value) throw Error('ORBITAL_STALE_SELECTION');
      if (!el('cell').hidden || el('cell-source').textContent || el('inspect-cell').disabled ||
          !el('basis-review').hidden || el('basis-reference').value || el('external-cell').value ||
          el('cell-match').textContent) throw Error('CELL_INITIAL_STATE');
      el('inspect-cell').click();
      await wait(() => !el('cell').hidden || el('status').textContent === 'Source cell unavailable.');
      const inspected = JSON.parse(el('cell-source').textContent);
      const structure = inspected.structure;
      if (structure.id !== cell.value || !el('cell-title').textContent.includes(id) ||
          !/^[a-f0-9]{64}$/.test(inspected.structureSHA256) || !inspected.sources.length ||
          el('cell-rows').rows.length !== 3 || el('cell-sites').rows.length !== structure.sites.length ||
          !el('run').disabled || el('preview').textContent || el('result').textContent) throw Error('CELL_INSPECT_BINDING');
      for (const [i, vector] of structure.lattice.vectors.entries()) {
        const row = el('cell-rows').rows[i];
        if (!vector.every((v, j) => row.cells[j + 1].textContent === v.toFixed(6))) throw Error('CELL_VECTOR_PRECISION');
      }
      for (const [i, site] of structure.sites.entries()) {
        const cells = el('cell-sites').rows[i].cells;
        if (cells[0].textContent !== String(i + 1) || !cells[1].textContent.includes(site.species[0].element) ||
            !site.fractional.every((value, j) => cells[j + 2].textContent === value.toFixed(6))) throw Error('CELL_SITE_PRECISION');
      }
      let reference = null;
      if (candidates.has(id)) {
        if (el('basis-review').hidden || !el('basis-reference').readOnly) throw Error('BASIS_VISIBILITY');
        const packet = JSON.parse(el('basis-reference').value);
        if (packet.retained.structureId !== structure.id || packet.structureSHA256 !== inspected.structureSHA256 ||
            packet.electronicFile.fileId !== candidates.get(id) || packet.electronicFile.status !== 'filename-only' ||
            packet.modelAvailable !== false || packet.externalCellTransform !== null || packet.sitePermutation !== null ||
            packet.orbitalOrder !== null || packet.spinConvention !== null) throw Error('BASIS_AUTHORITY');
        reference = { ...packet.retained, sourceRecord: packet.sourceRecord };
        const input = el('external-cell');
        const comparisons = [];
        const compare = async (name, data, expected) => {
          input.value = JSON.stringify(data);
          input.dispatchEvent(new Event('input'));
          if (el('cell-match').textContent) throw Error('STALE_MATCH');
          el('compare-cell').click();
          await wait(() => el('cell-match').textContent !== '');
          comparisons.push({ name, matches: el('cell-match').textContent.startsWith(expected) &&
            el('basis-reference').value === JSON.stringify(packet,null,2) });
        };
        const shifted = structuredClone(reference);
        shifted.sites.reverse();
        const periodicAxis = reference.periodic.findIndex(Boolean);
        if (periodicAxis < 0) throw Error('CELL_COMPARISON_MAP');
        shifted.sites[0].fractional[periodicAxis] += 1;
        const basis = el('orbital-declarations');
        basis.open = true;
        const basisRows = [...structure.sites].reverse().map((site,i) => ({ orbitalIndex: i+1,
          externalSite: i+1, siteId: site.id, label: 's', evidence: 'Browser fixture only' }));
        basisRows.push({ ...basisRows[0], orbitalIndex: basisRows.length+1, label: 'px' });
        const checkBasis = (cellInput, assignments) => {
          for (const [key, value] of [['orbital-cell',cellInput],['orbital-claims',assignments]]) {
            el(key).value = JSON.stringify(value);
            el(key).dispatchEvent(new Event('input'));
            if (el('orbital-report').textContent) throw Error('STALE_ORBITAL');
          }
          el('review-orbitals').click();
          const report = JSON.parse(el('orbital-report').textContent);
          if (report.structureSHA256 !== inspected.structureSHA256 || report.modelAdmissionCount !== 0 ||
              report.structureId !== structure.id || report.sites.length !== structure.sites.length ||
              el('orbital-claims').value !== JSON.stringify(assignments)) throw Error('ORBITAL_BINDING');
          return report;
        };
        const declared = checkBasis(shifted,[...basisRows].reverse());
        const bandInput = el('projection-input');
        const weighted = basisRows.map((_,i) => i === 0 ? 0.25 : i === basisRows.length - 1 ? 0.5 : 0);
        const bandOne = { k:[0,0,0], spin:'up', band:1, energy:-2, weights:weighted };
        const draftBands = { binding: el('projection-pin').value, convention:'exclusive-diagonal-fractions@1',
          energyUnit:'eV', energyZero:'Authored reference', evidence:'Browser control only',
          rows:[bandOne,{...bandOne,band:2,energy:3},{...bandOne,spin:'down',energy:4},
            {...bandOne,k:[-0.5,0,0],energy:7}] };
        const loadBands = value => {
          bandInput.value = JSON.stringify(value);
          bandInput.dispatchEvent(new Event('input'));
          if (!el('projection-controls').hidden || el('projection-energy').textContent ||
              el('projection-comparison').rows.length || el('projection-caption').textContent ||
              el('projection-points').rows.length || el('projection-points-caption').textContent ||
              el('motion-values').rows.length) throw Error('STALE_BANDS');
          el('inspect-projection').click();
          if (bandInput.value !== JSON.stringify(value)) throw Error('BAND_DRAFT');
        };
        const pickBand = (key,value,expected) => {
          const control = el('projection-'+key);
          control.value = String(value);
          control.dispatchEvent(new Event('change'));
          if (control.value !== String(value) || el('projection-controls').hidden ||
              el('projection-energy').textContent !== expected+' eV relative to Authored reference') throw Error('BAND_CHOICE');
        };
        loadBands(draftBands);
        pickBand('site',basisRows[0].siteId,-2);
        pickBand('orbital',basisRows.length,-2);
        if (el('projection-meter').value !== 0.5 || !el('projection-share').textContent.includes('site total 0.75') ||
            !el('projection-share').textContent.includes('unprojected remainder 0.25')) throw Error('BAND_SHARE');
        const comparedBands = (part = 'projection-comparison') => Array.from(el(part).rows,
          row => Array.from(row.cells, cell => cell.textContent).join('|')).join('/');
        const points = () => comparedBands('projection-points');
        const absent = 'No supplied row for this band and spin';
        if (points() !== '[0,0,0] (selected)|-2|0.5|0.75|0.25/[-0.5,0,0]|7|0.5|0.75|0.25') throw Error('POINT_ROWS');
        if (comparedBands() !== '1 (selected)|-2|0.5|0.75|0.25/2|3|0.5|0.75|0.25') throw Error('BAND_TABLE');
        pickBand('orbital',1,-2);
        if (comparedBands() !== '1 (selected)|-2|0.25|0.75|0.25/2|3|0.25|0.75|0.25') throw Error('BAND_ORBITAL');
        pickBand('band',2,3);
        if (points() !== '[0,0,0] (selected)|3|0.25|0.75|0.25/[-0.5,0,0]|' + absent) throw Error('POINT_MISSING_BAND');
        if (comparedBands() !== '1|-2|0.25|0.75|0.25/2 (selected)|3|0.25|0.75|0.25') throw Error('BAND_SELECTION');
        pickBand('spin','down',4);
        if (points() !== '[0,0,0] (selected)|4|0.25|0.75|0.25/[-0.5,0,0]|' + absent) throw Error('POINT_MISSING_SPIN');
        if (comparedBands() !== '1 (selected)|4|0.25|0.75|0.25') throw Error('BAND_CHANNEL');
        pickBand('k','[-0.5,0,0]',7);
        if (points() !== '[0,0,0]|-2|0.25|0.75|0.25/[-0.5,0,0] (selected)|7|0.25|0.75|0.25') throw Error('POINT_MOVE');
        if (comparedBands() !== '1 (selected)|7|0.25|0.75|0.25') throw Error('BAND_POINT');
        for(const bad of [{energyUnit:'K'}, {rows:[bandOne,bandOne]}, {rows:[{...bandOne,weights:weighted.map(()=>1)}]}]) {
          loadBands({...draftBands,...bad});
          if (!el('projection-controls').hidden || el('projection-share').textContent) throw Error('BAND_INVALID');
        }
        loadBands(draftBands);
        phase = 'motion';
        const spinorBands = { binding: el('projection-pin').value, convention:'spinor-total-fractions@2',
          projectionSemantics:'exclusive-total-spinor-fractions', spinRepresentation:'total-spinor-no-axis',
          wavevectorConvention:'fractional-reciprocal-3d', energyUnit:'eV', energyZero:'Synthetic motion zero',
          sourceEvidence:{ calculationId:'synthetic:motion-ui', fileSHA256:'c'.repeat(64), note:'Synthetic UI metadata only.' },
          rows:[{ band:8, k:[0,0,0], energy:1.25, fractions:weighted }] };
        loadBands(spinorBands);
        if (!el('projection-spin').closest('label').hidden || !el('projection-share').textContent.includes('total spinor'))
          throw Error('MOTION_V2_PROJECTION');
        el('motion-example').click();
        const motionInput = el('motion-input');
        if (el('electronic-invalidation-cancel').disabled) throw Error('MOTION_PREVIEW_MISSING');
        el('check-motion').click();
        if (!el('motion-status').textContent.includes('Wait for the dependency preview') ||
            el('motion-values').rows.length) throw Error('MOTION_PENDING_REUSE');
        const syntheticMotion = JSON.parse(motionInput.value);
        if (syntheticMotion.context.crystalId !== structure.id || syntheticMotion.context.crystalSHA256 !== inspected.structureSHA256 ||
            syntheticMotion.context.sourceId !== spinorBands.sourceEvidence?.calculationId ||
            syntheticMotion.context.energyZero !== spinorBands.energyZero || syntheticMotion.context.bandIndex !== 8 ||
            syntheticMotion.context.spinState !== 'total-spinor-no-axis') throw Error('MOTION_EXAMPLE_BINDING');
        await settlePreview();
        el('check-motion').click();
        if (!el('motion-status').textContent.includes('Matched supplied metadata; arithmetic consistent') ||
            el('motion-values').rows.length !== 3 || !el('motion-status').textContent.includes('no physical verification'))
          throw Error('MOTION_MATCH');
        await loadDensityExample(inspected, 8);
        const densityEnvelope = JSON.parse(el('density-input').value);
        if (densityEnvelope.product.state.bandIndex !== 8 || densityEnvelope.product.state.kFractional.join(',') !== '0,0,0' ||
            !el('density-summary').textContent.includes('normalization residual') ||
            el('density-samples').rows.length !== 3 || el('density-plane-svg').childNodes.length < 2)
          throw Error('DENSITY_EXAMPLE_BINDING');
        const priorMotionRows = el('motion-values').rows.length;
        const invalidDensity = structuredClone(densityEnvelope);
        invalidDensity.product.productSHA256 = 'f'.repeat(64);
        el('density-input').value = JSON.stringify(invalidDensity);
        el('density-input').dispatchEvent(new Event('input'));
        if (el('density-samples').rows.length || el('density-plane-svg').childNodes.length ||
            el('motion-values').rows.length !== priorMotionRows || !el('projection-energy').textContent)
          throw Error('DENSITY_INPUT_INVALIDATION');
        await checkDensity(true);
        if (el('density-samples').rows.length || el('density-plane-svg').childNodes.length ||
            el('motion-values').rows.length !== priorMotionRows || el('projection-controls').hidden)
          throw Error('DENSITY_OPTIONAL_ERROR_PRESERVES_ORBITAL_AND_MOTION');
        await loadDensityExample(inspected, 8);
        el('projection-band').dispatchEvent(new Event('change'));
        if (el('density-samples').rows.length || el('density-plane-svg').childNodes.length ||
            el('motion-values').rows.length || !el('projection-energy').textContent)
          throw Error('DENSITY_BAND_SELECTION_INVALIDATION');
        const matchedProjectionEnergy = el('projection-energy').textContent;
        const matchedProjectionShare = el('projection-share').textContent;
        const foreignBand = structuredClone(syntheticMotion);
        foreignBand.context.bandIndex = 7; foreignBand.context.stateId = 'synthetic:band-7-state';
        foreignBand.gradient.context = foreignBand.context; foreignBand.velocity.context = foreignBand.context;
        for (const sample of foreignBand.finiteDifferences) sample.context = foreignBand.context;
        motionInput.value = JSON.stringify(foreignBand); motionInput.dispatchEvent(new Event('input'));
        await settlePreview();
        el('check-motion').click();
        if (!el('motion-status').textContent.includes('projection-k-or-band-mismatch') || el('motion-values').rows.length ||
            el('projection-energy').textContent !== matchedProjectionEnergy || el('projection-share').textContent !== matchedProjectionShare)
          throw Error('MOTION_FOREIGN_BAND_WITHHELD');
        const wrongMaterial = structuredClone(syntheticMotion);
        wrongMaterial.context.crystalSHA256 = 'd'.repeat(64);
        motionInput.value = JSON.stringify(wrongMaterial); motionInput.dispatchEvent(new Event('input'));
        if (el('motion-values').rows.length || el('projection-energy').textContent !== matchedProjectionEnergy)
          throw Error('MOTION_INPUT_INVALIDATION');
        await settlePreview();
        el('check-motion').click();
        if (!el('motion-status').textContent.includes('claim-crystal-or-structure-hash-mismatch') ||
            el('projection-energy').textContent !== matchedProjectionEnergy) throw Error('MOTION_MATERIAL_MISMATCH');
        motionInput.value = '{'; motionInput.dispatchEvent(new Event('input'));
        await settlePreview();
        el('check-motion').click();
        if (!el('motion-status').textContent.includes('Enter one electron-motion claim JSON object') ||
            el('projection-energy').textContent !== matchedProjectionEnergy || el('projection-controls').hidden)
          throw Error('MOTION_OPTIONAL_ERROR_PRESERVES_PROJECTION');
        loadBands(draftBands);
        checkBasis(shifted,basisRows);
        if (!el('projection-controls').hidden || el('projection-energy').textContent) throw Error('BAND_STALE_ORDER');
        loadBands(draftBands);
        if (!el('projection-controls').hidden || !el('projection-status').textContent.includes('original binding'))
          throw Error('BAND_REBIND');
        if (declared.decision !== 'complete-unverified' || declared.sites.at(-1).count !== 2 ||
            declared.ordered[0].orbitalIndex !== 1) throw Error('ORBITAL_ORDER');
        if (checkBasis(shifted, basisRows.slice(0,1)).decision !== 'blocked' ||
            checkBasis(shifted, [{...basisRows[0], siteId:'unknown'}]).assigned !== 0 ||
            checkBasis(shifted, [basisRows[0],basisRows[0]]).assigned !== 0 ||
            checkBasis({...shifted,structureId:'wrong'}, basisRows).assigned !== 0) throw Error('ORBITAL_BLOCKER');
        basis.open = false;
        await compare('MAP', shifted, 'Input sites map to retained row numbers (one-based): ' +
          reference.sites.map((_,i) => reference.sites.length - i).join(', ') + '.');
        await compare('IDENTITY', { ...reference, structureId: 'wrong' }, 'Cell comparison unsupported: source-identity-mismatch.');
        await compare('UNIT', { ...reference, lattice: { ...reference.lattice, unit: 'bohr' } }, 'Check the cell object, fields and size.');
        const changed = structuredClone(reference);
        changed.lattice.vectors[0][0] += 0.01;
        await compare('BASIS', changed, 'Cell comparison unsupported: cell-basis-mismatch.');
        shifted.sites[0] = shifted.sites[1];
        await compare('DUPLICATE', shifted, 'Cell comparison ambiguous: site-reused-in-correspondence.');
        await compare('MALFORMED', { ...reference, sites: [null, ...reference.sites.slice(1)] }, 'Check the cell object, fields and size.');
        const failures = comparisons.filter(item => !item.matches).map(item => item.name);
        if (failures.length) throw Error('CELL_COMPARISON_' + failures.join('_'));
      } else if (!el('basis-review').hidden || el('basis-reference').value) throw Error('STALE_REFERENCE');
      const retainedReference = reference && { structureId: reference.structureId, periodic: reference.periodic,
        lattice: reference.lattice, sites: reference.sites };
      cells.push({ structureId: structure.id, hash: inspected.structureSHA256, sites: structure.sites.length,
        reference: retainedReference });
      const line = el('electronic'), links = [...line.querySelectorAll('a')];
      const disclosure = line.querySelector('details');
      const rows = [...(disclosure?.querySelectorAll('tbody tr') ?? [])];
      if (line.hidden) throw Error('CATALOGUE_PANEL_HIDDEN');
      if (!disclosure) throw Error('CATALOGUE_DETAILS_MISSING');
      const names = rows.map(row => row.cells[0]?.textContent ?? '');
      if (new TextEncoder().encode(disclosure.outerHTML).length > 8192) throw Error('CATALOGUE_RENDER_LIMIT');
      const expectedNames = ['File availability','Admission','Article identity and attribution','Declared terms','Member scope and custody',
        'Redistribution and operator limits','NIST reference','Geometry and site order',
        'Spin and orbital basis','Energy reference and bands','k-grid, weights and transport','Use decision'];
      if (rows.length !== expectedNames.length || new Set(names).size !== expectedNames.length ||
          expectedNames.some(name => !names.includes(name))) throw Error('CATALOGUE_ROW_NAMES');
      const evidence = new Map(rows.map(row => [row.cells[0].textContent, row.cells[1].textContent]));
      if (!el('run').disabled || el('result').textContent) throw Error('CATALOGUE_EXECUTION_STATE');
      if (!evidence.get('Admission').includes('0 electronic models admitted')) throw Error('CATALOGUE_MODEL_ADMISSION');
      if (!evidence.get('Article identity and attribution').includes('article 12473168') ||
          !evidence.get('Declared terms').includes('DataCite registry declares cc-by-4.0') ||
          !evidence.get('Declared terms').includes('Figshare licence ID, name and URL are null') ||
          !evidence.get('Redistribution and operator limits').includes('No electronic model is admitted.')) throw Error('CATALOGUE_SOURCE_RIGHTS_BOUNDARY');
      if (!evidence.get('Geometry and site order').includes(structure.sites.length + ' sites')) throw Error('CATALOGUE_SITE_COUNT');
      if (!evidence.get('Spin and orbital basis').includes('Unknown')) throw Error('CATALOGUE_PHASE');
      if (!evidence.get('Energy reference and bands').includes('Unavailable')) throw Error('CATALOGUE_BANDS');
      if (!evidence.get('k-grid, weights and transport').includes('weighted mesh')) throw Error('CATALOGUE_TRANSPORT');
      if (candidates.has(id)) {
        if (!evidence.get('Member scope and custody').includes('Member identity') ||
            !evidence.get('Member scope and custody').includes('file ' + candidates.get(id))) throw Error('CATALOGUE_MEMBER_SCOPE');
        const reference = references.get(id);
        if (!evidence.get('File availability').includes('Filename ' + candidates.get(id) + ' (' + reference.bytes + ' bytes)') ||
            !evidence.get('File availability').includes('archive not opened or staged') ||
            !evidence.get('NIST reference').includes(reference.gap) || !evidence.get('NIST reference').includes('optB88-vdW') ||
            links.length !== 2 || links[0].href !== reference.url ||
            links[1].href !== 'https://doi.org/10.6084/m9.figshare.12473168.v1') throw Error('CANDIDATE_INDEX');
      } else if (!evidence.get('File availability').includes('No filename match in the three JARVIS-WTB 3D v1 lists.') ||
          !evidence.get('NIST reference').includes('No NIST electronic reference') || links.length !== 0) throw Error('CANDIDATE_ABSENT');
      if (!candidates.has(id) && !evidence.get('Member scope and custody').includes('No article member is indexed')) throw Error('CATALOGUE_UNLISTED_SCOPE');
      phase = 'eligibility-' + id;
      if (el('inspect-eligibility').disabled) throw Error('ELIGIBILITY_SELECTION');
      await settlePreview();
      el('inspect-eligibility').click();
      await wait(() => !!el('eligibility-report').textContent || el('eligibility-status').textContent.includes('unavailable'));
      const exported = JSON.parse(el('eligibility-report').textContent);
      if (exported.schema !== 'retained-electronic-inspection-export@1' || exported.method !== 'JARVIS-WTB 3D v1' ||
          exported.report.selection.structureId !== structure.id || exported.report.modelAdmissionCount !== 0 ||
          exported.report.scope.includes('archives unopened') === false ||
          (candidates.has(id) ? exported.report.candidateFileId !== candidates.get(id) || exported.report.decision !== 'prerequisites-incomplete'
            : exported.report.candidateFileId !== null || exported.report.decision !== 'ineligible')) throw Error('ELIGIBILITY_PARITY');
      const status = el('eligibility-status').textContent;
      if (!status.includes(exported.report.blockerCount + ' failed progress rows') || status.includes(' blockers'))
        throw Error('ELIGIBILITY_PROGRESS_LABEL');
      const context = el('capability-context').textContent;
      if (candidates.has(id)
          ? exported.report.referenceOnlyPrerequisites?.length !== 6 ||
            !status.includes('6 unresolved reference-only verification obligations') ||
            !status.includes('do not establish permission or clearance') ||
            !context.includes('6 unresolved reference-only verification obligations')
          : exported.report.referenceOnlyPrerequisites !== undefined ||
            !status.includes('reference-only obligations not evaluated (no exact candidate)') ||
            !context.includes('reference-only obligations not evaluated (no exact candidate)'))
        throw Error('ELIGIBILITY_REFERENCE_ONLY_SCOPE');
      const rights = exported.report.rights;
      if (candidates.has(id) ? !rights || rights.sourceArticle !== 12473168 || rights.doi !== '10.6084/m9.figshare.12473168.v1' ||
          rights.dataCiteDeclaration?.identifier !== 'cc-by-4.0' || rights.figshareLicense?.licenseId !== null ||
          rights.articleTitle !== null || rights.articleCreators !== null || rights.memberScopeStatus !== 'unverified' ||
          rights.redistribution !== 'not-established' : rights !== undefined) throw Error('ELIGIBILITY_RIGHTS_SCOPE');
      el('export-eligibility').click();
      if (!el('eligibility-status').textContent.includes('No saved project is required')) throw Error('ELIGIBILITY_EXPORT');
      eligibility.push({ id, decision: exported.report.decision, candidateFileId: exported.report.candidateFileId,
        blockers: exported.report.blockerCount, modelAdmissionCount: exported.report.modelAdmissionCount });
      if (id === 'JVASP-1002') {
        phase = 'product-selection';
        productSelectionVerified = await inspectSelectedProducts(inspected);
        const ids = structure.sites.map(site => site.id);
        const reference = el('eligibility-sites').textContent;
        if (!reference.includes(id) || !reference.endsWith(JSON.stringify(ids))) throw Error('SITE_REFERENCE');
        const input = el('eligibility-inputs');
        const archive = { sourceArticle: 12473168, fileId: 23102750, bytes: 1670211, sha256: 'a'.repeat(64) };
        for (const [patch, expected] of [[{fileId:23102543,bytes:0}, 'fileId must match 23102750'],
            [{sha256:'1'.repeat(32)}, 'sha256 requires 64'], [{}, 'Only SHA-256 syntax was checked']]) {
          const draft = JSON.stringify({archive:{...archive,...patch}});
          input.value = draft;
          input.dispatchEvent(new Event('input'));
          if (el('eligibility-checks').textContent || el('eligibility-report').textContent) throw Error('STALE_ARCHIVE');
          el('inspect-eligibility').click();
          await wait(() => !!el('eligibility-report').textContent);
          const report = JSON.parse(el('eligibility-report').textContent).report;
          const message = el('eligibility-checks').textContent;
          if (input.value !== draft || !message.includes(expected) || !message.includes('rights (missing)') ||
              (patch.bytes === 0 && !message.includes('bytes must match 1670211')) ||
              report.modelAdmissionCount !== 0 || report.decision !== 'prerequisites-incomplete') throw Error('ARCHIVE_DETAIL');
        }
        for (const unit of ['kg', '°C', 'unknown', 'eV']) {
          const claim = JSON.stringify({ energySpin: { energyUnit: unit, energyZero: 'unknown',
            spinConvention: 'unknown', evidence: 'UI fixture declaration only' } });
          input.value = claim;
          input.dispatchEvent(new Event('input'));
          if (el('eligibility-checks').textContent || el('eligibility-report').textContent) throw Error('STALE_ENERGY');
          el('inspect-eligibility').click();
          await wait(() => !!el('eligibility-report').textContent);
          const value = JSON.parse(el('eligibility-report').textContent).report;
          const state = unit === 'eV' ? 'unverified' : 'incompatible';
          if (value.modelAdmissionCount !== 0 || value.decision !== 'prerequisites-incomplete' ||
              input.value !== claim || !el('eligibility-checks').textContent.includes('energySpin (' + state + ')') ||
              (unit !== 'eV' && !el('eligibility-checks').textContent.includes('exactly eV'))) throw Error('ENERGY_UNIT');
        }
        for (const [x, state, extra] of [['-0', 'incompatible'], ['1e-12', 'unverified'],
          ['1e-12', 'incompatible', { validated: true }], ['1e-12', 'incompatible', { alternativeWeight: -1 }]]) {
          const draft = JSON.stringify({
            orbitalOrder: { siteIds: [...ids].reverse(), evidence: 'fixture order only' },
            grid: { definition: 'explicit-weighted-kpoints', evidence: 'fixture weights only',
              ...(extra?.validated ? extra : {}),
              points: [{ fractional: [0,0,0], weight: 0.25 },
                { fractional: ['TEST_X',0,0], weight: 0.75, ...(extra?.alternativeWeight ? extra : {}) }] }
          }).replace('"TEST_X"', x);
          input.value = draft;
          input.dispatchEvent(new Event('input'));
          if (el('eligibility-checks').textContent || el('eligibility-report').textContent ||
              !el('export-eligibility').disabled) throw Error('STALE_GRID_CHECK');
          el('inspect-eligibility').click();
          await wait(() => !!el('eligibility-report').textContent);
          const inspected = JSON.parse(el('eligibility-report').textContent).report;
          const summary = el('eligibility-checks').textContent;
          if (input.value !== draft || reference !== el('eligibility-sites').textContent ||
              inspected.modelAdmissionCount !== 0 || inspected.decision !== 'prerequisites-incomplete' ||
              !summary.includes('orbitalOrder (unverified)') || !summary.includes('grid (' + state + ')') ||
              (x === '-0' && !summary.includes('Repeated fractional')) ||
              (extra?.validated && !summary.includes('Unexpected field'))) throw Error('GRID_CHECK');
        }
        input.value = '{}';
        input.dispatchEvent(new Event('input'));
        const motionCell = { structureId: structure.id, sourceRecord: structure.provenance.sources[0].originalRecord,
          periodic: structure.periodic, lattice: { unit:'angstrom', convention:'row_vectors', vectors:structure.lattice.vectors },
          sites: structure.sites.map(site => ({ id:site.id, element:site.species[0].element, fractional:site.fractional })) };
        const motionAssignments = structure.sites.map((site,index) => ({ orbitalIndex:index+1, siteId:site.id,
          externalSite:index+1, label:'s', evidence:'Synthetic browser fixture basis only.' }));
        for (const [part,value] of [['orbital-cell',motionCell],['orbital-claims',motionAssignments]]) {
          el(part).value = JSON.stringify(value); el(part).dispatchEvent(new Event('input'));
        }
        el('review-orbitals').click();
        const motionFractions = motionAssignments.map(() => 0.25 / motionAssignments.length);
        const selectionV2 = { binding:el('projection-pin').value, convention:'spinor-total-fractions@2',
          projectionSemantics:'exclusive-total-spinor-fractions', spinRepresentation:'total-spinor-no-axis',
          wavevectorConvention:'fractional-reciprocal-3d', energyUnit:'eV', energyZero:'Synthetic selection zero',
          sourceEvidence:{ calculationId:'synthetic:selection-invalidation', fileSHA256:'e'.repeat(64), note:'Synthetic metadata only.' },
          rows:[{ band:9, k:[0,0,0], energy:2.5, fractions:motionFractions }] };
        el('projection-input').value = JSON.stringify(selectionV2); el('projection-input').dispatchEvent(new Event('input'));
        el('inspect-projection').click(); el('motion-example').click();
        await settlePreview();
        el('check-motion').click();
        await loadDensityExample(inspected, 9);
        if (!el('motion-status').textContent.includes('Matched supplied metadata; arithmetic consistent') ||
            el('motion-values').rows.length !== 3) throw Error('MOTION_SELECTION_SETUP');
        el('structure').value = ''; el('structure').dispatchEvent(new Event('input'));
        if (el('motion-values').rows.length || !el('projection-controls').hidden ||
            !el('motion-status').textContent.includes('No motion claim checked') || el('density-samples').rows.length ||
            el('density-plane-svg').childNodes.length) throw Error('MOTION_SELECTION_INVALIDATION');
      }
    }
  }
  if (seen.size !== 28 || eligibility.length !== 28 || eligibility.filter(row => row.candidateFileId !== null).length !== 3 ||
      eligibility.filter(row => row.candidateFileId === null).length !== 25) throw Error('ELIGIBILITY_COUNTS');
  filter('');
  choose('JVASP-1002');
  el('eligibility-inputs').value = JSON.stringify({ unsupportedEvidenceField: { claimed: true } });
  el('eligibility-inputs').dispatchEvent(new Event('input'));
  el('inspect-eligibility').click();
  await wait(() => !!el('eligibility-report').textContent);
  const unknownField = JSON.parse(el('eligibility-report').textContent).report;
  if (unknownField.progress.find(row => row.prerequisite === 'input schema')?.state !== 'incompatible' ||
      unknownField.modelAdmissionCount !== 0) throw Error('ELIGIBILITY_UNKNOWN_FIELD');
  el('eligibility-inputs').value = '{}';
  el('eligibility-inputs').dispatchEvent(new Event('input'));
  if (el('eligibility-report').textContent || !el('export-eligibility').disabled) throw Error('ELIGIBILITY_STALE_INPUT');
  const byIndex = value => {
    el('wtb').value = value;
    el('wtb').dispatchEvent(new Event('input'));
    return [...el('structure').options].slice(1).map(option => option.value.split(':').at(-2));
  };
  filter('');
  const listed = byIndex('listed');
  if (listed.length !== 3 || listed.some(id => !candidates.has(id)) || !el('wtb-count').textContent.includes('3 of 28'))
    throw Error('INDEX');
  const catalogue = el('method-catalogue');
  phase = 'method-catalogue';
  catalogue.open = true;
  const totals = el('method-totals').textContent;
  if (catalogue.hidden || !totals.endsWith('28 requested · 28 retained · 3 exact filenames · 25 missing filenames · 0 archives inspected · 0 verified orbital records · 0 models admitted · 0 physically validated'))
    throw Error('METHOD_DENOMINATOR');
  const allRecords = [...el('method-rows').rows];
  if (allRecords.length !== 28 || new Set(allRecords.map(row => row.cells[0].textContent)).size !== 28)
    throw Error('METHOD_RECORD_COUNT');
  for (const row of allRecords) {
    const button = row.querySelector('button'), id = button.textContent;
    if (!seen.has(id) || row.cells[2].textContent !== String(candidates.get(id) ?? 'Missing') ||
        !row.cells[3].textContent.includes(candidates.has(id) ? 'Archive unopened' : 'No exact filename'))
      throw Error('METHOD_BLOCKER');
    button.click();
    if (!el('structure').value.endsWith(':' + id + ':structure') || !el('method-selected').textContent.includes(id + ' · ') ||
        el('structure').options.length !== 29 || el('method-totals').textContent !== totals ||
        el('eligibility-report').textContent || !el('export-eligibility').disabled) throw Error('METHOD_IDENTITY');
  }
  catalogue.open = false;
  phase = 'candidate-file-and-element-search';
  const lookupRows = query => {
    el('record-query').value = query;
    el('record-query').dispatchEvent(new Event('input'));
    return [...el('structure').options].slice(1).map(option => option.value.split(':').at(-2));
  };
  byIndex('');
  for (const [record, fileId] of candidates) {
    if (lookupRows('File: ' + fileId).join(',') !== record || el('structure').value ||
        el('method-totals').textContent !== totals) throw Error('FILE_LOOKUP');
    choose(record);
    if (lookupRows('file:' + String(fileId).slice(0,-1)).length || el('structure').value ||
        !el('electronic').hidden || !el('run').disabled) throw Error('FILE_PREFIX');
  }
  const binaryOxides = lookupRows('only: O Ti Ti');
  if (!binaryOxides.includes('JVASP-5') || !binaryOxides.includes('JVASP-104') ||
      binaryOxides.length >= 6 || el('structure').value || !el('run').disabled) throw Error('BINARY_SCOPE');
  const smallCells = lookupRows('sites:2..6');
  if (!smallCells.includes('JVASP-5') || !smallCells.includes('JVASP-1002') ||
      !smallCells.includes('JVASP-48') || lookupRows('sites:6..2').length ||
      lookupRows('sites:02').length || lookupRows('only:TiO2').length) throw Error('SITE_RANGE');
  if (lookupRows('sites:2').includes('JVASP-5') || !lookupRows('sites:6').includes('JVASP-5'))
    throw Error('SITE_COUNT');
  const oxides = lookupRows('elements: o Ti Ti');
  if (oxides.length !== 6 || !oxides.includes('JVASP-5') || !oxides.includes('JVASP-104') ||
      byIndex('listed').join(',') !== 'JVASP-5') throw Error('ELEMENT_INTERSECTION');
  byIndex('');
  if (lookupRows('elements:C').length !== 2 || lookupRows('elements:Ca Ti').length !== 2 ||
      lookupRows('elements:O Fe Li P').length !== 2) throw Error('ELEMENT_SCOPE');
  byIndex('listed');
  if (lookupRows('elements:C').join(',') !== 'JVASP-48' ||
      lookupRows('elements:Si').join(',') !== 'JVASP-1002') throw Error('ELEMENT_SYMBOL');
  filter('Si');
  if (lookupRows('file:' + candidates.get('JVASP-5')).length) throw Error('FILE_FORMULA');
  filter('');
  for (const query of ['elements:', 'elements:TiO2', 'file:', 'file:0123', 'file:1e5', 'elements:<x>'])
    if (lookupRows(query).length) throw Error('INVALID_QUERY');
  if (lookupRows('').length !== 3 || el('method-totals').textContent !== totals) throw Error('CLEAR_QUERY');
  phase = 'index-intersection';
  byIndex('listed');
  filter('Si');
  if (el('structure').options.length !== 2) throw Error('INTERSECTION');
  choose('JVASP-1002');
  if (!el('electronic').textContent.includes('Filename 23102750 (1670211 bytes) is indexed')) throw Error('SIZE');
  const absentSi = byIndex('absent');
  if (absentSi.length !== 1 || candidates.has(absentSi[0]) || !el('electronic').hidden || !el('run').disabled)
    throw Error('STALE_INDEX');
  filter('');
  if (el('structure').options.length !== 26) throw Error('INDEX_COMPLEMENT');
  byIndex('listed');
  el('h').value = '0'; el('k').value = '1'; el('l').value = '0';
  el('screen').click();
  await wait(() => !el('screen-panel').hidden);
  const indexedCells = [...el('screen-rows').rows].map(row => row.dataset.structureId.split(':').at(-2));
  if (indexedCells.join(',') !== listed.join(',') || el('result').textContent) throw Error('INDEX_SCOPE');
  byIndex('');
  if (!el('screen-panel').hidden || el('screen-rows').rows.length) throw Error('INDEX_RESET');
  phase = 'screen';
  filter('');
  const indices = (h,k,l) => {
    for (const [name,value] of [['h',h],['k',k],['l',l]]) {
      el(name).value = String(value); el(name).dispatchEvent(new Event('input'));
    }
  };
  indices(0,0,0); el('screen').click();
  await wait(() => el('status').textContent.includes('primitive integer'));
  if (!el('screen-panel').hidden || el('screen-rows').rows.length || !el('run').disabled) throw Error('SELECTION');
  indices(0,1,0); el('screen').click();
  await wait(() => !el('screen-panel').hidden);
  const screened = [...el('screen-rows').rows].map(row => ({ id: row.dataset.structureId,
    sites: Number(row.cells[1].textContent), eligible: row.dataset.applicable === 'true', reason: row.cells[2].textContent }));
  if (!el('screen-summary').textContent.includes('25 of 28') || !el('run').disabled ||
      el('result').textContent || el('preview').textContent) throw Error('AUTO_RUN');
  el('eligible-only').click();
  if (el('screen-rows').rows.length !== 25 || [...el('screen-rows').rows].some(r => r.dataset.applicable !== 'true'))
    throw Error('SELECTION');
  el('eligible-only').click();
  phase = 'compare';
  if (el('compare').disabled) throw Error('SELECTION');
  const digestPrototype = Object.getPrototypeOf(crypto.subtle);
  const digestDescriptor = Object.getOwnPropertyDescriptor(digestPrototype, 'digest');
  const nativeDigest = digestPrototype.digest;
  let holdNextDigest = true, releaseHeldDigest;
  Object.defineProperty(digestPrototype, 'digest', { ...digestDescriptor, value: function (...args) {
    if (!holdNextDigest) return nativeDigest.apply(this, args);
    holdNextDigest = false;
    return new Promise((resolve, reject) => {
      releaseHeldDigest = () => nativeDigest.apply(this, args).then(resolve, reject);
    });
  } });
  const historyBeforeSelectionRace = localStorage.getItem(historyKey);
  el('compare').click();
  await wait(() => typeof releaseHeldDigest === 'function');
  const selectedStructure = id => {
    const option = [...el('structure').options].find(item => item.value.endsWith(':' + id + ':structure'));
    if (!option) throw Error('SELECTION');
    return option.value;
  };
  const selectionA = selectedStructure('JVASP-104'), selectionB = selectedStructure('JVASP-101');
  el('structure').value = selectionA; el('structure').dispatchEvent(new Event('input'));
  el('structure').value = selectionB; el('structure').dispatchEvent(new Event('input'));
  el('structure').value = selectionA; el('structure').dispatchEvent(new Event('input'));
  const switchedBackBeforeRelease = el('structure').value === selectionA;
  releaseHeldDigest();
  await wait(() => el('comparison').textContent.includes('stopped'));
  const staleSelectionRaceBlocked = switchedBackBeforeRelease && !el('comparison-export').value &&
    localStorage.getItem(historyKey) === historyBeforeSelectionRace &&
    ![...el('screen-rows').rows].some(row => row.dataset.state === 'completed') &&
    !el('result').textContent && el('run').disabled;
  Object.defineProperty(digestPrototype, 'digest', digestDescriptor);
  if (!staleSelectionRaceBlocked) throw Error('SELECTION_A_B_A_STALE_WRITE');
  el('formula').value = ''; el('formula').dispatchEvent(new Event('input'));
  el('screen').click();
  await wait(() => !el('screen-panel').hidden);
  el('compare').click();
  await wait(() => el('comparison').textContent.includes('25 completed'), 90000);
  const explicitComparisonAfterRace = [...el('screen-rows').rows].filter(row => row.dataset.state === 'completed').length === 25 &&
    !el('result').textContent && JSON.parse(el('comparison-export').value).rows.filter(row => row.status === 'completed').length === 25;
  if (!explicitComparisonAfterRace) throw Error('SELECTION_A_B_A_RECOVERY');
  filter('');
  el('screen').click();
  await wait(() => !el('screen-panel').hidden);
  el('export-comparison').click();
  const withheldExport = JSON.parse(el('comparison-export').value);
  if (withheldExport.rows.filter(row => row.status === 'withheld').length !== 25 ||
      withheldExport.rows.filter(row => row.status === 'excluded').length !== 3 ||
      withheldExport.rows.some(row => row.status === 'withheld' &&
        row.inputs?.projection?.operatorInput?.millerIndices?.join(',') !== '0,1,0')) throw Error('EXPORT_WITHHELD');
  el('compare').click(); el('cancel').click();
  await wait(() => el('comparison').textContent.includes('stopped'));
  if (el('compare').disabled || el('screen-rows').querySelector('details') || !el('save').disabled)
    throw Error('SELECTION');
  el('export-comparison').click();
  const cancelledExport = JSON.parse(el('comparison-export').value);
  if (cancelledExport.schema !== 'retained-plane-comparison-rows@1' || cancelledExport.rows.length !== 28 ||
      cancelledExport.rows.filter(row => row.status === 'cancelled').length !== 0 ||
      cancelledExport.rows.filter(row => row.status === 'withheld').length !== 25 ||
      cancelledExport.rows.filter(row => row.status === 'excluded').length !== 3 ||
      cancelledExport.rows.some(row => row.status === 'withheld' && row.reason !== 'comparison-cancelled-before-dispatch'))
    throw Error('EXPORT_CANCELLED_BEFORE_DISPATCH');
  const cancelAfterFirstCompleted = new Promise((resolve, reject) => {
    const observer = new MutationObserver(() => {
      if (![...el('screen-rows').rows].some(row => row.dataset.state === 'completed')) return;
      observer.disconnect(); clearTimeout(timer); el('cancel').click(); resolve();
    });
    const timer = setTimeout(() => { observer.disconnect(); reject(Error('TIMEOUT')); }, 40000);
    observer.observe(el('screen-rows'), { childList: true, subtree: true, attributes: true });
  });
  el('compare').click();
  await cancelAfterFirstCompleted;
  await wait(() => el('comparison').textContent.includes('stopped'));
  el('export-comparison').click();
  const interruptedExport = JSON.parse(el('comparison-export').value);
  const interruptedCompleted = interruptedExport.rows.filter(row => row.status === 'completed');
  const interruptedCancelled = interruptedExport.rows.filter(row => row.status === 'cancelled');
  const interruptedWithheld = interruptedExport.rows.filter(row => row.status === 'withheld');
  if (interruptedCompleted.length < 1 || interruptedCancelled.length < 1 ||
      interruptedCompleted.some(row => !row.output || row.reason !== null) ||
      interruptedCancelled.some(row => row.output !== null || row.reason !== 'comparison-cancelled-after-dispatch') ||
      interruptedWithheld.some(row => row.reason !== 'comparison-cancelled-before-dispatch') ||
      interruptedExport.rows.filter(row => row.status === 'excluded').length !== 3)
    throw Error('EXPORT_CANCELLED_AFTER_DISPATCH');
  const interruptedCounts = { completed: interruptedCompleted.length, cancelled: interruptedCancelled.length,
    withheld: interruptedWithheld.length, excluded: interruptedExport.rows.filter(row => row.status === 'excluded').length };
  const partialStatus = el('comparison').textContent;
  const partialSnapshotNoAutorun = el('result').textContent === '' && el('run').disabled &&
    partialStatus.includes('1 completed retained') && partialStatus.includes('cancelled') && partialStatus.includes('pending');
  if (!partialSnapshotNoAutorun || interruptedCompleted.length !== 1 || interruptedCancelled.length !== 1 ||
      interruptedWithheld.length !== 23 || !interruptedExport.rows.every(row =>
        row.status !== 'completed' || (row.output && row.inputs && /^[a-f0-9]{64}$/.test(row.output.sha256))))
    throw Error('PARTIAL_SNAPSHOT_STATUS');
  el('retain-comparison').click();
  phase = 'partial-store';
  await wait(() => el('status').textContent.startsWith('Local history saved.'));
  const partialEnvelope = JSON.parse(localStorage.getItem(historyKey));
  const partialStored = partialEnvelope.body.rows.filter(row => row.state === 'completed').length === 1 &&
    partialEnvelope.body.rows.filter(row => row.state === 'cancelled').length === 1 &&
    partialEnvelope.body.rows.filter(row => row.state === 'pending').length === 23 &&
    partialEnvelope.body.rows.filter(row => row.state === 'excluded').length === 3;
  const storageMethods = { get: Storage.prototype.getItem, set: Storage.prototype.setItem,
    remove: Storage.prototype.removeItem };
  let deniedWrite = false, deniedRead = false, deniedRemove = false;
  Storage.prototype.setItem = function (key, value) {
    if (key === historyKey && deniedWrite) throw new DOMException('Synthetic quota boundary', 'QuotaExceededError');
    return storageMethods.set.call(this, key, value);
  };
  Storage.prototype.getItem = function (key) {
    if (key === historyKey && deniedRead) throw new DOMException('Synthetic storage boundary', 'SecurityError');
    return storageMethods.get.call(this, key);
  };
  Storage.prototype.removeItem = function (key) {
    if (key === historyKey && deniedRemove) throw new DOMException('Synthetic storage boundary', 'SecurityError');
    return storageMethods.remove.call(this, key);
  };
  const priorHistory = storageMethods.get.call(localStorage, historyKey);
  const liveBeforeStorageFaults = [...el('screen-rows').rows].map(row => [row.dataset.structureId,
    row.dataset.state, row.cells[3].firstChild.textContent]);
  phase = 'storage-write-failure';
  deniedWrite = true; el('retain-comparison').click();
  await wait(() => el('status').textContent.startsWith('Local comparison history could not be saved.'));
  deniedWrite = false;
  const writeFailurePreserved = storageMethods.get.call(localStorage, historyKey) === priorHistory &&
    JSON.stringify([...el('screen-rows').rows].map(row => [row.dataset.structureId,
      row.dataset.state, row.cells[3].firstChild.textContent])) === JSON.stringify(liveBeforeStorageFaults);
  phase = 'storage-read-failure';
  deniedRead = true; el('restore-comparison').click();
  await wait(() => el('status').textContent.startsWith('Local history storage is unavailable.'));
  deniedRead = false;
  const readFailureInert = storageMethods.get.call(localStorage, historyKey) === priorHistory &&
    JSON.stringify([...el('screen-rows').rows].map(row => [row.dataset.structureId,
      row.dataset.state, row.cells[3].firstChild.textContent])) === JSON.stringify(liveBeforeStorageFaults) &&
    !el('result').textContent && el('run').disabled;
  phase = 'storage-remove-failure';
  deniedRemove = true; el('forget-comparison').click(); deniedRemove = false;
  const removeFailureIncomplete = storageMethods.get.call(localStorage, historyKey) === priorHistory &&
    el('status').textContent.includes('storage is unavailable') && el('comparison').textContent.includes('removal could not be confirmed') &&
    ![...el('screen-rows').rows].some(row => row.textContent.includes('Untrusted retained history')) &&
    JSON.stringify([...el('screen-rows').rows].map(row => [row.dataset.structureId,
      row.dataset.state, row.cells[3].firstChild.textContent])) === JSON.stringify(liveBeforeStorageFaults) &&
    storageMethods.get.call(localStorage, sentinelKey) === 'keep-this';
  const recoveredRead = storageMethods.get.call(localStorage, historyKey);
  const recoveryInert = recoveredRead === priorHistory && !el('result').textContent && el('run').disabled &&
    JSON.stringify([...el('screen-rows').rows].map(row => [row.dataset.structureId,
      row.dataset.state, row.cells[3].firstChild.textContent])) === JSON.stringify(liveBeforeStorageFaults);
  Storage.prototype.getItem = storageMethods.get; Storage.prototype.setItem = storageMethods.set;
  Storage.prototype.removeItem = storageMethods.remove;
  if (!writeFailurePreserved || !readFailureInert || !removeFailureIncomplete || !recoveryInert)
    throw Error('STORAGE_FAILURE_CONTRACT');
  el('forget-comparison').click();
  const recoveredForget = storageMethods.get.call(localStorage, historyKey) === null &&
    el('status').textContent.includes('forgotten');
  el('retain-comparison').click();
  await wait(() => el('status').textContent.startsWith('Local history saved.'));
  const successfulWriteAfterRecovery = !!storageMethods.get.call(localStorage, historyKey);
  const storageFaults = { writeFailurePreserved, readFailureInert, removeFailureIncomplete, recoveryInert,
    recoveredForget, successfulWriteAfterRecovery, quotaException: true, existingRecordPreserved: true,
    unrelatedKeyPreserved: true };
  const staleDigestEnvelope = { ...partialEnvelope, sha256: '0'.repeat(64) };
  localStorage.setItem(historyKey, JSON.stringify(staleDigestEnvelope));
  const liveDisplayBeforeReject = [...el('screen-rows').rows].map(row => [row.dataset.structureId,
    row.dataset.state, row.cells[3].firstChild.textContent,
    [...row.querySelectorAll('details')].map(detail => detail.textContent)]);
  phase = 'partial-digest';
  el('restore-comparison').click();
  await wait(() => el('status').textContent.startsWith('History rejected.'));
  const noUntrustedHistory = () => ![...el('screen-rows').rows].some(row =>
    [...row.querySelectorAll('summary')].some(summary => summary.textContent === 'Untrusted retained history'));
  const liveDisplayStillPresent = () => JSON.stringify([...el('screen-rows').rows].map(row => [row.dataset.structureId,
    row.dataset.state, row.cells[3].firstChild.textContent,
    [...row.querySelectorAll('details')].map(detail => detail.textContent)])) === JSON.stringify(liveDisplayBeforeReject);
  const digestRejected = noUntrustedHistory() && liveDisplayStillPresent();
  el('forget-comparison').click();
  const staleSiteBody = structuredClone(partialEnvelope.body);
  staleSiteBody.rows[0].sites++;
  localStorage.setItem(historyKey, JSON.stringify({ body: staleSiteBody,
    sha256: await sha256Text(canonicalPackJson(staleSiteBody)) }));
  phase = 'partial-site';
  el('restore-comparison').click();
  await wait(() => el('status').textContent.startsWith('History rejected.'));
  const sourceSiteRejected = noUntrustedHistory() && liveDisplayStillPresent();
  el('retain-comparison').click();
  phase = 'partial-recall';
  await wait(() => el('status').textContent.startsWith('Local history saved.'));
  const liveBeforePartialRecall = [...el('screen-rows').rows].map(row => [row.dataset.structureId,
    row.dataset.state, row.cells[3].firstChild.textContent]);
  el('restore-comparison').click();
  await wait(() => el('status').textContent === 'History inspected. No calculation ran.');
  const recalledPartialInertly = el('result').textContent === '' && el('run').disabled &&
    JSON.stringify([...el('screen-rows').rows].map(row => [row.dataset.structureId, row.dataset.state,
      row.cells[3].firstChild.textContent])) === JSON.stringify(liveBeforePartialRecall) &&
    [...el('screen-rows').rows].filter(row => [...row.querySelectorAll('summary')]
      .some(summary => summary.textContent === 'Untrusted retained history')).length === 1;
  if (!partialStored) throw Error('PARTIAL_HISTORY_SHAPE');
  if (!digestRejected) throw Error('PARTIAL_DIGEST_REJECTION');
  if (!sourceSiteRejected) throw Error('PARTIAL_SOURCE_SITE_REJECTION');
  if (el('result').textContent !== '' || !el('run').disabled) throw Error('PARTIAL_RECALL_ACTIVE_RESULT');
  if (JSON.stringify([...el('screen-rows').rows].map(row => [row.dataset.structureId, row.dataset.state,
      row.cells[3].firstChild.textContent])) !== JSON.stringify(liveBeforePartialRecall))
    throw Error('PARTIAL_RECALL_LIVE_ROWS_CHANGED');
  if ([...el('screen-rows').rows].filter(row =>
    [...row.querySelectorAll('summary')].some(summary => summary.textContent === 'Untrusted retained history')).length !== 1)
    throw Error('PARTIAL_RECALL_HISTORY_COUNT');
  if (!recalledPartialInertly) throw Error('PARTIAL_RECALL_INERT');
  el('forget-comparison').click();
  phase = 'compare-resume';
  el('compare').click();
  if (el('comparison-export').value) throw Error('EXPORT_NEXT_RUN_INVALIDATION');
  await wait(() => el('comparison').textContent.includes('25 completed'), 90000);
  const compared = [...el('screen-rows').rows].map(row => ({
    id: row.dataset.structureId, distance: row.cells[3].firstChild.textContent,
    hash: row.cells[3].querySelector('details')?.lastChild.textContent ?? null
  }));
  if (compared.length !== 28 || !el('compare').disabled || !el('save').disabled ||
      !el('run').disabled || el('result').textContent) throw Error('AUTO_RUN');
  el('export-comparison').click();
  const comparisonExport = JSON.parse(el('comparison-export').value);
  const completedExport = comparisonExport.rows.filter(row => row.status === 'completed');
  const excludedExport = comparisonExport.rows.filter(row => row.status === 'excluded');
  if (comparisonExport.schema !== 'retained-plane-comparison-rows@1' || comparisonExport.scope !== 'read-only retained-source-cell plane geometry' ||
      comparisonExport.pack.version !== 'v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955' ||
      comparisonExport.rows.length !== 28 || completedExport.length !== 25 || excludedExport.length !== 3 ||
      comparisonExport.rows.some((row, index) => row.structureId !== screened[index].id ||
        JSON.stringify(row.millerIndices) !== '[0,1,0]') ||
      completedExport.some(row => !/^[a-f0-9]{64}$/.test(row.sourceHash) || row.source.structureSHA256 !== row.sourceHash ||
        row.source.structureId !== row.structureId || row.inputs?.projection?.source?.structureSHA256 !== row.sourceHash ||
        row.inputs?.projection?.operatorInput?.millerIndices?.join(',') !== '0,1,0' ||
        !Number.isFinite(row.output?.value?.plane?.dSpacingAngstrom) || !/^[a-f0-9]{64}$/.test(row.output.sha256)) ||
      excludedExport.some(row => !row.reason || row.output !== null || row.inputs !== null) ||
      el('comparison-export').readOnly !== true) throw Error('EXPORT_ROWS');
  for (const row of completedExport) {
    const projection = row.inputs.projection;
    const comparedRow = compared.find(item => item.id === row.structureId);
    const sourceCell = cells.find(item => item.structureId === row.structureId);
    const binding = await sha256Text(canonicalPackJson({ source: projection.source,
      operatorInput: projection.operatorInput, mapping: projection.geometry.siteMapping }));
    if (!sourceCell || sourceCell.hash !== row.sourceHash || projection.bindingSHA256 !== row.bindingSHA256 ||
        binding !== row.bindingSHA256 || projection.reciprocalUnits !== 'inverse-angstrom' ||
        projection.operatorInput.millerIndices.join(',') !== '0,1,0' || !comparedRow ||
        String(row.output.value.plane.dSpacingAngstrom) !== comparedRow.distance || row.output.sha256 !== comparedRow.hash)
      throw Error('EXPORT_SOURCE_BINDING');
  }
  if (/projectId|untrusted retained history|prior display|saved record/i.test(el('comparison-export').value)) throw Error('EXPORT_DISCLOSURE');
  const exactSpacing = completedExport[0].output.value.plane.dSpacingAngstrom;
  if (!el('comparison-export').value.includes(String(exactSpacing))) throw Error('EXPORT_PRECISION');
  const finalExport = el('comparison-export').value;
  el('retain-comparison').click();
  await wait(() => el('status').textContent.startsWith('Local history saved.') ||
    el('status').textContent.startsWith('Local history exceeds the 64 KiB limit and was not saved.'));
  const fullHistoryText = localStorage.getItem(historyKey);
  const fullHistory = fullHistoryText ? JSON.parse(fullHistoryText) : null;
  const completedById = new Map(completedExport.map(row => [row.structureId, row]));
  let fullHistoryRowsMatch = fullHistory?.body?.rows?.length === 28;
  for (const row of fullHistory?.body?.rows ?? []) {
    if (row.state === 'completed') {
      const output = completedById.get(row.structureId)?.output;
      const expectedValueBinding = await sha256Text(canonicalPackJson({ schema: 'retained-plane-history-result@2',
        distance: row.distance, unit: row.unit, artifactSHA256: row.digest }));
      fullHistoryRowsMatch &&= !!output && row.distance === output.value.plane.dSpacingAngstrom &&
        row.unit === 'angstrom' && row.digest === output.sha256 && row.valueBindingSHA256 === expectedValueBinding;
    } else fullHistoryRowsMatch &&= row.unit === null && row.valueBindingSHA256 === null;
  }
  const fullHistoryStored = el('status').textContent.startsWith('Local history saved.') &&
    !!fullHistoryText && fullHistoryText.length <= 65536 && fullHistory?.body?.schema === 'retained-plane-history@3' &&
    fullHistory.body.rows.filter(row => row.state === 'completed').length === 25 &&
    fullHistory.body.rows.filter(row => row.state === 'excluded').length === 3 && fullHistoryRowsMatch;
  if (!fullHistoryStored) throw Error('FULL_HISTORY_SAVE_OR_VALUE_BINDING');
  el('forget-comparison').click();
  await new Promise(resolve => setTimeout(resolve, 100));
  const staleWriteCancelled = localStorage.getItem(historyKey) === null &&
    el('comparison').textContent.includes('forgotten');
  if (!staleWriteCancelled) throw Error('FORGET');
  el('retain-comparison').click();
  await wait(() => el('status').textContent.startsWith('Local history saved.'));
  const silicon = [...el('screen-rows').rows].find(row => row.dataset.structureId.endsWith(':JVASP-1002:structure'));
  silicon.querySelector('button').click();
  if (el('structure').value !== silicon.dataset.structureId || !el('run').disabled || el('preview').textContent)
    throw Error('AUTO_RUN');
  indices(1,1,0);
  if (!el('screen-panel').hidden || el('screen-rows').rows.length) throw Error('SELECTION');
  el('screen').click(); el('cancel').click();
  await new Promise(resolve => setTimeout(resolve, 100));
  if (!el('screen-panel').hidden || el('screen-rows').rows.length) throw Error('SELECTION');
  filter('TiO2');
  if (!el('structure').options[1].textContent.includes('JVASP-104 · 6 sites') ||
      !el('structure').options[2].textContent.includes('JVASP-5 · 6 sites')) throw Error('SELECTION');
  indices(0,1,0); el('screen').click(); await wait(() => !el('screen-panel').hidden);
  if (!el('screen-summary').textContent.includes('2 of 2') || el('screen-rows').rows.length !== 2) throw Error('SELECTION');
  phase = 'check';
  choose('JVASP-104');
  el('check').click(); await wait(() => !el('run').disabled);
  if (el('result').textContent) throw Error('AUTO_RUN');
  phase = 'run'; el('run').click(); await wait(() => !!el('result').textContent);
  const result = JSON.parse(el('result').textContent);
  const sourceBound = result.result.inputs.projection.source.structureId.endsWith(':JVASP-104:structure') &&
    result.result.inputs.projection.source.pack.id === 'crystal:real:curated-v1' &&
    result.result.inputs.projection.source.pack.version === 'v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955';
  const saveUnavailable = el('project-controls').hidden && el('save').disabled;
  phase = 'unsupported';
  filter('');
  if (el('structure').options.length !== 29 || el('result').textContent || !el('run').disabled) throw Error('SELECTION');
  choose('JVASP-42723'); el('check').click();
  await wait(() => el('status').textContent.includes('12 sites'));
  const unsupported = el('run').disabled && !el('result').textContent;
  phase = 'cancel';
  choose('JVASP-104'); el('check').click(); el('cancel').click();
  await new Promise(resolve => setTimeout(resolve, 100));
  const cancelled = el('status').textContent.startsWith('Operation cancelled.') &&
    el('run').disabled && el('save').disabled && !el('result').textContent && !el('preview').textContent &&
    el('projection-controls').hidden && !el('projection-energy').textContent &&
    !el('density-samples').rows.length && !el('density-plane-svg').childNodes.length &&
    !el('spectral-rows').rows.length && !el('motion-values').rows.length;
  phase = 'stale';
  choose('JVASP-104'); el('check').click(); choose('JVASP-101');
  await new Promise(resolve => setTimeout(resolve, 100));
  const stale = el('run').disabled && !el('preview').textContent && !el('result').textContent;
  const stillProjectless = document.getElementById('project-id').value === '' && el('project-controls').hidden;
  if (!sourceBound) throw Error('RUN_SOURCE_IDENTITY');
  if (!saveUnavailable) throw Error('UNEXPECTED_SAVE');
  if (!unsupported) throw Error('UNSUPPORTED_EXECUTION');
  if (!cancelled) throw Error('CANCELLED_OUTPUT');
  if (!stale) throw Error('STALE_OUTPUT');
  if (!stillProjectless) throw Error('PROJECT_PRESENT');
  filter('');
  indices(0,1,0);
  el('screen').click(); await wait(() => !el('screen-panel').hidden);
  el('export-comparison').click();
  const finalWithheld = JSON.parse(el('comparison-export').value);
  if (finalWithheld.rows.filter(row => row.status === 'withheld').length !== 25 ||
      finalWithheld.rows.filter(row => row.status === 'excluded').length !== 3) throw Error('EXPORT_WITHHELD');
  indices(1,1,0);
  if (el('comparison-export').value || !el('screen-panel').hidden) throw Error('EXPORT_INPUT_INVALIDATION');
  sessionStorage.setItem('retained-plane-reload-report', JSON.stringify({ projectlessAtStart, stillProjectless,
    productSelectionVerified,
    projectless: document.getElementById('project-id').value === '',
    saveUnavailable, sourceBound, unsupported, cancelled, stale, result, cells, screened, compared,
    comparisonExport: { schema: comparisonExport.schema, sha256: await sha256Text(finalExport),
      bytes: new TextEncoder().encode(finalExport).length, rows: comparisonExport.rows.length,
      completed: completedExport.length, excluded: excludedExport.length, failed: 0,
      sourceBoundInputsVerified: true, comparedValuesVerified: true },
    retainedHistory: { stored: fullHistoryStored, bytes: fullHistoryText.length, rows: fullHistory.body.rows.length,
      completed: 25, excluded: 3, sourceOutputCorrespondence: fullHistoryRowsMatch, under64KiB: true },
    interruptedComparison: interruptedCounts,
    storageFaults,
    partialSnapshot: { stored: partialStored, explicitStatus: partialStatus, noAutorun: partialSnapshotNoAutorun,
      staleDigestRejected: digestRejected, staleSourceSiteRejected: sourceSiteRejected,
      sameSelectionExplicitRecallInert: recalledPartialInertly },
    indexedCells, absentSi, eligibility,
    staleWriteCancelled: true,
    selectionRace: { pattern: ['JVASP-104', 'JVASP-101', 'JVASP-104'], heldBeforeRelease: true,
      staleSelectionRaceBlocked, explicitComparisonAfterRace } }));
  phase = 'save-interrupted-example';
  await saveInterruptedExample();
  sessionStorage.setItem('retained-plane-reload-check', '1');
  location.reload();
  await new Promise(() => {});
} catch (error) {
  const codes = new Set(['PROJECT_PRESENT','LOAD_UNAVAILABLE','SELECTION','AUTO_RUN','ASSERTION','FORGET',
    'RUN_SOURCE_IDENTITY','UNEXPECTED_SAVE','UNSUPPORTED_EXECUTION','CANCELLED_OUTPUT','STALE_OUTPUT',
    'CHOOSER_SILICON','PRODUCT_BINDING','PRODUCT_STALE','MOTION_PENDING_REUSE','MOTION_PREVIEW_MISSING',
    'PREVIEW_TIMEOUT','DENSITY_LOAD_FAILED','DENSITY_STALE_DRAFT','DENSITY_DIGEST_GUARD',
    'DENSITY_PROJECTION','DENSITY_SELECTION','DENSITY_DECLARATION','DENSITY_INSPECTION',
    'BASIS_AUTHORITY','BASIS_VISIBILITY','CELL_COMPARISON','INDEX_COMPLEMENT','INDEX_RESET','INDEX_SCOPE','INDEX',
    'INTERSECTION','SIZE','STALE_INDEX','STALE_MATCH','STALE_REFERENCE',
    'METHOD_DENOMINATOR','METHOD_RECORD_COUNT','METHOD_BLOCKER','METHOD_IDENTITY',
    'FORMULA_COUNT','FORMULA_METHOD_PANEL','FORMULA_FILTER_RESULTS','RECORD_DUPLICATE','CELL_INITIAL_STATE',
    'CELL_INSPECT_BINDING','CELL_VECTOR_PRECISION','CELL_SITE_PRECISION','CATALOGUE_PANEL_HIDDEN',
    'CATALOGUE_DETAILS_MISSING','CATALOGUE_ROW_NAMES','CATALOGUE_EXECUTION_STATE','CATALOGUE_MODEL_ADMISSION',
    'CATALOGUE_RENDER_LIMIT','CATALOGUE_SOURCE_RIGHTS_BOUNDARY','CATALOGUE_MEMBER_SCOPE','CATALOGUE_UNLISTED_SCOPE',
    'CATALOGUE_SITE_COUNT','CATALOGUE_PHASE','CATALOGUE_BANDS','CATALOGUE_TRANSPORT','CANDIDATE_INDEX',
    'CANDIDATE_ABSENT','ELIGIBILITY_COUNTS',
    'ELIGIBILITY_SELECTION','ELIGIBILITY_PARITY','ELIGIBILITY_RIGHTS_SCOPE','ELIGIBILITY_EXPORT','ELIGIBILITY_STALE_SELECTION',
    'ELIGIBILITY_UNKNOWN_FIELD','ELIGIBILITY_STALE_INPUT',
    'PARTIAL_SNAPSHOT_STATUS','PARTIAL_PROFILE_PROJECT','PARTIAL_PROFILE_SCOPE','PARTIAL_PROFILE_FIRST_RESULT',
    'PARTIAL_PROFILE_SAVE','PARTIAL_PROFILE_INSPECTION','PARTIAL_PROFILE_COMPARISON',
    'PARTIAL_HISTORY_COMPARISON','PARTIAL_DIGEST_REJECTION','PARTIAL_SOURCE_SITE_REJECTION',
    'PARTIAL_RECALL_ACTIVE_RESULT','PARTIAL_RECALL_LIVE_ROWS_CHANGED','PARTIAL_RECALL_HISTORY_COUNT','PARTIAL_RECALL_INERT',
    'HISTORY_MISSING','HISTORY_VALUE_BINDING_MISSING','HISTORY_RECALCULATION_CONTROLS',
    'HISTORY_CANCELLED_UNKNOWN','HISTORY_PARTIAL_RECOVERY',
    'EXPORT_WITHHELD','EXPORT_CANCELLED_BEFORE_DISPATCH','EXPORT_CANCELLED_AFTER_DISPATCH',
    'EXPORT_NEXT_RUN_INVALIDATION','EXPORT_ROWS','EXPORT_DISCLOSURE',
    'EXPORT_PRECISION','EXPORT_INPUT_INVALIDATION','EXPORT_SOURCE_BINDING','STORAGE_FAILURE_CONTRACT',
    'SELECTION_A_B_A_STALE_WRITE','SELECTION_A_B_A_RECOVERY',
    'MOTION_V2_PROJECTION','MOTION_EXAMPLE_BINDING','MOTION_MATCH','MOTION_INPUT_INVALIDATION',
    'MOTION_FOREIGN_BAND_WITHHELD','MOTION_MATERIAL_MISMATCH','MOTION_OPTIONAL_ERROR_PRESERVES_PROJECTION',
    'MOTION_SELECTION_SETUP','MOTION_SELECTION_INVALIDATION']);
  const code = codes.has(error?.message) ? error.message : /^CELL_COMPARISON_(?:MAP|IDENTITY|UNIT|BASIS|DUPLICATE|MALFORMED)(?:_(?:MAP|IDENTITY|UNIT|BASIS|DUPLICATE|MALFORMED))*$/.test(error?.message ?? '')
    ? error.message : error?.message === 'TIMEOUT' ? 'TIMEOUT' : 'UNCLASSIFIED';
  await report({ ok: false, phase, code });
}
