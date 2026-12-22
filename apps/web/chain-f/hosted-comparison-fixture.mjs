import { mountChainF } from './view.mjs';
import { canonical } from '/packages/imports/src/json.js';
import { sha256Text } from '/packages/chains/src/sha256.js';
import { compatibleChainFContexts } from '/packages/chains/src/chain-f-comparison.js';

const check = (condition, code) => { if (!condition) throw Error(code); };
const part = (root, name) => root.querySelector(`[data-part="${name}"]`);
const same = (a, b) => canonical(a) === canonical(b);
const digest = value => sha256Text(canonical(value));
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
let phase = 'LOAD';
async function wait(predicate) {
  const deadline = performance.now() + 20000;
  while (!predicate()) {
    if (performance.now() >= deadline) throw Error('TIMEOUT_' + phase);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}
const status = root => part(root, 'status').textContent;
async function reseal(envelope) {
  const revision = envelope.revisions.at(-1), record = revision.document.authoredRecords[0];
  const { sha256: _old, ...body } = record;
  record.sha256 = await digest(body);
  revision.hash = await sha256Text(JSON.stringify(revision.document));
  return JSON.stringify(envelope);
}
async function click(root, name, success, failure) {
  part(root, name).click();
  await wait(() => status(root).startsWith(success) || status(root).startsWith(failure));
  check(status(root).startsWith(success), phase + '_REJECTED');
}
async function rejectedClick(root, name, rejection, unexpectedSuccess) {
  const previous = part(root, 'comparison-result').textContent;
  part(root, name).click();
  await wait(() => status(root).startsWith(rejection) || status(root).startsWith(unexpectedSuccess));
  check(status(root).startsWith(rejection), phase + '_EXPECTED_REJECTION');
  check(part(root, 'comparison-result').textContent === previous, phase + '_PRIOR_RESULT');
}
async function cohort(root, workbench) {
  await wait(() => status(root) === 'Source studies loaded.');
  phase = 'KNOWN';
  await click(root, 'compare', 'Comparison retained.', 'Comparison rejected:');
  const known = JSON.parse(part(root, 'comparison-result').textContent);
  const ids = ['synthetic:reference:pellet-a','synthetic:reference:pellet-b'];
  check(known.trust === 'native-produced' && same(known.counts, { requested: 2, processed: 2, comparable: 2, excluded: 0 }) &&
    same(known.candidates.map(row => row.studyId), ids) && same(known.frontier, [ids[0]]) &&
    same(known.weightedOrder, [{ score: '0.65', ids: [ids[0]] }, { score: '0.6', ids: [ids[1]] }]), 'ORACLE');
  check(known.rows.every((row, i) => row.category === 'comparable' &&
    row.metrics.costPerKgAccepted.value === ['35','40'][i] && row.score === ['0.65','0.6'][i] &&
    row.source.specimen === ['specimen:synthetic:pellet-a','specimen:synthetic:pellet-b'][i] &&
    hash(row.source.economicHash)), 'ROW_BINDING');
  part(root, 'comparison-export').click();
  const project = part(root, 'comparison-package').value, envelope = JSON.parse(project);
  const record = envelope.revisions.at(-1).document.authoredRecords[0];
  check(record.kind === 'chain-f-comparison-v1' && record.projects.length === 2 &&
    await digest(Object.fromEntries(Object.entries(record).filter(([key]) => key !== 'sha256'))) === record.sha256 &&
    new TextEncoder().encode(project).length <= 2097152, 'PROJECT_BINDING');
  // Test the exact context predicate on detached declarations from the retained source.
  // No altered declaration is issued to the native service or admitted to ranking.
  const native = JSON.parse(record.projects[0]).revisions.at(-1).document.authoredRecords[0];
  const cost = native.result.outputs[0].artifact.value.cost;
  const { id: _specId, ...product } = native.effective.flow.targets[0].spec;
  const context = { currency: cost.currency, scenarioId: cost.scenarioId, scenarioVersion: cost.scenarioVersion,
    priceDate: cost.priceDate, scaleBasis: native.effective.scenario.production.scaleBasis,
    acceptedMassKg: cost.acceptedMassKg.value, form: product.form.value, grade: product.grade.value };
  const declared = { context, product, scenario: native.effective.scenario };
  check(compatibleChainFContexts([declared, declared]), 'CONTEXT_MATCH');
  for (const key of Object.keys(context)) {
    const changed = structuredClone(declared); changed.context[key] += '-mismatch';
    check(!compatibleChainFContexts([declared, changed]), 'CONTEXT_MISMATCH');
  }
  const changedProduct = structuredClone(declared); changedProduct.product.target.phaseId += '-mismatch';
  const changedScenario = structuredClone(declared); changedScenario.scenario.version += '-mismatch';
  check(!compatibleChainFContexts([declared, changedProduct]) && !compatibleChainFContexts([declared, changedScenario]), 'PRODUCT_SCENARIO_MISMATCH');
  for (let i = 0; i < 2; i++) {
    part(root, 'comparison-individual').value = String(i);
    part(root, 'comparison-individual-export').click();
    const individual = JSON.parse(part(root, 'package').value).revisions.at(-1).document.authoredRecords[0];
    check(individual.case.source.studyId === ids[i] && individual.case.caseSHA256 === record.comparison.rows[i].caseSHA256,
      'INDIVIDUAL');
  }
  phase = 'REOPEN';
  await click(root, 'comparison-reopen', 'Comparison integrity checked.', 'Comparison rejected:');
  check(JSON.parse(part(root, 'comparison-result').textContent).trust === 'integrity-checked-untrusted', 'TRUST');
  if (workbench) check(part(root, 'save-comparison').disabled, 'IMPORTED_SAVE');
  part(root, 'comparison-export').click();
  check(part(root, 'comparison-package').value === project, 'REEXPORT');
  phase = 'RESEALED';
  record.comparison.ranking.targets[0].rows[0].metrics.costPerKgAccepted.value = '999';
  part(root, 'comparison-package').value = await reseal(envelope);
  part(root, 'comparison-reopen').click();
  await wait(() => status(root).startsWith('Comparison rejected:') || status(root).startsWith('Comparison integrity checked.'));
  check(status(root).startsWith('Comparison rejected:'), 'RESEALED_REJECTED');
  check(JSON.parse(part(root, 'comparison-result').textContent).trust === 'integrity-checked-untrusted', 'REJECT_PRESERVES');
  // Two declared cases each accept 1 kg. Opposing objectives preserve both
  // alternatives on the frontier; equal weights and bounds yield a tie.
  phase = 'TRADEOFF';
  const groups = [...part(root, 'objectives').querySelectorAll('[data-objective]')];
  const perKg = groups[0], batch = groups[1];
  const field = (group, selector) => group.querySelector(selector);
  field(batch, '[data-enable]').checked = true;
  for (const group of [perKg, batch]) {
    field(group, '[data-weight]').value = '0.5';
    field(group, '[data-upper]').value = '100';
  }
  field(perKg, '[data-direction]').value = 'minimize';
  field(batch, '[data-direction]').value = 'maximize';
  await click(root, 'compare', 'Comparison retained.', 'Comparison rejected:');
  const tradeoff = JSON.parse(part(root, 'comparison-result').textContent);
  check(same(tradeoff.frontier, ids) && same(tradeoff.weightedOrder, [{ score: '0.5', ids }]) &&
    tradeoff.rows.every((row, i) => row.metrics.batchCost.value === ['35','40'][i] &&
      row.metrics.costPerKgAccepted.value === ['35','40'][i]), 'TRADEOFF');
  part(root, 'comparison-export').click();
  const tradeoffText = part(root, 'comparison-package').value;
  check(JSON.parse(tradeoffText).revisions.at(-1).document.authoredRecords[0].request.objectives.length === 2, 'TRADEOFF_EXPORT');
  await click(root, 'comparison-reopen', 'Comparison integrity checked.', 'Comparison rejected:');
  const tradeoffRead = JSON.parse(part(root, 'comparison-result').textContent);
  check(tradeoffRead.trust === 'integrity-checked-untrusted' && same(tradeoffRead.frontier, ids), 'TRADEOFF_REOPEN');
  if (workbench) check(part(root, 'save-comparison').disabled, 'TRADEOFF_INERT');
  field(perKg, '[data-direction]').value = 'maximize';
  field(batch, '[data-direction]').value = 'minimize';
  await click(root, 'compare', 'Comparison retained.', 'Comparison rejected:');
  const reverse = JSON.parse(part(root, 'comparison-result').textContent);
  check(same(reverse.frontier, ids) && same(reverse.weightedOrder, [{ score: '0.5', ids }]) &&
    same(reverse.request.objectives.map(item => item.direction), ['maximize','minimize']), 'REVERSE_TRADEOFF');
  field(perKg, '[data-direction]').value = 'minimize';
  field(perKg, '[data-weight]').value = '1';
  field(batch, '[data-enable]').checked = false;
  // Authored inert codec shape matching the ranker's unprocessed row, not a new native run.
  phase = 'UNPROCESSED';
  const partial = JSON.parse(project), comparison = partial.revisions.at(-1).document.authoredRecords[0].comparison;
  const ranking = comparison.ranking, target = ranking.targets[0];
  ranking.state = 'incomplete'; ranking.stop = 'WORK_OR_DECIMAL_QUOTA';
  target.frontier = null; target.weightedOrder = null; target.dominated = []; target.exactTies = [];
  target.rows[1] = { id: ids[1], targetId: target.targetId, category: 'unprocessed', checks: [], metrics: {},
    objectives: {}, score: null, scoreStatus: 'unavailable', reasons: ['Ranking quota/cancellation before row assessment'],
    sources: { phase: null, specimen: null, processing: null, properties: [], flow: null, economic: null } };
  comparison.counts.comparable = 1; comparison.counts.excluded = 1;
  part(root, 'comparison-package').value = await reseal(partial);
  await click(root, 'comparison-reopen', 'Comparison integrity checked.', 'Comparison rejected:');
  const inspected = JSON.parse(part(root, 'comparison-result').textContent);
  check(inspected.state === 'incomplete' && inspected.frontier === null && inspected.weightedOrder === null &&
    inspected.rows[1].category === 'unprocessed', 'UNPROCESSED_ROUNDTRIP');
  phase = 'UNKNOWN';
  const second = part(root, 'comparison-unknowns').querySelectorAll('[data-study]')[1];
  second.querySelector('input[value="prices"]').checked = true;
  await click(root, 'compare', 'Comparison retained.', 'Comparison rejected:');
  const unknown = JSON.parse(part(root, 'comparison-result').textContent);
  check(same(unknown.counts, { requested: 2, processed: 2, comparable: 1, excluded: 1 }) &&
    unknown.candidates[1].status === 'unavailable' && same(unknown.frontier, [ids[0]]) &&
    unknown.rows.every(row => row.id !== ids[1]), 'UNKNOWN_DENOMINATOR');
  phase = 'WEIGHT';
  part(root, 'objectives').querySelector('[data-weight]').value = '0.5';
  await rejectedClick(root, 'compare', 'Comparison rejected:', 'Comparison retained.');
  check(JSON.parse(part(root, 'comparison-result').textContent).counts.excluded === 1, 'INVALID_PRESERVES');
  part(root, 'objectives').querySelector('[data-weight]').value = '1';
  part(root, 'objectives').querySelector('[data-relative]').value = '1';
  await rejectedClick(root, 'compare', 'Comparison rejected:', 'Comparison retained.');
  check(JSON.parse(part(root, 'comparison-result').textContent).counts.excluded === 1, 'TOLERANCE_PRESERVES');
  part(root, 'objectives').querySelector('[data-relative]').value = '0';
  if (workbench) {
    phase = 'SAVE';
    document.getElementById('title').value = 'Synthetic comparison qualification';
    document.getElementById('create').click();
    await wait(() => document.getElementById('project-state').textContent.includes('indexeddb'));
    const id = document.getElementById('project-id').value;
    await click(root, 'save-comparison', 'Evidence retained in ' + id, 'Comparison save rejected:');
    document.getElementById('retained-project-text').value = '';
    document.getElementById('export-chain-project-text').click();
    await wait(() => document.getElementById('retained-project-text').value.length > 0);
    const saved = JSON.parse(document.getElementById('retained-project-text').value).revisions.at(-1).document.authoredRecords;
    check(saved.some(row => row.owner === 'chain-f-comparison' && row.version === 4), 'SAVE_RECORD');
    phase = 'READBACK';
    document.getElementById('project-id').value = id;
    document.getElementById('open').click();
    await wait(() => document.getElementById('status').textContent === 'Completed.');
    document.getElementById('inspect-chain-evidence').click();
    await wait(() => document.getElementById('retained-chain-select').options.length === 1);
    const retained = JSON.parse(document.getElementById('retained-chain-data').textContent)[0];
    check(retained.owner === 'chain-f-comparison' && retained.trust === 'integrity-checked-untrusted' &&
      retained.sha256 === saved[0].sha256 && retained.binding.events.counts.excluded === 1, 'RETAINED_READBACK');
  }
  return { counts: known.counts, ids, costs: known.rows.map(row => row.metrics.costPerKgAccepted.value),
    scores: known.rows.map(row => row.score), frontier: known.frontier, hashes: known.rows.map(row => row.source.economicHash),
    projectSHA256: await sha256Text(project), unknownCounts: unknown.counts, tradeoff: true, reverseTradeoff: true, rejectedResealed: true, rejectedWeight: true };
}
async function isolation(client) {
  phase = 'CANCEL';
  const container = document.createElement('div'); document.body.append(container);
  let release, entered;
  const gate = new Promise(resolve => { release = resolve; });
  const ready = new Promise(resolve => { entered = resolve; });
  const forwarding = { ...client, async compare(request, signal) {
    const result = await client.compare(request, signal); entered(); await gate; return result;
  } };
  const mounted = mountChainF(container, forwarding, { prefix: 'comparison-isolation-' });
  await wait(() => status(container) === 'Source studies loaded.');
  part(container, 'compare').click();
  await Promise.race([ready, new Promise((_, reject) => setTimeout(() => reject(Error('CANCEL_FORWARD_TIMEOUT')), 20000))]);
  part(container, 'cancel').click(); release();
  await new Promise(resolve => setTimeout(resolve, 250));
  check(part(container, 'comparison-result').textContent === 'No comparison.' && part(container, 'comparison-export').disabled, 'LATE_PUBLICATION');
  mounted.dispose(); container.remove();
  return true;
}
const nonce = new URL(location.href).searchParams.get('nonce');
let report;
try {
  if (location.pathname === '/index.html') {
    const { chainFClient } = await import('/apps/web/owned-workbench/entry.mjs');
    const embedded = await cohort(document.getElementById('chain-f-panel'), true);
    const cancelled = await isolation(chainFClient);
    sessionStorage.setItem('chain-f-comparison-fixture', JSON.stringify({ embedded, cancelled }));
    location.href = '/apps/web/chain-f/index.html?nonce=' + encodeURIComponent(nonce);
  } else {
    const previous = JSON.parse(sessionStorage.getItem('chain-f-comparison-fixture'));
    sessionStorage.removeItem('chain-f-comparison-fixture');
    const standalone = await cohort(document.getElementById('chain-f-root'), false);
    const { projectSHA256: _a, ...actual } = standalone;
    const { projectSHA256: _b, ...expected } = previous.embedded;
    check(previous.cancelled && same(actual, expected), 'CROSS_VIEW');
    report = { ok: true, embedded: previous.embedded, standalone, cancelled: true };
  }
} catch (error) { report = { ok: false, code: phase + '_' + String(error.message).slice(0, 48) }; }
if (report) await fetch('/__chain_f_comparison_result', { method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
