import { mountBandSlice } from '/crystal-developer/apps/web/owned-workbench/band-slice-view.mjs';
import { createEnergyOnlyVelocityFixture, createSelectionFixtureReceipt, createSelectionFixtureSlice, fixtureSelection }
  from './selection-qualification-data.mjs';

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
function parseSignedVector(line) {
  const match = /x ([+−])([0-9.eE+-]+), y ([+−])([0-9.eE+-]+), z ([+−])([0-9.eE+-]+)/.exec(line);
  check(match, 'SIGNED_VELOCITY_SHAPE');
  return [[match[1],match[2]],[match[3],match[4]],[match[5],match[6]]]
    .map(([sign,value])=>Number((sign==='−' ? '-' : '') + value));
}
async function reviewEnergyOnlyVelocity(ui) {
  const fixture = await createEnergyOnlyVelocityFixture(sha256);
  putFile(ui('slice'), fixture.sourceText, 'energy-only-slice.json');
  putFile(ui('receipt'), JSON.stringify(fixture.receipt), 'energy-only-selection.json');
  ui('load').click();
  await waitFor(() => !ui('result').hidden && !ui('save').hidden, 'ENERGY_ONLY_INSPECTION');
  const trace = JSON.parse(ui('trace').textContent);
  check(ui('point').value === '0' && ui('projection').textContent.includes('energy only'), 'ENERGY_ONLY_CONTROLS');
  const claim = { ...fixture.claim, binding:{exportSHA256:fixture.receipt.expected.exportSHA256,
    inspectionSHA256:trace.inspectionSHA256,selection:trace.selection} };
  const claimText = JSON.stringify(claim);
  const panel=ui('velocityresult').closest('details'),summary=panel?.querySelector('summary');
  const visible=node=>!!node&&node.getClientRects().length>0&&(!node.checkVisibility||node.checkVisibility());
  check(panel&&!panel.open&&visible(summary), 'VELOCITY_PANEL_CLOSED_AND_VISIBLE');
  check(!visible(ui('velocityfile'))&&!visible(ui('velocitycheck'))&&ui('velocityresult').hidden,
    'VELOCITY_CLOSED_ANCESTOR_WITHHOLDS_CONTROLS');
  summary.click();
  check(panel.open&&visible(ui('velocityfile'))&&visible(ui('velocitycheck')), 'VELOCITY_PANEL_OPEN');
  putFile(ui('velocityfile'), claimText, 'energy-only-velocity-claim.json');
  ui('velocitycheck').click();
  await waitFor(() => !ui('velocityresult').hidden || ui('velocitystatus').textContent.includes('withheld'), 'VELOCITY_REVIEW');
  const resultText = ui('velocityresult').textContent;
  check(!ui('velocityresult').hidden&&visible(ui('velocityresult'))&&resultText.includes('consistent-unverified'), 'VELOCITY_ARITHMETIC');
  check(resultText.includes('0.378 eV relative to fixture-zero'), 'VELOCITY_ENERGY_ZERO');
  check(resultText.includes('Geometry binding: lattice-only-no-ordered-structure-authentication; structure authentication is not established.'),
    'VELOCITY_LATTICE_ONLY_IDENTITY_LIMIT');
  check(resultText.includes('Uncertainty: none supplied') && resultText.includes('reuse rights are unverified') &&
    resultText.includes('No physical or scientific qualification, model admission or solver execution.'), 'VELOCITY_LIMITS');
  const declared = parseSignedVector(resultText.split('\n').find(line=>line.startsWith('Declared signed velocity:')));
  const derived = parseSignedVector(resultText.split('\n').find(line=>line.startsWith('Velocity from the supplied derivative:')));
  const expected = [121541.3958396902,-45578.02343988382,30385.34895992255];
  check(declared.every((value,index)=>Math.abs(value-expected[index])<=1e-6) &&
    derived.every((value,index)=>Math.abs(value-expected[index])<=1e-6) &&
    declared[0]>0 && declared[1]<0 && declared[2]>0, 'VELOCITY_FIXTURE_NUMERIC');

  ui('point').value = '19';
  ui('point').dispatchEvent(new Event('change', { bubbles:true }));
  await waitFor(() => ui('result').hidden && ui('status').textContent.includes('selection conflicts'), 'STALE_OCCURRENCE');
  check(ui('velocityresult').hidden&&!visible(ui('velocityresult')), 'STALE_RESULT_CLEARED');
  putFile(ui('slice'), fixture.sourceText, 'energy-only-slice.json');
  putFile(ui('receipt'), JSON.stringify(fixture.repeatedReceipt), 'energy-only-repeated-selection.json');
  ui('load').click();
  await waitFor(() => !ui('result').hidden && !ui('save').hidden, 'REPEATED_OCCURRENCE_INSPECTION');
  check(ui('point').value === '19', 'REPEATED_OCCURRENCE_CONTROL');
  putFile(ui('velocityfile'), claimText, 'stale-energy-only-velocity-claim.json');
  check(panel.open&&visible(ui('velocityfile'))&&visible(ui('velocitycheck')), 'REOPENED_VELOCITY_CONTROLS_VISIBLE');
  ui('velocitycheck').click();
  await waitFor(() => ui('velocitystatus').textContent.includes('withheld'), 'STALE_CLAIM_WITHHELD');
  check(ui('velocityresult').hidden, 'STALE_CLAIM_RESULT_HIDDEN');
  ui('clear').click();
  return { panelOpened:true,hiddenAncestorWithheld:true,visibleControlsPassed:true,bindingPassed:true,arithmeticPassed:true,signedComponentsPassed:true,energyZeroVisible:true,
    uncertaintyAndScientificLimitsVisible:true, structureAuthenticationWithheld:true,
    staleRepeatedOccurrenceWithheld:true, recordPayloadOmitted:true };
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

  const ui = name => document.querySelector('[data-band="' + name + '"]');
  const energyOnlyReview = await reviewEnergyOnlyVelocity(ui);

  const slice = createSelectionFixtureSlice();
  const sourceText = JSON.stringify(slice);
  const selection = fixtureSelection;
  const receipt = createSelectionFixtureReceipt(slice, await sha256(sourceText));
  const receiptText = new URL(location.href).searchParams.get('reopen') === '1'
    ? await fetch('/selection-qualification/saved-selection.json').then(async response => {
        check(response.ok, 'SAVED_RECEIPT'); return response.text();
      })
    : JSON.stringify(receipt);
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
    finish({ ok: true, phase: 'fresh-inert-reopen', exactSelection:trace.selection,energyEV:trace.energyEV,
      rawValue:trace.projection.rawValue,sourcePosition:trace.sourcePosition,controls,
      visibleReadouts:{energyText,projectionText,rightsText},savedSelectionMatches:true,
      changedSelectionWithheld:true,projectedSelectionPassed:true,energyOnlyReview });
  } else {
    check(ui('save').href.startsWith('blob:'), 'SAVED_BLOB');
    ui('save').click();
    finish({ ok: true, phase: 'saved-selection', exactSelection:trace.selection,energyEV:trace.energyEV,
      rawValue:trace.projection.rawValue,sourcePosition:trace.sourcePosition,controls,
      visibleReadouts:{energyText,projectionText,rightsText},projectedSelectionPassed:true,
      downloadRequested:true,energyOnlyReview });
  }
} catch (error) {
  finish({ ok: false, code: error?.message || 'UNCLASSIFIED' });
}
