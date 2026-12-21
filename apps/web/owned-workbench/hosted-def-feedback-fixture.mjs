const check = (condition, code) => { if (!condition) throw Error(code); };
const part = (root, name) => root.querySelector('[data-part="' + name + '"]');
const status = root => part(root, 'status').textContent;
const edit = (field, value) => {
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
};
async function wait(predicate) {
  const end = performance.now() + 15000;
  while (!predicate()) {
    check(performance.now() < end, 'DOM_TIMEOUT');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}
async function click(root, name, expected) {
  check(!part(root, name).disabled, 'CONTROL_DISABLED');
  part(root, name).click();
  await wait(() => status(root).startsWith(expected) || status(root).startsWith('Operation rejected:'));
  check(status(root).startsWith(expected), 'ACTION_REJECTED');
}
const nonce = new URL(location.href).searchParams.get('nonce');
let phase = 'MOUNT', fetchCount = 0;
const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (...args) => { fetchCount++; return realFetch(...args); };
let report;
try {
  await wait(() => status(document.getElementById('chain-f-panel')) === 'Source studies loaded.');
  const before = fetchCount, ids = new Set(), rows = [];
  for (const name of ['thermal', 'zt', 'ceramic', 'slme', 'campaign']) {
    phase = name.toUpperCase();
    const root = document.getElementById('chain-' + name + '-panel');
    const field = part(root, 'project'), id = field.getAttribute('aria-describedby');
    const message = document.getElementById(id);
    check(id && !ids.has(id) && message && root.contains(message), 'FIELD_ASSOCIATION');
    ids.add(id);
    const campaign = name === 'campaign', slme = name === 'slme';
    await click(root, 'run', campaign ? 'Campaign retained.' : slme ? 'Synthetic screening retained.'
      : name === 'thermal' ? 'Synthetic screen retained.' : 'Synthetic handoff retained.');
    await click(root, 'export', slme ? 'Evidence JSON ready to copy.' : 'Project JSON ready to copy.');
    const original = field.value;
    check(original.length > 0, 'EXPORT_EMPTY');
    await click(root, 'reopen', campaign ? 'Imported evidence checked for consistency.' : 'Imported evidence inspected.');
    const identity = part(root, 'identity').textContent;
    check(campaign ? part(root, 'coverage').textContent.startsWith('Imported, untrusted')
      : identity.startsWith('Imported, integrity checked only'), 'IMPORTED_IDENTITY');
    edit(field, '{');
    part(root, 'reopen').click();
    await wait(() => status(root).startsWith(campaign ? 'Project rejected:' : 'Operation rejected:'));
    check(field.getAttribute('aria-invalid') === 'true' && message.textContent &&
      document.activeElement === field && part(root, 'identity').textContent === identity, 'INLINE_ERROR');
    edit(field, original);
    check(!field.hasAttribute('aria-invalid') && !message.textContent, 'ERROR_CLEARED');
    part(root, 'reopen').click();
    check(campaign ? !field.disabled && status(root).startsWith('Inspecting portable evidence.')
      : !part(root, 'cancel').disabled, 'INSPECTION_PENDING');
    edit(field, '{');
    const cancelled = campaign ? 'Project text changed. Pending inspection cancelled. Prior campaign retained.'
      : slme ? 'Evidence text changed. Pending inspection cancelled. Prior result retained.'
        : 'Project text changed. Pending inspection cancelled. Prior result retained.';
    check(status(root) === cancelled && (campaign || part(root, 'cancel').disabled), 'EDIT_CANCEL');
    await new Promise(resolve => setTimeout(resolve, 250));
    check(status(root) === cancelled && part(root, 'identity').textContent === identity, 'LATE_PUBLICATION');
    await click(root, 'export', slme ? 'Evidence JSON ready to copy.' : 'Project JSON ready to copy.');
    check(field.value === original, 'EXPORT_IDENTITY');
    rows.push({ name, association: true, focus: true, clear: true, pendingEdit: true, retainedExport: true });
  }
  for (const [name, fieldName, exportName, reopenName, exported, imported, display] of [
    ['d','project','export','reopen','Project JSON ready to copy.','Imported evidence inspected.','identity'],
    ['e','package','export','reopen','Portable JSON ready in the text field.','Integrity checked.','identity'],
    ['f','package','export','reopen','Portable JSON ready in the text field.','Integrity checked.','summary'],
    ['f-comparison','comparison-package','comparison-export','comparison-reopen','Comparison JSON ready.','Comparison integrity checked.','comparison-result']
  ]) {
    phase = name.toUpperCase().replace('-', '_');
    const root = document.getElementById('chain-' + (name.startsWith('f') ? 'f' : name) + '-panel');
    if (name === 'd' || name === 'e' || name === 'f') {
      await click(root, 'run', name === 'd' ? 'Result retained.' : name === 'e'
        ? 'Native chain completed.' : 'Native case retained.');
    } else await click(root, 'compare', 'Comparison retained.');
    await click(root, exportName, exported);
    const field = part(root, fieldName), original = field.value;
    check(original.length > 0, 'EXPORT_EMPTY');
    await click(root, reopenName, imported);
    const previous = part(root, display).textContent, id = field.getAttribute('aria-describedby');
    const message = document.getElementById(id);
    check(id && !ids.has(id) && message && root.contains(message), 'FIELD_ASSOCIATION'); ids.add(id);
    edit(field, '{'); part(root, reopenName).click();
    await wait(() => /^(Operation|Package|Comparison) rejected:/.test(status(root)));
    check(field.getAttribute('aria-invalid') === 'true' && message.textContent && document.activeElement === field &&
      part(root, display).textContent === previous, 'INLINE_ERROR');
    if (name.startsWith('f')) {
      const other = part(root, fieldName === 'package' ? 'comparison-package' : 'package');
      check(!other.hasAttribute('aria-invalid') && other.getAttribute('aria-describedby') !== id, 'TARGET_SEPARATION');
    }
    edit(field, original); check(!field.hasAttribute('aria-invalid') && !message.textContent, 'ERROR_CLEARED');
    part(root, reopenName).click(); check(!part(root, 'cancel').disabled, 'INSPECTION_PENDING');
    edit(field, '{');
    const cancelled = 'Project text changed. Pending inspection cancelled. Prior result retained.';
    check(status(root) === cancelled && part(root, 'cancel').disabled, 'EDIT_CANCEL');
    await new Promise(resolve => setTimeout(resolve, 250));
    check(status(root) === cancelled && part(root, display).textContent === previous, 'LATE_PUBLICATION');
    await click(root, exportName, exported); check(field.value === original, 'EXPORT_IDENTITY');
    rows.push({ name, association: true, focus: true, clear: true, pendingEdit: true, retainedExport: true });
  }
  check(fetchCount === before, 'UNEXPECTED_FETCH');
  report = { ok: true, rows, noFetch: true };
} catch {
  report = { ok: false, phase };
}
globalThis.fetch = realFetch;
await realFetch('/__def_feedback_result', { method: 'POST',
  headers: { 'content-type': 'application/json', 'x-fixture-nonce': nonce }, body: JSON.stringify(report) });
