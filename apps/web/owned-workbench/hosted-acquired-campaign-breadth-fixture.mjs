// Authored responses exercise the maintained acquisition client and actual workbench handlers.
const check = (value, code) => { if (!value) throw Error(code); };
const wait = async test => {
  const end = performance.now() + 30000;
  while (!test()) { check(performance.now() < end, 'WAIT'); await new Promise(r => setTimeout(r, 20)); }
};
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const el = id => document.getElementById(id);
const part = (root, name) => el(root).querySelector('[data-part="' + name + '"]');
const a = name => part('chain-a-panel', name), c = name => part('chain-campaign-panel', name);
const ids = Array.from({length:16}, (_, i) => String(101 + i));
function verifyOutcomeFilter(report) {
  const panel = c('coverage-report'), filter = panel.querySelector('label select');
  const rows = Array.from(panel.querySelectorAll('ul li'));
  const shown = () => rows.filter(row => !row.hidden).map(row => row.textContent.split(';')[0]);
  const counts = new Map();
  for (const row of report.rows) counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
  check(filter?.value === '' && filter.options.length === counts.size + 1, 'FILTER_DEFAULT');
  for (const [outcome, count] of [...counts, ['', report.rows.length]]) {
    filter.value = outcome;
    filter.dispatchEvent(new Event('change', { bubbles: true }));
    const wanted = report.rows.filter(row => !outcome || row.status === outcome).map(row => 'CID ' + row.cid);
    check(same(shown(), wanted) && filter.selectedOptions[0].textContent === (outcome || 'All outcomes') + ' (' + count + ')' &&
      panel.querySelector('[role="status"]').textContent === 'Showing ' + count + ' of ' + report.rows.length + ' requested records.' &&
      same(JSON.parse(c('stages').textContent), report), 'FILTER_SELECTION');
  }
}
function verifyRetainedReferences(report, evidence) {
  const panel = c('coverage-report');
  const rows = Array.from(panel.querySelectorAll('ul li'));
  const totals = panel.querySelector('[aria-label="Outcomes across all requested records"]');
  check(totals?.textContent.startsWith('Of ' + evidence.acquiredCoverage.length + ' requested records, ') &&
    totals.textContent.includes('Failed attempts: ' + evidence.counts['operator-failed'] + '.') &&
    totals.textContent.includes('Preflight rejected: ' + evidence.counts['validation-failed'] + '.') &&
    totals.textContent.includes('Duplicate references: ' + evidence.counts.duplicate + '.') &&
    report.evidenceSHA256 === evidence.evidenceSHA256 &&
    Object.values(report.terminal).reduce((sum, count) => sum + count, 0) === evidence.acquiredCoverage.length,
    'OUTCOME_DENOMINATOR');
  for (const [index, record] of evidence.acquiredCoverage.entries()) {
    const derived = report.rows[index], row = rows[index], details = row.querySelector('details');
    const execution = evidence.rows.find(item => item.id === 'cid' + record.cid);
    check(derived.cid === record.cid && derived.status === record.status &&
      derived.executionId === (execution?.id ?? null) &&
      derived.executionCode === (execution?.code ?? execution?.result?.outputs[0]?.code ?? null) &&
      derived.duplicateOf === (execution?.duplicateOf ?? null), 'OUTCOME_EXECUTION_BINDING');
    if (record.status === 'succeeded') {
      check(!details && derived.missingEvidence.length === 0, 'SUCCESS_UNCHANGED');
      continue;
    }
    check(details && derived.missingEvidence.length > 0 && details.textContent.includes(evidence.evidenceSHA256) &&
      details.textContent.includes('Execution row: ' + (execution?.id ?? 'not retained')) &&
      ['sourceSHA256','inputSHA256','definitionSHA256','artifactSHA256'].every(key =>
        derived[key] === record[key] && details.textContent.includes(record[key] ?? 'not retained')) &&
      (!execution?.duplicateOf || (row.textContent.includes('duplicate of ' + execution.duplicateOf) &&
        row.textContent.includes('No separate run was made.'))), 'OUTCOME_REFERENCE_DOM');
  }
}
function renderedClass(report) {
  const details = c('stage-details'); details.open = true;
  const table = c('coverage-report').querySelector('table');
  const row = c('coverage-report').querySelector('tbody tr');
  const values = row ? Array.from(row.children, cell => cell.textContent) : [];
  const headings = table ? Array.from(table.querySelectorAll('thead th'), cell => cell.textContent) : [];
  const checkText = c('coverage-report').querySelector('dl')?.textContent ?? '';
  const outcomeRows = Array.from(c('coverage-report').querySelectorAll('ul[aria-label="Per-record acquisition outcomes, exclusions and missing evidence"] li'),
    item => item.textContent);
  const raw = c('stages').textContent;
  return table?.caption?.textContent === 'Requested → retrieved → eligible → attempted → completed counts by acquired source class' &&
    same(headings, ['Source class','Source','Requested','Retrieved','Eligible','Attempted','Completed','Retrieved dimensions']) &&
    Array.from(table.querySelectorAll('thead th')).every(cell => cell.scope === 'col') && values.length === 8 &&
    values[0] === report.sourceClasses[0].id && values[1] === report.sourceClasses[0].source &&
    values[2] === String(report.sourceClasses[0].requested) && values[3] === String(report.sourceClasses[0].retrieved) &&
    values[4] === String(report.sourceClasses[0].eligible) && values[5] === String(report.sourceClasses[0].attempted) &&
    values[6] === String(report.sourceClasses[0].completed) &&
    values[7] === '2D ' + report.sourceClasses[0].retrievedDimensions['2d'] + '; 3D ' +
      report.sourceClasses[0].retrievedDimensions['3d'] + '; dimensionality unknown ' + report.sourceClasses[0].retrievedDimensions.unknown &&
    checkText.includes(report.checks.method.status) && checkText.includes(report.checks.solver.status) &&
    checkText.includes(report.checks.solver.reason) && checkText.includes(report.checks.model.status) &&
    checkText.includes(report.checks.model.reason) && checkText.includes(report.checks.independentValidation.status) &&
    checkText.includes(report.checks.independentValidation.reason) &&
    c('coverage-report').textContent.includes('no convergence test was run') &&
    c('coverage-report').textContent.includes(report.stages.scientificallyQualified === 0
      ? 'Scientific qualification: none established (0 records).' : 'Scientific qualification: not stated by this report.') &&
    outcomeRows.length === report.rows.length &&
    report.rows.every(item => outcomeRows.some(text => text.startsWith('CID ' + item.cid + ';') &&
      (!item.reason || text.includes(item.reason)) && item.missingEvidence.every(reason => text.includes(reason)))) &&
    c('raw-stage-details').querySelector('summary').textContent.includes('Full retained coverage report') &&
    JSON.parse(raw).sourceClasses[0].requested === report.sourceClasses[0].requested;
}
const calls = [], realFetch = fetch.bind(globalThis);
let hold = null, external = 0;
globalThis.fetch = async (url, init) => {
  const target = new URL(typeof url === 'string' ? url : url.url, location.href);
  if (target.origin !== 'https://pubchem.ncbi.nlm.nih.gov') {
    if (target.origin !== location.origin) { external++; throw Error('EXTERNAL'); }
    return realFetch(url, init);
  }
  const match = /^\/rest\/pug\/compound\/cid\/(10[1-9]|11[0-6])\/SDF$/.exec(target.pathname);
  check(match, 'PROVIDER_PATH');
  const cid = match[1], n = Number(cid), dim = target.searchParams.get('record_type');
  check(dim === '3d' || dim === '2d', 'DIMENSION');
  calls.push(cid + ':' + dim);
  if (hold && cid === '103' && dim === '3d') {
    const current = hold; hold = null; current.enter(); await current.released;
    if (init?.signal?.aborted) throw new DOMException('Authored request cancelled', 'AbortError');
  }
  if (n >= 113 || n >= 109 && dim === '3d') return new Response('', {status:404});
  const offsets = [0,0,1,1,2,3,4,5];
  const x = n <= 108 ? 1 + offsets[n - 101] : 1;
  const atoms = [[0,0,0],[x,0,0],[0,2,0]].map(point => point.map(v => v.toFixed(4).padStart(10)).join('') + ' C');
  return new Response([cid, 'Authored synthetic fixture ' + (dim === '3d' ? '3D' : '2D'), '',
    '  3  0  0  0  0  0            999 V2000', ...atoms, 'M  END',
    '> <PUBCHEM_COMPOUND_CID>', cid, '', '$$$$', ''].join('\n'), {status:200});
};
async function acquire(list) {
  el('chain-a-cids').value = list.join(','); el('chain-a-acquire').click();
  await wait(() => el('chain-a-acquire-status').textContent.startsWith('Retained ') ||
    el('chain-a-acquire-status').textContent.startsWith('Acquisition rejected:'));
  check(el('chain-a-acquire-status').textContent.startsWith('Retained ' + list.length + ' '), 'ACQUIRE');
  a('run').click();
  await wait(() => a('status').textContent.startsWith('Completed '));
}
async function campaign() {
  c('run-acquired').click();
  await wait(() => c('status').textContent.startsWith('Campaign retained.') || c('status').textContent.startsWith('Operation rejected:'));
  check(c('status').textContent.startsWith('Campaign retained.'), 'CAMPAIGN');
}
async function exported() {
  c('project').value = ''; c('export').click();
  await wait(() => (c('project').value && c('status').textContent === 'Project JSON ready to copy.') ||
    c('status').textContent.startsWith('Export rejected:'));
  check(c('status').textContent === 'Project JSON ready to copy.', 'EXPORT');
  const text = c('project').value, evidence = JSON.parse(text).revisions.at(-1).document.authoredRecords[0].evidence;
  return {text, evidence};
}
function verifyInventory(evidence, review, imported) {
  const binding = evidence.manifest.acquisition, field = c('inventory-text');
  const x = JSON.parse(field.value);
  check(field.readOnly && !c('inventory-details').hidden && x.format === 'acquired-campaign-dependencies@1' &&
    x.evidenceSHA256 === review.evidenceSHA256 && x.trust === review.trust &&
    x.requested === review.stages.requested && x.cases.length === x.requested &&
    x.manifest.sha256 === review.manifestSHA256 && x.manifest.project === 'included' &&
    x.capture.sha256 === review.captureSHA256 && x.capture.coverage === 'identity-only' &&
    x.study.sha256 === review.studySHA256 && x.study.selectedCID === binding.selection.cid &&
    x.study.selectedArtifactSHA256 === binding.selection.artifactSHA256, 'REVIEW_INVENTORY_BINDING');
  check(x.method.id === review.method && x.method.bundleSHA256 === review.methodBundleSHA256 &&
    x.projection.id === review.projection && x.projection.bundleSHA256 === review.projectionBundleSHA256 &&
    x.method.project === 'identity-only' && x.projection.implementation === 'not bundled' &&
    x.policy.coverage === 'omitted' && x.policy.concurrency === evidence.manifest.policy.concurrency &&
    x.export.importResumable === false && x.export.nativeComparison.startsWith(imported ? 'explicit local study' : 'unavailable') &&
    x.context.completeDependencyClosure === false && x.context.runtimeImageSHA256 === null &&
    x.context.projectExecutionHandle === false && x.context.toolBinarySHA256 === null &&
    x.rights.startsWith('unknown') && x.independentValidation === 'unknown' && x.scientificallyQualified === 0,
    'REVIEW_INVENTORY_LIMITS');
  for (const [i,r] of x.cases.entries()) {
    const row = review.cases[i], capture = binding.capture.records[i], available = !('unavailable' in capture);
    const output = evidence.rows.find(item => item.id === 'cid' + row.cid)?.result;
    check(r.cid === row.cid && r.duplicateOf === row.duplicateOf && r.status === row.status &&
      r.source.sha256 === (available ? capture.sha256 : null) && r.source.redistribution === 'unknown' &&
      r.source.project === (available ? 'included' : 'not-retained') &&
      r.source.coverage === (available ? 'identity-only' : 'omitted') &&
      r.projection.inputSHA256 === row.inputSHA256 && r.projection.definitionSHA256 === row.definitionSHA256 &&
      r.artifactSHA256 === row.artifactSHA256 && r.missing.output === !row.artifactSHA256 &&
      r.missing.source === !available && r.campaign?.nodes.length === output?.results.length &&
      (output ? r.campaign.nodes.every((node,j) => node.artifactSHA256 === (output.results[j].artifact?.sha256 ?? null) &&
        node.operator === output.definition.nodes.find(n=>n.id === output.results[j].id).operator &&
        node.coverage === (node.terminal && node.artifactSHA256 ? 'identity-only' : 'omitted')) : r.campaign === null),
      'REVIEW_INVENTORY_CASES');
  }
  check(!/https?:|private-unsaved|Bearer |"sdf"|"coordinates"|"receipt"|"value"|"revisions"|"resume"/i.test(field.value) &&
    !field.value.includes(binding.capture.records[0].sdf) && !field.value.includes(binding.capture.records[0].rights) &&
    field.value.length < 98304, 'REVIEW_INVENTORY_FIELDS');
}
function verifyReview(evidence, imported) {
  const field = c('review-text'), project = c('project'), draft = project.value;
  const priorCalls = calls.length, resumeDisabled = c('resume').disabled;
  check(!c('review').disabled && field.readOnly && !field.value, 'REVIEW_DEFAULT');
  c('stage-details').open = true;
  c('review').click();
  const text = field.value, binding = evidence.manifest.acquisition;
  check(text.length > 0, 'REVIEW_TEXT_EMPTY');
  let review;
  try { review = JSON.parse(text); } catch { throw Error('REVIEW_JSON_INVALID'); }
  verifyInventory(evidence, review, imported);
  check(field.getAttribute('aria-label')?.includes('editable project draft') &&
    c('review-status').textContent.startsWith(imported ? 'Imported, untrusted' : 'Locally retained') &&
    c('coverage').textContent.startsWith(imported ? 'Imported, untrusted' : 'Local campaign'), 'REVIEW_FIELD_TRUST');
  check(project.value === draft && c('resume').disabled === resumeDisabled && calls.length === priorCalls &&
    review.format === 'acquired-campaign-coverage-only@1' && review.resumable === false &&
    review.trust === (imported ? 'imported-untrusted' : 'local-retained'), 'REVIEW_IMPORT_CUSTODY');
  check(
    review.evidenceSHA256 === evidence.evidenceSHA256 && review.manifestSHA256 === evidence.manifestSHA256 &&
    review.method === evidence.manifest.method && review.methodBundleSHA256 === evidence.manifest.methodBundleSHA256 &&
    review.projection === binding.projectionMethod && review.projectionBundleSHA256 === binding.projectionBundleSHA256 &&
    review.captureSHA256 === binding.captureSHA256 && review.studySHA256 === binding.studySHA256, 'REVIEW_PINS');
  check(
    review.independentValidation === 'unknown' && review.scientificallyQualified === 0 &&
    review.omitted.length === 5 && review.rights.startsWith('unknown'), 'REVIEW_BINDINGS');
  check(review.stages.requested === evidence.acquiredCoverage.length &&
    review.cases.length === review.stages.requested &&
    Object.values(review.terminal).reduce((sum,n) => sum + n, 0) === review.stages.requested, 'REVIEW_COUNTS');
  check(review.cases.every((entry, i) => {
      const retained = evidence.acquiredCoverage[i], execution = evidence.rows.find(row => row.id === 'cid' + retained.cid);
      return entry.cid === retained.cid && entry.status === retained.status &&
        entry.duplicateOf === (execution?.duplicateOf ?? null) && entry.selected === retained.selected &&
        entry.sourceSHA256 === retained.sourceSHA256 && entry.artifactSHA256 === retained.artifactSHA256 &&
        entry.missing.includes('output artifact') === !retained.artifactSHA256 &&
        (entry.status === 'succeeded' ? entry.reason === null : !!entry.reason);
    }), 'REVIEW_CASES');
  const allowed = ['format','trust','resumable','independentValidation','scientificallyQualified','rights',
    'evidenceSHA256','manifestSHA256','method','methodBundleSHA256','methodAvailability','projection',
    'projectionBundleSHA256','captureSHA256','studySHA256','sourceClass','stages','terminal','cases','omitted'];
  check(same(Object.keys(review), allowed) && review.cases.every(row =>
    same(Object.keys(row), ['cid','selected','status','reason','duplicateOf','sourceSHA256','inputSHA256',
      'definitionSHA256','artifactSHA256','missing'])), 'REVIEW_ROWS');
  // The reviewed projection identifier itself names the V2000 format.
  // Exempt only that one bound field, then scan every other value and key.
  const { projection, ...screened } = review;
  check(projection === binding.projectionMethod && projection === 'pubchem-v2000-finite-points@1' &&
    text.length < 32768, 'REVIEW_BINDINGS');
  const hasPayload = value =>
    /https?:|V2000|Authored synthetic fixture|private-unsaved|Bearer |"coordinates"|"receipt"|"value"|"revisions"|"resume"/i.test(JSON.stringify(value));
  check(!hasPayload(screened) && hasPayload({ ...screened, leaked:binding.capture.records[0].sdf }) &&
    hasPayload({ ...screened, nested:{ note:'private-unsaved' } }), 'REVIEW_PRIVATE_FIELDS');
  return text;
}
let phase = 'IMPORT', report;
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  await wait(() => part('chain-f-panel','status').textContent === 'Source studies loaded.');
  const runtime = await import('/packages/chains/src/chain-campaign.js');
  phase = 'FRESH_V2';
  await acquire(['101','109','113']); await campaign();
  const freshV2 = await exported();
  check(freshV2.evidence.schemaVersion === 2 && freshV2.evidence.manifest.method === runtime.acquiredCampaignMethod &&
    freshV2.evidence.manifest.methodBundleSHA256 === runtime.campaignMethodBundleSHA256 &&
    freshV2.evidence.manifest.methodBundleSHA256 !== runtime.precedingCampaignMethodBundleSHA256 &&
    freshV2.evidence.manifest.acquisition.projectionBundleSHA256 === runtime.acquiredProjectionBundleSHA256 &&
    runtime.campaignMethodAvailability(freshV2.evidence.manifest.methodBundleSHA256) === 'current-native' &&
    same(freshV2.evidence.acquiredCoverage.map(r=>r.status),
    ['succeeded','ineligible','unavailable']) &&
    freshV2.evidence.manifest.acquisition.projectionBundleSHA256 !== runtime.priorAcquiredProjectionBundleSHA256,
    'FRESH_V2_BINDING');
  phase = 'BREADTH';
  await acquire(ids);
  a('selection').value = '106'; a('selection').dispatchEvent(new Event('change', {bubbles:true}));
  check(a('selection').value === '106', 'SOURCE_SELECTION');
  const beforeBoundary = calls.length;
  el('chain-a-cids').value = [...ids,'117'].join(','); el('chain-a-acquire').click();
  await wait(() => el('chain-a-acquire-status').textContent.startsWith('Acquisition rejected:'));
  check(a('selection').value === '106' && calls.length === beforeBoundary &&
    a('cohort').textContent.endsWith(ids.join(', ')), 'BOUNDARY_PRESERVES');
  await campaign();
  const full = await exported(), e = full.evidence, fullReport = JSON.parse(c('stages').textContent);
  const expected = ['succeeded','duplicate','succeeded','duplicate','succeeded','succeeded','succeeded','succeeded',
    'ineligible','ineligible','ineligible','ineligible','unavailable','unavailable','unavailable','unavailable'];
  check(e.schemaVersion === 2 && same(e.acquiredCoverage.map(r=>r.cid), ids) &&
    same(e.acquiredCoverage.map(r=>r.status), expected) && e.manifest.entries.length === 8 &&
    e.manifest.acquisition.selection.cid === '106' && e.acquiredCoverage[5].selected &&
    e.rows[1].duplicateOf === 'cid101' && e.rows[3].duplicateOf === 'cid103' &&
    e.manifest.acquisition.capture.records.length === 16, 'FULL_BINDING');
  check(same(fullReport.sourceClasses, [{id:'pubchem-pug-sdf',source:'PubChem PUG SDF',requested:16,retrieved:12,
    eligible:8,attempted:6,completed:6,retrievedDimensions:{'2d':4,'3d':8,unknown:0}}]) &&
    fullReport.checks.method.status === 'available' && fullReport.checks.solver.status === 'inapplicable' &&
    fullReport.checks.model.status === 'inapplicable' && fullReport.checks.independentValidation.status === 'unknown' &&
    fullReport.stages.converged === null && fullReport.stages.scientificallyQualified === 0 &&
    fullReport.convergence === 'not-applicable-no-convergence-test', 'FULL_METHOD_COVERAGE');
  check(renderedClass(fullReport), 'FULL_SEMANTIC_COVERAGE_DOM');
  verifyRetainedReferences(fullReport, e);
  // Exercise display semantics without constructing or admitting forged campaign records.
  const { campaignOutputGap } = await import('/packages/chains/src/chain-campaign-coverage.js');
  check(campaignOutputGap('validation-failed').includes('did not start') &&
    campaignOutputGap('operator-failed').includes('attempted but failed') &&
    campaignOutputGap('skipped').includes('did not start') &&
    campaignOutputGap('cancelled').includes('attempt was cancelled') &&
    campaignOutputGap('succeeded') === null, 'OUTPUT_GAP_SEMANTICS');
  verifyOutcomeFilter(fullReport);
  phase = 'REVIEW_ONLY';
  const draft = '{"private":"private-unsaved","key":"Bearer test-marker"}';
  c('project').value = draft; c('project').dispatchEvent(new Event('input', { bubbles:true }));
  const portable = verifyReview(e, false);
  const inventoryDraft = c('inventory-text').value;
  check(c('project').value === draft && portable.includes('cid101'), 'REVIEW_DRAFT_AND_DUPLICATES');
  c('project').value = portable; c('project').dispatchEvent(new Event('input', { bubbles:true }));
  check(!c('review-text').value && !c('inventory-text').value && c('inventory-details').hidden, 'REVIEW_EDIT_CLEARS');
  c('reopen').click();
  await wait(() => c('status').textContent.startsWith('Project rejected:') ||
    c('status').textContent.startsWith('Imported evidence checked'));
  check(c('status').textContent.startsWith('Project rejected:') && c('resume').disabled &&
    c('project').value === portable && !c('review-text').value, 'REVIEW_NOT_PROJECT');
  const unchanged = await exported();
  check(unchanged.evidence.evidenceSHA256 === e.evidenceSHA256, 'REVIEW_EXPORT_STABILITY');
  c('project').value = inventoryDraft;
  c('project').dispatchEvent(new Event('input', { bubbles:true }));
  c('reopen').click();
  await wait(() => c('status').textContent.startsWith('Project rejected:') ||
    c('status').textContent.startsWith('Imported evidence checked'));
  check(c('status').textContent.startsWith('Project rejected:') && c('resume').disabled &&
    !c('inventory-text').value && c('inventory-details').hidden &&
    (await exported()).evidence.evidenceSHA256 === e.evidenceSHA256, 'REVIEW_INVENTORY_NOT_PROJECT');
  for (const row of e.acquiredCoverage) {
    const source = e.manifest.acquisition.capture.records.find(r=>r.cid===row.cid);
    check(row.sourceSHA256 === ('unavailable' in source ? null : source.sha256), 'SOURCE_DIGEST');
  }
  check(new TextEncoder().encode(full.text).length <= 8388608, 'PROJECT_LIMIT');
  phase = 'FRESH_V2_REOPEN';
  const beforeReopen = calls.length;
  c('project').value = freshV2.text; c('reopen').click();
  await wait(() => c('status').textContent.startsWith('Imported evidence checked') || c('status').textContent.startsWith('Project rejected:'));
  check(c('status').textContent.startsWith('Imported evidence checked') && c('resume').disabled &&
    c('coverage').textContent.startsWith('Imported, untrusted') &&
    (await exported()).evidence.evidenceSHA256 === freshV2.evidence.evidenceSHA256 && calls.length === beforeReopen,
    'FRESH_V2_INERT');
  const { inspectCampaign } = await import('/packages/chains/src/chain-campaign-controller.js');
  const restoredReport = inspectCampaign(freshV2.evidence).coverageReport;
  check(restoredReport && c('coverage').textContent.startsWith('Imported, untrusted') && renderedClass(restoredReport) &&
    c('resume').disabled && calls.length === beforeReopen, 'RESTORED_INERT_SEMANTIC_COVERAGE_DOM');
  verifyOutcomeFilter(restoredReport);
  verifyRetainedReferences(restoredReport, freshV2.evidence);
  verifyReview(freshV2.evidence, true);
  const edited = freshV2.text + ' ';
  c('project').value = full.text;
  c('reopen').click();
  check(c('review').disabled && !c('review-text').value, 'REVIEW_PENDING_BLANK');
  c('project').value = edited; c('project').dispatchEvent(new Event('input', { bubbles:true }));
  await new Promise(resolve => setTimeout(resolve, 0));
  check(c('project').value === edited && !c('review-text').value && !c('review').disabled &&
    c('resume').disabled && c('status').textContent.startsWith('Project text changed.') &&
    calls.length === beforeReopen, 'REVIEW_CANCELLED_REOPEN');
  verifyReview(freshV2.evidence, true);
  phase = 'EXPLICIT_LOCAL_CHECK';
  const compare = c('compare-acquired'), output = c('comparison');
  check(!compare.disabled && !output.textContent, 'COMPARE_INERT');
  compare.click();
  await wait(() => !compare.disabled);
  check(!output.textContent && c('status').textContent.startsWith('Comparison unavailable.'), 'COMPARE_DIFFERENT_CAPTURE');
  c('project').value = full.text; c('reopen').click();
  await wait(() => c('status').textContent.startsWith('Imported evidence checked') || c('status').textContent.startsWith('Project rejected:'));
  check(!compare.disabled && !output.textContent && c('resume').disabled, 'COMPARE_RESTORED');
  const priorCache = c('cache-status').textContent;
  compare.click();
  check(!c('cancel').disabled && compare.disabled, 'COMPARE_CANCEL_CONTROL');
  c('cancel').click();
  await wait(() => !compare.disabled);
  check(!output.textContent && c('resume').disabled, 'COMPARE_CANCEL');
  compare.click();
  a('selection').value = '101'; a('selection').dispatchEvent(new Event('change', { bubbles:true }));
  await wait(() => !compare.disabled);
  check(!output.textContent, 'COMPARE_STALE_SELECTION');
  compare.click();
  await wait(() => !compare.disabled);
  check(!output.textContent && c('status').textContent.startsWith('Comparison unavailable.'), 'COMPARE_SELECTION_MISMATCH');
  a('selection').value = '106'; a('selection').dispatchEvent(new Event('change', { bubbles:true }));
  compare.click();
  await wait(() => !compare.disabled);
  check(output.textContent && c('project').value === full.text && c('cache-status').textContent === priorCache &&
    c('resume').disabled && c('coverage').textContent.startsWith('Imported, untrusted') &&
    calls.length === beforeReopen, 'COMPARE_RETAINED');
  const comparison = JSON.parse(output.textContent);
  check(comparison.manifestSHA256 === e.manifestSHA256 && comparison.retainedSHA256 === e.evidenceSHA256 &&
    comparison.currentSHA256 === e.evidenceSHA256 && comparison.requested === 16 &&
    comparison.matched === 6 && comparison.different === 0 && comparison.unknown === 10 &&
    comparison.independentValidation === 'unknown' && comparison.cache === 'bypassed' &&
    comparison.rows.every((row,i) => row.cid === ids[i] && row.retained === expected[i] &&
      row.current === expected[i] && row.outcome === (expected[i] === 'succeeded' ? 'match' : 'unknown')) &&
    (await exported()).text === full.text, 'COMPARE_MATCHES');
  a('selection').dispatchEvent(new Event('change', { bubbles:true }));
  check(!output.textContent && !c('compare-status').textContent, 'COMPARE_INVALIDATION');
  phase = 'CANCEL_AFTER_FIRST_SETTLEMENT';
  let cancelled = false;
  const observer = new MutationObserver(() => {
    if (!cancelled && c('status').textContent.includes(' · cid101 · executed · succeeded')) {
      cancelled = true;
      c('cancel').click();
    }
  });
  try {
    observer.observe(c('status'), { childList:true, subtree:true, characterData:true });
    await campaign();
  } finally { observer.disconnect(); }
  const interrupted = (await exported()).evidence, interruptedReport = JSON.parse(c('stages').textContent);
  check(cancelled && interrupted.acquiredCoverage.length === ids.length &&
    interruptedReport.terminal.skipped > 0 && interruptedReport.stages.attempted === 1 &&
    interruptedReport.rows.filter(row => row.status === 'skipped').every(row =>
      row.executionCode === 'CANCELLED_BEFORE_START' && row.missingEvidence.some(text => text.includes('did not start'))) &&
    !c('resume').disabled && calls.length === beforeReopen, 'PARTIAL_EXECUTION_DENOMINATOR');
  verifyRetainedReferences(interruptedReport, interrupted);
  verifyReview(interrupted, false);
  verifyOutcomeFilter(interruptedReport);
  c('resume').click();
  check(c('review').disabled && !c('review-text').value, 'REVIEW_RESUME_INVALIDATION');
  await wait(() => c('status').textContent.startsWith('Campaign retained.') || c('status').textContent.startsWith('Operation rejected:'));
  const resumed = (await exported()).evidence;
  check(c('resume').disabled && resumed.evidenceSHA256 === e.evidenceSHA256 && calls.length === beforeReopen,
    'RETAINED_EXECUTION_RESUME');
  verifyRetainedReferences(JSON.parse(c('stages').textContent), resumed);
  phase = 'PARTIAL_CANCEL';
  let enter, release;
  const entered = new Promise(r => { enter = r; }), released = new Promise(r => { release = r; });
  hold = {enter, released};
  el('chain-a-cids').value = ids.join(','); el('chain-a-acquire').click();
  await Promise.race([entered, new Promise((_, fail) => setTimeout(() => fail(Error('HOLD_TIMEOUT')), 15000))]);
  check(!el('chain-a-acquire-cancel').disabled, 'CANCEL_CONTROL');
  el('chain-a-acquire-cancel').click(); release();
  await wait(() => el('chain-a-acquire-status').textContent.startsWith('Acquisition cancelled.'));
  check(el('chain-a-acquire-status').textContent.includes('Retained 2 of 16'), 'PARTIAL_RETAIN');
  a('run').click(); await wait(() => a('status').textContent.startsWith('Completed '));
  await campaign(); const partial = (await exported()).evidence, partialReport = JSON.parse(c('stages').textContent);
  check(partial.acquiredCoverage.length === 16 && partial.acquiredCoverage[0].status === 'succeeded' &&
    partial.acquiredCoverage.slice(2).every(r=>r.status==='unavailable' && r.reason==='CANCELLED') &&
    partial.manifest.acquisition.capture.cids.length === 16 && external === 0, 'PARTIAL_BINDING');
  check(same(partialReport.sourceClasses, [{id:'pubchem-pug-sdf',source:'PubChem PUG SDF',requested:16,retrieved:2,
    eligible:2,attempted:1,completed:1,retrievedDimensions:{'2d':0,'3d':2,unknown:0}}]) &&
    partialReport.checks.method.status === 'available' && partialReport.checks.solver.status === 'inapplicable' &&
    partialReport.checks.model.status === 'inapplicable' && partialReport.checks.independentValidation.status === 'unknown' &&
    partialReport.stages.converged === null && partialReport.stages.scientificallyQualified === 0 &&
    partialReport.rows.filter(row => row.reason === 'CANCELLED').every(row =>
      row.missingEvidence.includes('Retrieved source record and coordinates are unavailable.')),
    'PARTIAL_METHOD_COVERAGE');
  check(renderedClass(partialReport) && c('coverage-report').textContent.includes('CANCELLED') &&
    c('coverage-report').textContent.includes('Retrieved source record and coordinates are unavailable.'),
    'CANCELLED_PARTIAL_SEMANTIC_COVERAGE_DOM');
  verifyOutcomeFilter(partialReport);
  verifyRetainedReferences(partialReport, partial);
  const acquisitionReview = JSON.parse(verifyReview(partial, false));
  check(acquisitionReview.cases.slice(2).every(row => row.reason === 'acquisition cancelled' &&
    row.missing.includes('source') && row.missing.includes('output artifact')), 'REVIEW_CANCELLED');
  phase = 'HISTORICAL_V1';
  const historicalText = await (await fetch('/__acquired_breadth_historical')).text();
  const historicalProject = JSON.parse(historicalText), historicalEvidence = historicalProject.revisions.at(-1)
    .document.authoredRecords[0].evidence;
  check(historicalEvidence.manifest.schemaVersion === 1 && historicalEvidence.manifest.method === runtime.campaignMethod &&
    historicalEvidence.manifest.methodBundleSHA256 === runtime.historicalCampaignMethodBundleSHA256 &&
    runtime.campaignMethodAvailability(historicalEvidence.manifest.methodBundleSHA256) === 'historical-unavailable-for-replay',
    'HISTORICAL_V1_BINDING');
  const beforeHistorical = calls.length;
  c('project').value = historicalText; c('reopen').click();
  await wait(() => c('status').textContent.startsWith('Imported evidence checked') || c('status').textContent.startsWith('Project rejected:'));
  check(c('status').textContent.startsWith('Imported evidence checked') && c('resume').disabled &&
    c('coverage').textContent.startsWith('Imported, untrusted') &&
    (await exported()).evidence.evidenceSHA256 === historicalEvidence.evidenceSHA256 && calls.length === beforeHistorical,
    'HISTORICAL_V1_INERT');
  check(c('stage-details').hidden && !c('coverage-report').querySelector('select'), 'HISTORICAL_FILTER_CLEARED');
  check(compare.disabled && !output.textContent && c('resume').disabled, 'COMPARE_NO_HISTORICAL_RUN');
  check(c('review').disabled && !c('review-text').value && !c('review-status').textContent, 'HISTORICAL_REVIEW_CLEARED');
  check(c('inventory-details').hidden && !c('inventory-text').value, 'REVIEW_HISTORICAL_BLANK');
  const expectedCalls = ['101:3d','109:3d','109:2d','113:3d','113:2d',
    ...ids.slice(0,8).map(cid=>cid+':3d'),
    ...ids.slice(8).flatMap(cid=>[cid+':3d',cid+':2d']), '101:3d','102:3d','103:3d'];
  check(same(calls, expectedCalls), 'PROVIDER_SEQUENCE');
  report = {ok:true, inventoryBound:true, localComparison:true, reviewOnly:true, authoredProvider:true, requested:16, statuses:expected, selected:'106',
    sourceBound:true, boundary17Rejected:true, priorPreserved:true, freshV2Inert:true, historicalV1Inert:true,
    freshV2SHA256:freshV2.evidence.evidenceSHA256, historicalV1SHA256:historicalEvidence.evidenceSHA256,
    currentMethodBundleSHA256:runtime.campaignMethodBundleSHA256,
    currentProjectionBundleSHA256:runtime.acquiredProjectionBundleSHA256, fullSHA256:e.evidenceSHA256,
    partialSHA256:partial.evidenceSHA256, partialCompleted:2, partialDenominator:16,
    calls, externalRequests:external, scientificAdmission:false};
} catch (error) { report = {ok:false, phase, code:String(error.message).slice(0,100)}; }
await realFetch('/__acquired_breadth_result', {method:'POST', headers:{'Content-Type':'application/json',
  'X-Fixture-Nonce':new URL(location.href).searchParams.get('nonce')}, body:JSON.stringify(report)});
