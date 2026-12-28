import { mountBandSlice } from '/crystal-developer/apps/web/owned-workbench/band-slice-view.mjs';
import { createSelectionFixtureReceipt, createSelectionFixtureSlice, fixtureSelection } from './selection-qualification-data.mjs';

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

  const slice = createSelectionFixtureSlice();
  const sourceText = JSON.stringify(slice);
  const selection = fixtureSelection;
  const receipt = createSelectionFixtureReceipt(slice, await sha256(sourceText));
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
  check(trace.energyEV === 9 && trace.projection.rawValue === 0.45 && trace.sourcePosition.spin === 'down' &&
    trace.sourcePosition.bandIndex === 21 && trace.sourcePosition.kIndex === 95 && trace.sourcePosition.siteIndex === 7 &&
    trace.sourcePosition.orbitalIndex === 3, 'RAW_VALUE_AND_OCCURRENCE');
  check(ui('spin').value === 'down' && ui('band').value === '1' && ui('point').value === '2' &&
    ui('site').value === 'second' && ui('orbital').value === 'px', 'VISIBLE_SELECTION_CONTROLS');
  const controls = { spin: ui('spin').value, band: ui('band').value, point: ui('point').value,
    site: ui('site').value, orbital: ui('orbital').value };
  const energyText = ui('energy').textContent, projectionText = ui('projection').textContent,
    rightsText = ui('comparison').textContent;
  check(energyText.includes('9 eV relative to fixture-zero'), 'VISIBLE_ENERGY_REFERENCE');
  check(projectionText.includes('second · px · raw projection 0.45') &&
    projectionText.includes('Projector definition unavailable.'), 'VISIBLE_RAW_PROJECTION_AND_PROJECTOR_LIMIT');
  check(rightsText.includes('Source authenticity and reuse rights are unverified.'), 'VISIBLE_RIGHTS_LIMIT');
  if (new URL(location.href).searchParams.get('reopen') === '1') {
    check(ui('status').textContent.includes('Saved selection matches.'), 'FRESH_REOPEN');
    check(ui('point').value === '2' && ui('point').options[0].text.includes('source 70') &&
      ui('point').options[2].text.includes('source 95'), 'REPEATED_OCCURRENCE_LABELS');
    ui('point').value = '0';
    ui('point').dispatchEvent(new Event('change', { bubbles: true }));
    check(ui('result').hidden && ui('save').hidden && ui('trace').textContent === '', 'STALE_WITHHOLD');
    finish({ ok: true, phase: 'fresh-inert-reopen', exactSelection: trace.selection, energyEV: trace.energyEV,
      rawValue: trace.projection.rawValue, sourcePosition: trace.sourcePosition,
      controls, visibleReadouts: { energyText, projectionText, rightsText },
      savedSelectionMatches: true,
      changedSelectionWithheld: true });
  } else {
    check(ui('save').href.startsWith('blob:'), 'SAVED_BLOB');
    ui('save').click();
    finish({ ok: true, phase: 'saved-selection', exactSelection: trace.selection, energyEV: trace.energyEV,
      rawValue: trace.projection.rawValue, sourcePosition: trace.sourcePosition,
      controls, visibleReadouts: { energyText, projectionText, rightsText },
      downloadRequested: true });
  }
} catch (error) {
  finish({ ok: false, code: error?.message || 'UNCLASSIFIED' });
}
