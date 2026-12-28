import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { declaredCandidateChoices, readIssuedCandidateTerminal, runDeclaredCandidateTerminal } from '../packages/chains/src/candidate-proposal-service.ts';
import { dispatchCandidateAgent } from '../packages/sdk/src/candidate-proposal-agent.mjs';
import { issueAndReviewTerminalSourceFit, issueTerminalSourceFitRecord, readIssuedTerminalSourceFitRecord } from '../packages/sdk/src/terminal-source-fit.ts';
import { mountCandidateProposals } from '../apps/web/candidate-proposals/view.mjs';

const budget = { maxAttempts: 2, maxHypotheses: 2, maxSiteVisits: 4, maxBalanceOperations: 20000, maxRouteCalls: 1, maxRouteTargets: 2 };
async function request(runId, requiredForm = 'powder') {
  const choices = await declaredCandidateChoices(), choice = choices[0];
  return { context: 'confined-kcl', hypothesisIndex: 0, terminalRequest: {
    selection: { parentId: choice.parentId, policyId: choice.policyId, runId, seed: 'seed:' + runId,
      budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } },
    templateId: 'demo:terminal-template', requiredForm, budget
  } };
}

test('selected product form and source context are bound only from the live issued terminal result', async () => {
  const input = await request('cd071-fit-native'), issued = await runDeclaredCandidateTerminal(input.terminalRequest);
  const hypothesis = issued.terminal.hypotheses[input.hypothesisIndex];
  assert(hypothesis);
  const record = await issueTerminalSourceFitRecord(issued, hypothesis.id, input.context);
  assert.equal(record.schema, 'terminal-source-fit-issuance@1');
  assert.equal(record.selectedOutput.candidateId, hypothesis.candidateId);
  assert.equal(record.selectedOutput.candidatePhaseId, issued.terminal.batch.candidates.find(c => c.id === hypothesis.candidateId).phase.id);
  assert.equal(record.selectedOutput.outputStateId, hypothesis.processAssessment.outputStateId);
  assert.equal(record.selectedOutput.requestedForm, issued.terminal.request.requiredForm);
  assert.equal(record.selectedOutput.outputForm, hypothesis.recipe.states.find(s => s.id === record.selectedOutput.outputStateId).form.value);
  assert.deepEqual(record.selectedOutput.path.map(x => x.operation), record.assessment.path.map(x => x.operation));
  assert.equal(record.sourceRightsBinding.rightsVerified, false);
  assert.equal(record.sourceRightsBinding.redistributionGranted, false);
  assert.equal(record.lotBinding.lotId, null);
  assert.equal(record.assessment.physicalQualification, false);
  assert.equal(await readIssuedTerminalSourceFitRecord(record), record);
  assert.throws(() => readIssuedCandidateTerminal(structuredClone(issued)));
  await assert.rejects(issueTerminalSourceFitRecord(structuredClone(issued), hypothesis.id, input.context));
  await assert.rejects(issueTerminalSourceFitRecord(issued, 'wrong-hypothesis', input.context));
  for (const change of [
    value => { value.selectedOutput.candidateId = 'candidate:wrong'; },
    value => { value.selectedOutput.candidatePhaseId = 'phase:wrong'; },
    value => { value.selectedOutput.path[0].operation = 'growth'; },
    value => { value.selectedOutput.outputForm = 'film'; },
    value => { value.sourceRightsBinding.declaredLicense = 'caller supplied'; },
    value => { value.sourceRightsBinding.context = 'magnesite'; },
    value => { value.lotBinding.lotId = 'lot:unrelated'; }
  ]) {
    const edited = structuredClone(record); change(edited);
    await assert.rejects(readIssuedTerminalSourceFitRecord(edited));
  }
});

test('film request stays blocked when the exact selected output lacks growth and film form', async () => {
  const input = await request('cd071-fit-film', 'film'), result = await issueAndReviewTerminalSourceFit(input);
  assert.equal(result.selectedOutput.requestedForm, 'film');
  assert.notEqual(result.selectedOutput.outputForm, 'film');
  assert(result.selectedOutput.requiredOperations.includes('growth'));
  assert(result.selectedOutput.missingOperations.includes('growth'));
  assert(result.assessment.reasons.includes('SELECTED_OUTPUT_FORM_MISMATCH_OR_UNKNOWN'));
  assert.equal(result.lotBinding.state, 'no physical lot supplied or inferred');
  await assert.rejects(issueAndReviewTerminalSourceFit({ ...input, rights: { license: 'CC BY' } }));
  await assert.rejects(issueAndReviewTerminalSourceFit({ ...input, lot: { lotId: 'lot:made-up' } }));
});

test('serialized agent issues and assesses in one call; copied response cannot be replayed as native', async () => {
  const input = await request('cd071-fit-agent');
  const envelope = JSON.parse(await dispatchCandidateAgent(JSON.stringify({ protocolVersion: 1, requestId: 'cd071-fit-agent-1',
    method: 'candidates.terminal.source-fit', arguments: [input] })));
  assert.equal(envelope.ok, true);
  assert.equal(envelope.value.authority, 'same-service-instance native issuance; returned JSON is not an issuance token');
  assert.equal(envelope.value.sourceRightsBinding.rightsVerified, false);
  assert.equal(envelope.value.lotBinding.lotId, null);
  await assert.rejects(readIssuedTerminalSourceFitRecord(envelope.value));
});

test('headless terminal-source-fit command returns the same bounded issuance without fetching', async () => {
  const input = await request('cd071-fit-headless');
  const child = spawnSync(process.execPath, ['apps/headless/commands/terminal-source-fit.mjs'], {
    input: JSON.stringify(input), encoding: 'utf8', timeout: 20000, maxBuffer: 2 * 1024 * 1024
  });
  assert.equal(child.error, undefined);
  assert.equal(child.status, 0, child.stderr);
  const output = JSON.parse(child.stdout);
  assert.equal(output.mode, 'terminal-source-fit');
  assert.match(output.trust, /^native-issued-assessment-same-call/u);
  assert.equal(output.fetchPolicy, 'deny-all-fetch');
  assert.equal(output.fetchAttempts, 0);
  assert.equal(output.result.lotBinding.lotId, null);
  assert.equal(output.result.sourceRightsBinding.redistributionGranted, false);
});

test('owned workbench selection runs and reviews one live issued hypothesis in the chosen source context', async () => {
  class Element {
    constructor(doc) { this.ownerDocument = doc; this.children = []; this.handlers = new Map(); this.attributes = new Map();
      this.dataset = {}; this.value = ''; this.textContent = ''; this.disabled = false; this.selectedIndex = 0; }
    set innerHTML(value) {
      this._html = value; this.controls = new Map();
      for (const match of value.matchAll(/data-([a-z-]+)(?:\s+[^>]*?value="([^"]*)")?/gu)) {
        const name = match[1];
        if (!this.controls.has(name)) { const node = new Element(this.ownerDocument); node.value = match[2] ?? ''; this.controls.set(name, node); }
      }
      const form = this.controls.get('form'); if (form) form.value = 'powder';
      const source = this.controls.get('source-context'); if (source) source.value = 'confined-kcl';
    }
    get innerHTML() { return this._html ?? ''; }
    querySelector(selector) { return this.controls.get(selector.match(/\[data-([a-z-]+)\]/u)?.[1]); }
    addEventListener(type, fn, options = {}) { const rows = this.handlers.get(type) ?? []; rows.push({ fn, signal: options.signal }); this.handlers.set(type, rows); }
    async dispatch(type) { await Promise.all((this.handlers.get(type) ?? []).filter(row => !row.signal?.aborted).map(row => row.fn({ target: this }))); }
    click() { return this.dispatch('click'); }
    replaceChildren(...children) { this.children = [...children]; this.value = children[0]?.value ?? ''; this.selectedIndex = children.length ? 0 : -1; }
    append(child) { this.children.push(child); if (this.children.length === 1) { this.value = child.value; this.selectedIndex = 0; } }
    get options() { return this.children; }
    setAttribute(name, value) { this.attributes.set(name, value); }
    removeAttribute(name) { this.attributes.delete(name); }
    focus() {}
    remove() {}
    get valueAsNumber() { return Number(this.value); }
    set selectedIndex(value) { this._selectedIndex = value; if (this.children?.[value]) this.value = this.children[value].value; }
    get selectedIndex() { return this._selectedIndex ?? 0; }
  }
  const doc = { createElement: () => new Element(doc), getElementById: () => null };
  const area = new Element(doc); area.children = []; area.append = child => area.children.push(child);
  const choices = await declaredCandidateChoices();
  let terminalInput;
  const view = mountCandidateProposals(area, {
    choices: async () => choices,
    run: async () => { throw Error('unexpected proposal run'); }, screen: async () => { throw Error('unexpected screen'); },
    terminal: async input => { terminalInput = input; return runDeclaredCandidateTerminal(input); },
    terminalDemo: { templateId: 'demo:terminal-template' },
    reviewTerminal: issueTerminalSourceFitRecord,
    canSaveTerminal: () => false, inspectTerminal: async () => ({}), exportTerminal: async () => '', saveTerminal: async () => ({})
  });
  const el = name => area.children[0].querySelector('[data-' + name + ']');
  await el('load').click();
  assert.equal(el('selection').options.length, choices.length);
  await el('terminal').click();
  assert(el('fit-result').textContent, el('fit-status').textContent);
  const record = JSON.parse(el('fit-result').textContent);
  assert.equal(record.schema, 'terminal-source-fit-issuance@1');
  assert.equal(terminalInput.requiredForm, 'powder');
  assert.equal(record.sourceRightsBinding.context, 'confined-kcl');
  assert.equal(record.lotBinding.lotId, null);
  assert.match(el('fit-status').textContent, /candidate .* phase .* output/u);
  view.dispose();
});
