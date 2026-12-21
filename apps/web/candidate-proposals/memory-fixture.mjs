import { mountCandidateProposals } from '/apps/web/candidate-proposals/view.mjs';
import { declaredCandidateChoices, runDeclaredCandidateProposal, runDeclaredCandidateScreen,
  runDeclaredCandidateTerminal, readIssuedCandidateTerminal, declaredTerminalDemo } from '/packages/chains/src/candidate-proposal-service.js';
import { sha256Text } from '/packages/chains/src/sha256.js';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '/packages/projects/src/owned-project-contracts.js';
import { MemoryProjectBackend } from '/packages/projects/src/store.js';
import { WorkbenchProjectSession } from '/apps/headless/src/project-session.js';
import { saveCandidateTerminalEvidence, inspectCandidateTerminalEvidence, exportCandidateTerminalResearchPackage,
  inspectCandidateTerminalResearchPackage } from '/apps/headless/src/candidate-terminal-project.js';

const nonce = new URL(location.href).searchParams.get('nonce');
let checks = 0, phase = 'OPEN';
const check = (ok, code) => { if (!ok) throw Error(code); checks++; };
const rejects = async work => { try { await work(); return false; } catch { return true; } };
const wait = async predicate => {
  const deadline = performance.now() + 30000;
  while (!predicate()) {
    if (performance.now() > deadline) throw Error('WAIT');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
};
let report;
try {
  const inputs = {}, initial = {
    source: { documentId: 'document:memory-candidate-fixture', revision: 1, source: '', hash: await sha256Text('') },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
      schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: await sha256Text(JSON.stringify(inputs)) },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {}
  };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const session = await WorkbenchProjectSession.open(store, 'project:memory-candidate-fixture', 'Synthetic candidate evidence', initial);
  let selected = session, generated, issued, saved;
  const area = document.createElement('section'); document.body.append(area);
  const view = mountCandidateProposals(area, {
    choices: declaredCandidateChoices,
    run: async (request, signal) => { generated = await runDeclaredCandidateProposal(request, signal); return generated; },
    screen: runDeclaredCandidateScreen,
    terminal: async (request, signal) => { issued = await runDeclaredCandidateTerminal(request, signal); return issued; },
    terminalDemo: declaredTerminalDemo,
    canSaveTerminal: result => { try { readIssuedCandidateTerminal(result); return true; } catch { return false; } },
    saveTerminal: async (result, parent) => {
      const { id, revision } = session.state.project;
      saved = await saveCandidateTerminalEvidence(session, result, id, revision, parent, () => selected === session);
      return saved;
    },
    inspectTerminal: async () => {
      const { id, revision } = session.state.project;
      const result = await inspectCandidateTerminalEvidence(session.document.authoredRecords);
      if (selected !== session || session.state.project.id !== id || session.state.project.revision !== revision) throw Error('STALE');
      return result;
    },
    exportTerminal: async () => {
      const { id, revision } = session.state.project;
      return exportCandidateTerminalResearchPackage(session, id, revision, () => selected === session);
    }
  });
  const el = name => area.querySelector('[data-' + name + ']');
  const status = el('status'), result = el('result');
  el('load').click(); await wait(() => !el('start').disabled);
  check(el('selection').options.length > 0 && declaredTerminalDemo.physicallyAdmittedChoices === 0, 'CHOICES');
  const selection = el('selection').value;
  phase = 'GENERATE';
  el('start').click(); await wait(() => !el('start').disabled);
  check(!!generated && status.textContent.startsWith('Hypothetical unrelaxed proposals:'), 'GENERATED');
  const originalId = session.state.project.id, originalRevision = session.state.project.revision;
  check(await rejects(() => saveCandidateTerminalEvidence(session, generated, originalId, originalRevision, null, () => true)), 'GENERATED_NOT_ISSUED');
  phase = 'TERMINAL';
  el('terminal').click(); await wait(() => !el('terminal').disabled);
  check(!!issued && status.textContent.startsWith('Synthetic terminal demonstration:') && !el('save').disabled, 'TERMINAL');
  check(readIssuedCandidateTerminal(issued).outcome === issued, 'LIVE_ISSUANCE');
  check(await rejects(() => saveCandidateTerminalEvidence(session, structuredClone(issued), originalId, originalRevision, null, () => true)), 'CLONE_REJECTED');
  check(session.state.project.revision === originalRevision && session.document.authoredRecords.length === 0, 'NO_FORGED_WRITE');
  phase = 'SAVE';
  el('save').click(); await wait(() => !el('save').disabled || !!saved || status.textContent.startsWith('Save unavailable'));
  check(!!saved && saved.projectId === originalId && saved.revision === originalRevision + 1 && saved.accepted === 'unsaved-memory'
    && saved.readback === 'verified-untrusted' && saved.publicationAllowed, 'MEMORY_SAVE');
  check(session.state.project.revisions[0].document.authoredRecords.length === 0 && session.document.authoredRecords.length === 1, 'HISTORY');
  const record = session.document.authoredRecords[0];
  check(record.sha256 === saved.recordSHA256 && JSON.stringify(record.result) === JSON.stringify(issued)
    && record.executionKind === 'native' && record.compiler === null, 'RECORD_IDENTITY');
  check(await rejects(() => saveCandidateTerminalEvidence(session, issued, originalId, originalRevision, null, () => true)), 'STALE_REVISION');
  phase = 'INSPECT';
  el('inspect').click(); await wait(() => status.textContent.startsWith('Saved terminal evidence'));
  const inspected = JSON.parse(result.textContent);
  check(inspected.authority === 'none' && inspected.executed === false && inspected.entries.length === 1
    && inspected.entries[0].status === 'integrity-checked-untrusted' && inspected.entries[0].record.sha256 === saved.recordSHA256, 'INSPECT');
  check(await rejects(() => saveCandidateTerminalEvidence(session, inspected.entries[0].record, originalId,
    session.state.project.revision, null, () => true)), 'INSPECTED_NOT_ISSUED');
  phase = 'EXPORT';
  el('export').click(); await wait(() => !!el('package').value || status.textContent.startsWith('Research package export unavailable'));
  const packageText = el('package').value;
  check(!!packageText, 'PACKAGE');
  const opened = await inspectCandidateTerminalResearchPackage(packageText);
  check(opened.originalProjectId === originalId && opened.revision === saved.revision && opened.authority === 'none'
    && !opened.imported && !opened.executed && opened.evidence.entries[0].record.sha256 === saved.recordSHA256, 'PACKAGE_IDENTITY');
  check(JSON.stringify(opened.evidence.entries[0].record.result) === JSON.stringify(issued), 'PACKAGE_RESULT');
  check(await rejects(() => saveCandidateTerminalEvidence(session, opened.evidence.entries[0].record, originalId,
    session.state.project.revision, null, () => true)), 'PACKAGE_NOT_ISSUED');
  phase = 'SELECTION';
  check(el('selection').value === selection, 'SELECTION_RETAINED');
  el('selection').dispatchEvent(new Event('change'));
  check(el('save').disabled && !result.textContent && !el('package').value && session.document.authoredRecords[0].sha256 === saved.recordSHA256, 'SELECTION_INVALIDATED');
  selected = undefined; view.dispose(); area.remove();
  report = { ok: true, checks, synthetic: true, backend: 'memory', realIssuance: true, importedAuthority: false };
} catch (error) { report = { ok: false, phase, code: String(error.message).slice(0, 64), checks }; }
await fetch('/__candidate_memory_result', { method: 'POST', headers: {
  'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
