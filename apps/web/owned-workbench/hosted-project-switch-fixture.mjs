import { SyntheticCeramicController } from '/packages/chains/src/chain-ceramic-controller.js';
import { sha256Text } from '/packages/chains/src/sha256.js';

const el = id => document.getElementById(id);
const panel = () => el('chain-ceramic-panel');
const part = name => panel().querySelector('[data-part="' + name + '"]');
const check = (value, code) => { if (!value) throw Error(code); };
const wait = async predicate => {
  const deadline = performance.now() + 15000;
  while (!predicate()) {
    check(performance.now() < deadline, 'TIMEOUT_' + phase);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
};
let phase = 'IMPORT';
async function create(title) {
  const previous = el('project-id').value;
  el('title').value = title; el('create').click();
  await wait(() => el('project-state').textContent.includes('indexeddb') && el('project-id').value !== previous);
  const id = el('project-id').value;
  check(id.startsWith('project:'), 'PROJECT_ID'); return id;
}
async function open(id) {
  el('project-id').value = id; el('open').click();
  await wait(() => el('project-state').textContent.startsWith(id + ' '));
}
async function exported() {
  el('retained-project-text').value = ''; el('export-chain-project-text').click();
  await wait(() => el('retained-project-text').value.length > 0);
  return el('retained-project-text').value;
}
const records = text => JSON.parse(text).revisions.at(-1).document.authoredRecords
  .filter(row => row.kind === 'retained-chain-evidence');
async function initial() {
  phase = 'CREATE_OTHER'; const other = await create('Synthetic other project');
  phase = 'CREATE_TARGET'; const target = await create('Synthetic target project');
  check(target !== other, 'DISTINCT_PROJECTS');
  phase = 'RUN'; part('run').click();
  await wait(() => part('status').textContent.startsWith('Synthetic handoff retained.'));
  check(!part('save-evidence').disabled, 'NATIVE_RESULT');
  // Hold the public export only after the real controller has produced its portable text.
  const prototype = SyntheticCeramicController.prototype, original = prototype.export;
  let release, entered = false, portableHash;
  const gate = new Promise(resolve => { release = resolve; });
  prototype.export = async function (...args) {
    const text = await original.apply(this, args);
    check(typeof text === 'string' && text.length > 0, 'REAL_EXPORT');
    portableHash = await sha256Text(text); entered = true;
    await gate; return text;
  };
  try {
    phase = 'HOLD'; part('save-evidence').click(); await wait(() => entered);
    check(part('status').textContent === 'Saving retained evidence.', 'SAVE_PENDING');
    phase = 'SWITCH'; el('project-id').value = other; el('open').click();
    await wait(() => el('status').textContent.includes('Project actions are blocked'));
    check(el('project-state').textContent.startsWith(target + ' '), 'TARGET_STILL_ACTIVE');
  } finally { prototype.export = original; release(); }
  phase = 'SAVED'; await wait(() => part('status').textContent.startsWith('Evidence retained in ' + target + ' '));
  check(el('project-id').value === target, 'TARGET_RESTORED');
  const targetText = await exported(), targetRecords = records(targetText);
  check(targetRecords.length === 1 && targetRecords[0].owner === 'chain-ceramic' &&
    await sha256Text(JSON.parse(targetRecords[0].packageText).entries.find(e => e.id === 'project').data) === portableHash, 'TARGET_BINDING');
  phase = 'OPEN_OTHER'; await open(other);
  const otherText = await exported(); check(records(otherText).length === 0, 'OTHER_UNCHANGED');
  sessionStorage.setItem('project-switch-fixture', JSON.stringify({ target, other, portableHash,
    targetHash: await sha256Text(targetText), otherHash: await sha256Text(otherText) }));
  location.reload();
}
async function reopened(saved) {
  phase = 'REOPEN_TARGET'; await open(saved.target);
  check(part('save-evidence').disabled, 'NO_AUTO_RUN');
  const targetText = await exported(), rows = records(targetText);
  check(await sha256Text(targetText) === saved.targetHash && rows.length === 1 &&
    await sha256Text(JSON.parse(rows[0].packageText).entries.find(e => e.id === 'project').data) === saved.portableHash, 'TARGET_DURABLE');
  el('inspect-chain-evidence').click(); await wait(() => el('retained-chain-select').options.length === 1);
  const inspected = JSON.parse(el('retained-chain-data').textContent)[0];
  check(inspected.owner === 'chain-ceramic' && inspected.trust === 'integrity-checked-untrusted' &&
    inspected.sha256 === rows[0].sha256, 'UNTRUSTED_INSPECTION');
  el('show-chain-package').click(); await wait(() => el('retained-chain-package').value.length > 0);
  check(JSON.parse(el('retained-chain-package').value).entries.some(e => e.id === 'project'), 'PACKAGE_EXPORT');
  phase = 'REOPEN_OTHER'; await open(saved.other);
  const otherText = await exported();
  check(await sha256Text(otherText) === saved.otherHash && records(otherText).length === 0, 'OTHER_DURABLE');
  sessionStorage.removeItem('project-switch-fixture');
  return { ok: true, target: saved.target, other: saved.other, targetSHA256: saved.targetHash,
    otherSHA256: saved.otherHash, portableSHA256: saved.portableHash, recordSHA256: rows[0].sha256,
    visibleBlock: true, targetRecords: 1, otherRecords: 0, trust: inspected.trust,
    scope: 'One live open attempt while real ceramic export is held after completion; native IndexedDB. No arbitrary switch-race coverage.',
    scheduling: 'Public controller export wrapped after real export, restored before release; no backend substitution.' };
}
let report;
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  const saved = JSON.parse(sessionStorage.getItem('project-switch-fixture') ?? 'null');
  if (saved) report = await reopened(saved); else await initial();
} catch (error) { report = { ok: false, phase, code: String(error.message).slice(0, 96) }; }
if (report) await fetch('/__project_switch_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify(report) });
