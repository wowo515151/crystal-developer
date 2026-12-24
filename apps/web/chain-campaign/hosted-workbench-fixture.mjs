// Hosted-only DOM driver. The declared campaign and native services are unchanged.
const failureCodes = new Set(['DOM_TIMEOUT','EXPORT','REOPEN','DENOMINATOR','MOUNT','PREFIX','DISPOSE',
  'CANCEL_WINDOW','LOCAL_HANDLE','PARTIAL','RUN','STEPS','RESUMED_ENTRIES','SELECTION','BINDING',
  'RETAINED_ROWS','REEXPORT','CROSS_VIEW','LEGACY_BINDING','LEGACY_AUTHORITY','UNKNOWN_BUNDLE','TAMPERED',
  'UNCLASSIFIED_ASSERTION']);
const check = (condition, code) => { if (!condition) throw Error(failureCodes.has(code) ? code : 'UNCLASSIFIED_ASSERTION'); };
const part = (root, name) => root.querySelector(`[data-part="${name}"]`);
const status = root => part(root, 'status').textContent;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const wait = async predicate => {
  const deadline = performance.now() + 15000;
  while (!predicate()) {
    if (performance.now() >= deadline) throw Error('DOM_TIMEOUT');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
};
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
  byte => byte.toString(16).padStart(2, '0')).join('');
const unpack = text => JSON.parse(text).revisions.at(-1).document.authoredRecords[0].evidence;
const details = root => Array.from(part(root, 'rows').children, li => JSON.parse(li.querySelector('pre').textContent));
const nonce = new URL(location.href).searchParams.get('nonce');
let phase = 'INIT';

async function exported(root) {
  part(root, 'project').value = ''; part(root, 'export').click();
  await wait(() => status(root) === 'Project JSON ready to copy.' || status(root).startsWith('Export rejected:'));
  check(status(root) === 'Project JSON ready to copy.', 'EXPORT');
  return part(root, 'project').value;
}
async function reopen(root, text) {
  part(root, 'project').value = text; part(root, 'reopen').click();
  await wait(() => status(root) === 'Imported evidence checked for consistency. Restart unavailable.' ||
    status(root).startsWith('Project rejected:'));
  check(status(root) === 'Imported evidence checked for consistency. Restart unavailable.' &&
    part(root, 'resume').disabled && part(root, 'coverage').textContent.startsWith('Imported, untrusted'), 'REOPEN');
}
function checkRows(root, expected) {
  const rows = details(root);
  check(same(rows.map(row => row.id), ['triangle','repeat','equal','invalid','outside']) &&
    same(rows.map(row => row.status), expected) && rows[1].duplicateOf === 'triangle' &&
    rows.every(row => /^[a-f0-9]{64}$/.test(row.inputSHA256) && /^[a-f0-9]{64}$/.test(row.definitionSHA256)),
    'DENOMINATOR');
  return rows;
}
async function cases(root, cancel) {
  check(root && part(root, 'run'), 'MOUNT');
  let partial = null, progress = [], initialProgress = null, cancelObserved = false, cancelAvailable = true;
  const observer = new MutationObserver(() => {
    const match = /^Settled (\d+)\/(\d+) executable · (\d+) requested · (\w+) · ([\w-]+) · ([\w-]+)$/.exec(status(root));
    if (match && progress.at(-1)?.settled !== Number(match[1])) progress.push({ settled: Number(match[1]),
      executable: Number(match[2]), requested: Number(match[3]), id: match[4], disposition: match[5], status: match[6] });
    if (cancel && !cancelObserved && match?.[4] === 'triangle' && match[5] === 'executed' && match[6] === 'succeeded') {
      const button = part(root, 'cancel');
      if (button.disabled) cancelAvailable = false;
      else { cancelObserved = true; button.click(); }
    }
  });
  observer.observe(part(root, 'status'), { childList: true, characterData: true, subtree: true });
  part(root, 'run').click();
  if (cancel) {
    phase = 'CANCEL'; await wait(() => status(root) === 'Campaign retained. Inspect coverage and row outcomes.');
    check(cancelObserved && cancelAvailable, 'CANCEL_WINDOW');
    checkRows(root, ['succeeded','duplicate','skipped','validation-failed','skipped']);
    check(!part(root, 'resume').disabled, 'LOCAL_HANDLE');
    const text = await exported(root); partial = unpack(text);
    check(partial.rows[0].status === 'succeeded' && partial.rows[2].status === 'skipped', 'PARTIAL');
    initialProgress = progress; progress = []; phase = 'RESUME'; part(root, 'resume').click();
  }
  await wait(() => status(root) === 'Campaign retained. Inspect coverage and row outcomes.' ||
    status(root).startsWith('Operation rejected:'));
  check(status(root) === 'Campaign retained. Inspect coverage and row outcomes.', 'RUN');
  const rows = checkRows(root, ['succeeded','duplicate','succeeded','validation-failed','operator-failed']);
  check(part(root, 'resume').disabled && rows[0].steps.length === 2 &&
    rows[0].steps.every(step => step.status === 'succeeded' && /^[a-f0-9]{64}$/.test(step.artifactSHA256)), 'STEPS');
  if (partial) check(same(progress.filter(row => row.disposition === 'executed').map(row => row.id), ['equal','outside']) &&
    progress.length === 5 && progress.every((row, index) => row.settled === index + 1 && row.executable === 5 && row.requested === 5),
  'RESUMED_ENTRIES');
  observer.disconnect();
  const select = part(root, 'selection'); select.value = 'equal'; select.dispatchEvent(new Event('change'));
  const selected = JSON.parse(part(root, 'selected').textContent);
  check(selected.id === 'equal' && selected.source.id === 'triangleEqual' && selected.steps.length === 2, 'SELECTION');
  phase = 'EXPORT'; const text = await exported(root), evidence = unpack(text);
  const identity = JSON.parse(part(root, 'identity').textContent);
  check(identity.methodAvailability === 'current-native' && evidence.manifest.methodBundleSHA256 === identity.methodBundleSHA256 &&
    evidence.manifestSHA256 === identity.manifestSHA256 && evidence.rows.length === 5 &&
    same(evidence.rows[0].result.results.map(node => node.artifact.sha256), rows[0].steps.map(step => step.artifactSHA256)) &&
    same(evidence.manifest.entries[2].geometry.source, selected.source) &&
    evidence.rows[2].inputSHA256 === selected.inputSHA256 && evidence.rows[2].definitionSHA256 === selected.definitionSHA256,
    'BINDING');
  if (partial) check(same(partial.rows[0], evidence.rows[0]) && same(partial.rows[1], evidence.rows[1]) &&
    same(partial.rows[3], evidence.rows[3]), 'RETAINED_ROWS');
  phase = 'REOPEN'; await reopen(root, text);
  check(select.value === 'equal' && same(JSON.parse(part(root, 'selected').textContent), selected) &&
    same(unpack(await exported(root)), evidence), 'REEXPORT');
  return { manifest: evidence.manifestSHA256, bundle: identity.methodBundleSHA256, evidence: evidence.evidenceSHA256,
    rows: rows.map(row => row.status), artifacts: rows[0].steps.map(step => step.artifactSHA256),
    progress, initialProgress, retained: !!partial, project: await digest(text) };
}
async function isolation() {
  const { mountChainCampaign } = await import('./view.mjs');
  const a = document.createElement('div'), b = document.createElement('div'); document.body.append(a, b);
  const first = mountChainCampaign(a, { prefix: 'fixture-one-' }), second = mountChainCampaign(b, { prefix: 'fixture-two-' });
  const old = a.firstElementChild;
  check(part(a, 'run').id !== part(b, 'run').id, 'PREFIX');
  first.dispose(); first.dispose();
  check(!old.isConnected && status(b) === 'Ready.', 'DISPOSE');
  second.dispose(); a.remove(); b.remove(); return true;
}
let report;
try {
  if (location.pathname === '/index.html') {
    phase = 'WORKBENCH_MOUNT'; const root = document.getElementById('chain-campaign-panel');
    await wait(() => root && part(root, 'run'));
    phase = 'WORKBENCH_ISOLATION'; const isolated = await isolation();
    phase = 'WORKBENCH_INITIAL_RUN'; const row = await cases(root, true);
    if (new URL(location.href).searchParams.get('scope') === 'owned-settlement') report = { ok: true, isolated, workbench: row };
    else {
      sessionStorage.setItem('chain-campaign-fixture', JSON.stringify({ isolated, row }));
      location.href = '/apps/web/chain-campaign/index.html?nonce=' + encodeURIComponent(nonce);
    }
  } else {
    phase = 'STANDALONE'; const prior = JSON.parse(sessionStorage.getItem('chain-campaign-fixture'));
    sessionStorage.removeItem('chain-campaign-fixture');
    const root = document.getElementById('chain-campaign-root'); await wait(() => part(root, 'run'));
    const row = await cases(root, false);
    check(prior?.isolated && same(row.rows, prior.row.rows) && row.manifest === prior.row.manifest &&
      row.bundle === prior.row.bundle && row.evidence === prior.row.evidence && same(row.artifacts, prior.row.artifacts), 'CROSS_VIEW');
    phase = 'LEGACY'; const legacyText = await (await fetch('/__chain_campaign_legacy')).text();
    await reopen(root, legacyText);
    const identity = JSON.parse(part(root, 'identity').textContent);
    check(identity.methodAvailability === 'historical-unavailable-for-replay' &&
      same(unpack(await exported(root)), unpack(legacyText)), 'LEGACY_BINDING');
    phase = 'METHOD_GUARDS';
    const { runChainCampaign, resumeChainCampaign, verifyCampaignEvidence } = await import('/packages/chains/src/chain-campaign.js');
    const legacy = unpack(legacyText);
    const rejects = async action => { try { await action(); return false; } catch { return true; } };
    check(await rejects(() => runChainCampaign(legacy.manifest)) &&
      await rejects(() => resumeChainCampaign({ evidence: legacy }, legacy.manifest)), 'LEGACY_AUTHORITY');
    const unknown = structuredClone(legacy); unknown.manifest.methodBundleSHA256 = '1'.repeat(64);
    check(await rejects(() => runChainCampaign(unknown.manifest)) &&
      await rejects(() => verifyCampaignEvidence(unknown)), 'UNKNOWN_BUNDLE');
    const tampered = structuredClone(legacy); tampered.rows[0].inputSHA256 = '0'.repeat(64);
    check(await rejects(() => verifyCampaignEvidence(tampered)), 'TAMPERED');
    report = { ok: true, isolated: true, workbench: prior.row, standalone: row, legacyBundle: identity.methodBundleSHA256,
      legacyUntrusted: true, legacyNoResume: true, unknownRejected: true, tamperedRejected: true };
  }
} catch (error) { report = { ok: false, phase, code: failureCodes.has(error?.message) ? error.message : 'UNCLASSIFIED_ASSERTION' }; }
if (report) await fetch('/__chain_campaign_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
