import { createNativeGeneratedDiscovery, generatedDiscoveryMethod, readIssuedGeneratedDiscovery } from '/packages/chains/src/generated-discovery-campaign.js';
import { declaredCandidateChoices } from '/packages/chains/src/candidate-proposal-service.js';
import { fixture } from '/tests/models/fixtures.js';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '/packages/projects/src/owned-project-contracts.js';
import { NativeIndexedDbProjectBackend } from '/packages/projects/src/native-indexeddb.js';
import { WorkbenchProjectSession } from '/apps/headless/src/project-session.js';
import { saveGeneratedDiscoveryEvidence } from '/apps/web/owned-workbench/generated-discovery-project.js';
import { sha256Text } from '/packages/chains/src/sha256.js';

const check = (value, code) => { if (!value) throw Object.assign(Error(), { fixtureCode: code }); };
// Observe the real IDB commit boundary, then change the active selection while
// the save is still settling. All storage operations remain native.
class SelectionRaceBackend extends NativeIndexedDbProjectBackend {
  afterCommit;
  async compareAndSwap(id, revision, text) {
    const committed = await super.compareAndSwap(id, revision, text);
    if (committed && this.afterCommit && id === 'project:ui-race') {
      const notify = this.afterCommit;
      this.afterCommit = undefined;
      notify();
    }
    return committed;
  }
}
const wait = async predicate => {
  const end = performance.now() + 15000;
  while (!predicate()) {
    check(performance.now() < end, 'WAIT');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
};
const nonce = new URL(location.href).searchParams.get('nonce');
let phase = 'BIND', report, backend;
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  const common = { form: 'synthetic-composition-fixture', measurementMethod: 'synthetic-math-fixture' };
  const teContext = { ...common, direction: 'longitudinal', tensorConvention: 'named-scalar-no-tensor-multiplication',
    carrierType: 'n', dopingModel: 'fixture:declared-doping', electricalBoundary: 'open-circuit', relaxationTimeModel: 'fixture:declared-tau' };
  const ceramicContext = { ...common, averaging: 'hill' };
  const make = async (metric, unit, bounds, context) => {
    const f = await fixture(sha256Text, (m, r, _c, table) => {
      m.domain.elements = ['K', 'Cl']; table.elements[0].element = 'K'; m.domain.context = { ...context };
      m.outputs[0].metric = metric; m.outputs[0].unit = unit; m.outputs[0].bounds = bounds; r.heldOut.outputs[0].unit = unit;
    });
    return { model: await f.admit(), table: await f.authority.admitTable(f.tableText) };
  };
  const pv = await make('band_gap_fundamental', 'eV', { min: 0, max: 10 }, common);
  const te = await make('seebeck', 'V/K', { min: -10, max: 10 }, teContext);
  const ceramic = await make('bulk_modulus', 'Pa', { min: 0.001, max: 10 }, ceramicContext);
  const density = await make('density', 'kg/m3', { min: 0.001, max: 10 }, { ...ceramicContext, averaging: 'not-applicable' });
  const host = createNativeGeneratedDiscovery({
    pv: { ...pv, conditions: { temperatureK: 300 }, context: common, request: {
      temperatureK: 300, thicknessM: 5e-7, spectrumSHA256: 'a'.repeat(64), orientation: 'isotropic-polycrystal' } },
    te: { models: [te], conditions: { temperatureK: 301 }, context: teContext },
    ceramic: { models: [ceramic, { ...density, densityAveraging: 'not-applicable' }], conditions: { temperatureK: 302 }, context: ceramicContext }
  });
  const choice = (await declaredCandidateChoices())[0];
  const selection = { parentId: choice.parentId, policyId: choice.policyId, runId: 'run:ui-bound',
    seed: 'seed:ui-bound', budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } };
  const request = { method: generatedDiscoveryMethod, id: 'discovery:ui-bound', entries: [
    { id: 'pv', domain: 'photovoltaic', selection }, { id: 'te', domain: 'thermoelectric', selection },
    { id: 'ceramic', domain: 'ceramic', selection }, { id: 'again', domain: 'ceramic', selection }
  ] };
  phase = 'ISSUE';
  const abort = new AbortController();
  const partial = await host.run(request, abort.signal, row => { if (row.id === 'ceramic') abort.abort(); });
  const resumed = await host.resume(partial, request);
  const source = { documentId: 'document:ui-bound', revision: 1, source: '// authored fixture', hash: await sha256Text('// authored fixture') };
  const projectDocument = { source, input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: ownedProjectSchemaPins.JsonRecord, inputs: {}, hash: await sha256Text('{}') },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  phase = 'SEED';
  backend = new SelectionRaceBackend();
  const store = createOwnedProjectStore(backend, { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const session = await WorkbenchProjectSession.open(store, 'project:ui-bound', 'Synthetic bound', projectDocument);
  const first = await saveGeneratedDiscoveryEvidence(session, partial, 'project:ui-bound', 1, null, () => true);
  const second = await saveGeneratedDiscoveryEvidence(session, resumed, 'project:ui-bound', first.revision, first.recordSHA256, () => true);
  check(first.accepted === 'durable' && second.accepted === 'durable', 'SEED');
  const other = await WorkbenchProjectSession.open(store, 'project:ui-other', 'Other project', projectDocument);
  const race = await WorkbenchProjectSession.open(store, 'project:ui-race', 'Race project', projectDocument);
  let selected = race, switched = false;
  backend.afterCommit = () => { selected = other; switched = true; };
  const raced = await saveGeneratedDiscoveryEvidence(race, resumed, 'project:ui-race', race.state.project.revision,
    null, () => selected === race);
  const committed = await store.open('project:ui-race');
  check(switched && selected === other && raced.accepted === 'durable' && !raced.publicationAllowed &&
    raced.projectId === 'project:ui-race' && committed.project.revision === raced.revision &&
    committed.project.revisions.at(-1).document.authoredRecords.length === 1 &&
    other.document.authoredRecords.length === 0, 'COMMIT_SELECTION');
  await backend.close(); backend = undefined;
  const el = id => document.getElementById(id);
  const panel = el('generated-discovery-panel'), part = name => panel.querySelector('[data-' + name + ']');
  phase = 'OPEN';
  el('project-id').value = 'project:ui-bound'; el('open').click();
  await wait(() => el('project-state').textContent.includes('project:ui-bound') && el('status').textContent !== 'Working…');
  phase = 'INSPECT';
  part('saved').click();
  await wait(() => part('status').textContent.startsWith('Saved evidence inspected'));
  const saved = JSON.parse(part('result').textContent);
  check(saved.authority === 'none' && !saved.executed && saved.entries.length === 2 &&
    saved.entries[1].sha256 === second.recordSHA256 && saved.entries[1].parent.sha256 === first.recordSHA256 &&
    ['photovoltaic','thermoelectric','ceramic'].every(key => saved.entries[1].bindings[key]), 'SAVED');
  const originalRows = readIssuedGeneratedDiscovery(resumed).rows;
  check(saved.entries[1].rows.length === originalRows.length && originalRows.every((row, index) => {
    const shown = saved.entries[1].rows[index].outcomes;
    const counts = {};
    for (const decision of row.decisions) counts[decision.outcome] = (counts[decision.outcome] ?? 0) + 1;
    return JSON.stringify(shown.counts) === JSON.stringify(counts) &&
      shown.unvisitedTuples === (row.proposal?.batch?.accounting?.unvisitedTuples ?? null) &&
      JSON.stringify(shown.candidates) === JSON.stringify(row.decisions.filter(d => d.candidateId !== null)
        .map(d => ({ candidateId: d.candidateId, outcome: d.outcome, reason: d.reason })));
  }) && originalRows.some(row => row.decisions.some(d => d.outcome === 'duplicate')) &&
    originalRows.some(row => row.decisions.some(d => d.outcome === 'assessed')), 'OUTCOMES');
  const filter = part('outcome-filter');
  filter.value = 'duplicate'; filter.dispatchEvent(new Event('change', { bubbles: true }));
  const filtered = JSON.parse(part('result').textContent);
  const visible = filtered.entries[1].rows.flatMap(row => row.outcomes.candidates);
  check(filtered.outcomeFilter === 'duplicate' && visible.length > 0 && visible.every(c => c.outcome === 'duplicate') &&
    JSON.stringify(filtered.entries[1].rows.map(r => r.outcomes.counts)) ===
      JSON.stringify(saved.entries[1].rows.map(r => r.outcomes.counts)), 'FILTER');
  filter.value = ''; filter.dispatchEvent(new Event('change', { bubbles: true }));
  check(JSON.stringify(JSON.parse(part('result').textContent)) === JSON.stringify(saved), 'FILTER');
  phase = 'EXPORT';
  part('export').click();
  await wait(() => part('package').value.length > 0);
  const text = part('package').value;
  part('text').value = text; part('text').dispatchEvent(new Event('input', { bubbles: true }));
  part('portable').click();
  await wait(() => part('status').textContent.startsWith('Package inspected'));
  const portable = JSON.parse(part('result').textContent);
  check(portable.authority === 'none' && !portable.executed && portable.entries[1].sha256 === second.recordSHA256, 'PORTABLE');
  phase = 'INVALID';
  part('text').value = '{'; part('text').dispatchEvent(new Event('input', { bubbles: true })); part('portable').click();
  await wait(() => part('text').getAttribute('aria-invalid') === 'true');
  check(document.activeElement === part('text') && part('text').getAttribute('aria-describedby'), 'FOCUS');
  const tampered = text.replace('project:ui-bound', 'project:ui-bad');
  check(tampered !== text, 'TAMPER_INPUT');
  part('text').value = tampered; part('text').dispatchEvent(new Event('input', { bubbles: true }));
  check(!part('text').hasAttribute('aria-invalid'), 'CLEAR');
  part('portable').click();
  await wait(() => part('status').textContent === 'Package could not be inspected.');
  check(part('result').textContent === '', 'TAMPER');
  phase = 'STALE';
  part('text').value = text; part('text').dispatchEvent(new Event('input', { bubbles: true })); part('portable').click();
  part('text').value = 'edited'; part('text').dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(resolve => setTimeout(resolve, 250));
  check(part('result').textContent === '' && part('status').textContent.startsWith('Inspect explicitly'), 'EDIT_STALE');
  part('saved').click(); el('project-id').value = 'project:ui-other'; el('open').click();
  await wait(() => el('project-state').textContent.includes('project:ui-other') && el('status').textContent !== 'Working…');
  check(part('result').textContent === '' && part('package').value === '', 'PROJECT_STALE');
  part('saved').click(); await wait(() => part('status').textContent.startsWith('Saved evidence inspected'));
  check(JSON.parse(part('result').textContent).entries.length === 0, 'OTHER');
  phase = 'CAMPAIGN_START';
  const campaign = el('generated-discovery-campaign'), control = name => campaign.querySelector('[data-' + name + ']');
  el('project-id').value = 'project:ui-bound'; el('open').click();
  await wait(() => el('project-state').textContent.includes('project:ui-bound') && el('status').textContent !== 'Working…');
  await wait(() => !control('run').disabled);
  control('run').click(); control('cancel').click();
  await wait(() => control('status').textContent.startsWith('Native campaign settled'));
  phase = 'CAMPAIGN_PARTIAL';
  const partialUI = JSON.parse(control('result').textContent);
  check(partialUI.accounting.pending > 0 && !control('resume').disabled && !control('save').disabled, 'CAMPAIGN');
  phase = 'CAMPAIGN_SAVE';
  control('save').click();
  await wait(() => control('status').textContent.startsWith('Project evidence committed'));
  check(control('save').disabled, 'CAMPAIGN');
  phase = 'CAMPAIGN_RESUME';
  control('resume').click();
  await wait(() => control('status').textContent.startsWith('Native campaign settled'));
  const completeUI = JSON.parse(control('result').textContent);
  check(completeUI.accounting.complete === 3 && completeUI.accounting.pending === 0 &&
    completeUI.rows.some(row => row.outcomes.some(outcome => outcome.outcome === 'missing-evidence')), 'CAMPAIGN');
  control('save').click();
  await wait(() => control('status').textContent.startsWith('Project evidence committed'));
  phase = 'CAMPAIGN_LINEAGE';
  part('saved').click(); await wait(() => part('status').textContent.startsWith('Saved evidence inspected'));
  const retainedUI = JSON.parse(part('result').textContent).entries;
  check(retainedUI.length === 4 && retainedUI[3].parent.sha256 === retainedUI[2].sha256 &&
    retainedUI[3].requestSHA256 === retainedUI[2].requestSHA256 && retainedUI[3].bindings.photovoltaic === null, 'CAMPAIGN');
  part('export').click(); await wait(() => part('package').value.length > 0);
  phase = 'CAMPAIGN_IMPORT';
  const exportedUI = part('package').value;
  el('project-id').value = 'project:ui-other'; el('open').click();
  await wait(() => el('project-state').textContent.includes('project:ui-other') && el('status').textContent !== 'Working…');
  part('text').value = exportedUI; part('text').dispatchEvent(new Event('input', { bubbles: true })); part('portable').click();
  await wait(() => part('status').textContent.startsWith('Package inspected'));
  check(JSON.parse(part('result').textContent).authority === 'none' && control('save').disabled && control('resume').disabled,
    'CAMPAIGN');
  report = { ok: true, campaignWorkflow: true, outcomeFilter: true, candidateOutcomes: true, commitSelectionSuppressed: true, savedBindings: 3, portableInert: true, tamperRejected: true, editSuppressed: true,
    projectSwitchSuppressed: true, scientificAdmission: false };
} catch (error) {
  const codes = ['WAIT','SEED','COMMIT_SELECTION','SAVED','OUTCOMES','FILTER','PORTABLE','FOCUS','TAMPER_INPUT','CLEAR','TAMPER','EDIT_STALE','PROJECT_STALE','OTHER','CAMPAIGN'];
  report = { ok: false, phase, code: codes.includes(error?.fixtureCode) ? error.fixtureCode : 'UNCLASSIFIED' };
} finally { if (backend) await backend.close(); }
await fetch('/__generated_discovery_workbench_result', { method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
