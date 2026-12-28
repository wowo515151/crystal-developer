import { mountBandSlice } from '/crystal-developer/apps/web/owned-workbench/band-slice-view.mjs';

const output = document.getElementById('qualification-result');
const finish = value => {
  output.dataset.selectionResult = value.ok ? 'passed' : 'failed';
  output.textContent = JSON.stringify(value);
};
const check = (condition, code) => { if (!condition) throw new Error(code); };
const pause = () => new Promise(resolve => setTimeout(resolve, 20));
async function waitFor(predicate, code) {
  const end = performance.now() + 10000;
  while (!predicate()) { check(performance.now() < end, code); await pause(); }
}
async function sha256(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}
function putFile(input, text, name) {
  const transfer = new DataTransfer();
  transfer.items.add(new File([text], name, { type: 'application/json' }));
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
function fixtureSlice() {
  const slice = {
    schema: 'mp-projected-band-slice@1', materialId: 'fixture-material-073', taskId: 'fixture-task-064',
    structureSHA256: '6'.repeat(64), methodSHA256: '7'.repeat(64), sourceSHA256: '8'.repeat(64),
    rightsSHA256: '9'.repeat(64), sampling: 'line', spin: 'collinear', energyUnit: 'eV', energyZero: 'fixture-zero',
    coordinateConvention: 'fractional-reciprocal-includes-2pi', siteIds: ['first', 'second'], orbitals: ['s', 'px'],
    kpoints: [[0, 0, 0], [0.5, 0, 0], [0, 0, 0]],
    bands: { '1': [[1, 2, 1], [4, 5, 4]], '-1': [[6, 7, 6], [9, 10, 9]] },
    sourceIndices: { bands: [20, 21], kpoints: [70, 71, 95], sites: [2, 7], orbitals: [0, 3] },
    projections: {}
  };
  for (const spin of ['1', '-1'])
    slice.projections[spin] = slice.bands[spin].map(row => row.map(energy => [[0.1, 0.2], [0.3, energy / 20]]));
  return slice;
}

try {
  const shellResponse = await fetch('/crystal-developer/');
  check(shellResponse.ok, 'SHELL');
  const shell = new DOMParser().parseFromString(await shellResponse.text(), 'text/html');
  const section = shell.querySelector('#band-slice');
  check(section && section.querySelector('[data-band="slice"]') && section.querySelector('[data-band="receipt"]'), 'CONTROLS');
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = '/crystal-developer/apps/web/owned-workbench/workbench.css';
  document.head.append(stylesheet);
  document.getElementById('fixture').append(document.importNode(section, true));
  mountBandSlice(document.getElementById('fixture'));

  const slice = fixtureSlice();
  const sourceText = JSON.stringify(slice);
  const selection = { spin: 'down', bandIndex: 1, kIndex: 2, siteId: 'second', orbital: 'px' };
  const { materialId, taskId, structureSHA256 } = slice;
  const receipt = { expected: { materialId, taskId, structureSHA256, exportSHA256: await sha256(sourceText) }, selection };
  const receiptText = new URL(location.href).searchParams.get('reopen') === '1'
    ? await fetch('/selection-qualification/saved-selection.json').then(async response => {
        check(response.ok, 'SAVED_RECEIPT'); return response.text();
      })
    : JSON.stringify(receipt);
  const ui = name => document.querySelector('[data-band="' + name + '"]');
  putFile(ui('slice'), sourceText, 'selection-slice.json');
  putFile(ui('receipt'), receiptText, 'band-selection.json');
  ui('load').click();
  await waitFor(() => !ui('result').hidden && !ui('save').hidden, 'INITIAL_INSPECTION');
  const trace = JSON.parse(ui('trace').textContent);
  check(trace.selection.spin === selection.spin && trace.selection.bandIndex === selection.bandIndex &&
    trace.selection.kIndex === selection.kIndex && trace.selection.siteId === selection.siteId &&
    trace.selection.orbital === selection.orbital, 'EXACT_SELECTION');
  check(trace.energyEV === 9 && trace.projection.rawValue === 0.45 &&
    JSON.stringify(trace.sourcePosition) === JSON.stringify({ spin: 'down', bandIndex: 21, kIndex: 95, siteIndex: 7, orbitalIndex: 3 }),
    'RAW_VALUE_AND_OCCURRENCE');
  if (new URL(location.href).searchParams.get('reopen') === '1') {
    check(ui('status').textContent.includes('Saved selection matches.'), 'FRESH_REOPEN');
    ui('point').value = '1';
    ui('point').dispatchEvent(new Event('change', { bubbles: true }));
    check(ui('result').hidden && ui('save').hidden && ui('trace').textContent === '', 'STALE_WITHHOLD');
    finish({ ok: true, phase: 'fresh-inert-reopen', exactSelection: trace.selection, energyEV: trace.energyEV,
      rawValue: trace.projection.rawValue, sourcePosition: trace.sourcePosition, savedSelectionMatches: true,
      changedSelectionWithheld: true });
  } else {
    check(ui('save').href.startsWith('blob:'), 'SAVED_BLOB');
    ui('save').click();
    await new Promise(resolve => setTimeout(resolve, 500));
    finish({ ok: true, phase: 'saved-selection', exactSelection: trace.selection, energyEV: trace.energyEV,
      rawValue: trace.projection.rawValue, sourcePosition: trace.sourcePosition, downloadRequested: true });
  }
} catch (error) {
  finish({ ok: false, code: error?.message || 'UNCLASSIFIED' });
}
