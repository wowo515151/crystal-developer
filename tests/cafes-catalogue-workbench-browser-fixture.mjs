import { inspectBrowserCafesField, listBrowserCafesOrbitalLevels } from '../packages/data/src/cafes-browser-catalogue.mjs';
const root = document.getElementById('cafes-workbench-panel');
const el = name => root.querySelector('[data-part="' + name + '"]');
const wait = async predicate => {
  const deadline = Date.now() + 45000;
  while (!predicate()) { if (Date.now() > deadline) throw Error('TIMEOUT'); await new Promise(r => setTimeout(r, 20)); }
};
let phase = 'load';
try {
  await wait(() => !root.hidden && root.querySelector('[data-part="load"]'));
  el('load').click(); await wait(() => el('sample').options.length === 100);
  phase = 'discovery';
  const edit = (name, value) => {
    el(name).value = value;
    el(name).dispatchEvent(new Event('input'));
  };
  const count = () => el('sample').options.length;
  const verify = ok => { if (!ok) throw Error('DISCOVERY'); };
  const coordinates = [];
  const levelTables = [];
  const frontierSelections = [];
  async function chooseLastLevel(size) {
    phase = 'orbital-levels';
    verify(!el('levels').disabled && el('level-panel').hidden);
    el('levels').click();
    await wait(() => !el('level-panel').hidden || el('cancel').disabled);
    const choices = el('level-options');
    verify(!el('level-panel').hidden && choices.options.length === size &&
      el('level-caption').textContent.includes(el('sample').value) && el('save').disabled);
    const table = await listBrowserCafesOrbitalLevels(el('sample').value);
    verify(table.frontierGroups.status === 'available' && table.frontierGroups.occupied.indices.length && table.frontierGroups.empty.indices.length);
    const groups = el('frontier-group');
    verify([...groups.options].some(o => o.value === 'occupied') && [...groups.options].some(o => o.value === 'empty'));
    groups.value = 'occupied'; groups.dispatchEvent(new Event('change'));
    verify(choices.options.length === table.frontierGroups.occupied.indices.length &&
      [...choices.options].every(o => table.frontierGroups.occupied.indices.includes(Number(o.value))));
    groups.value = 'empty'; groups.dispatchEvent(new Event('change'));
    verify(choices.options.length === table.frontierGroups.empty.indices.length &&
      [...choices.options].every(o => table.frontierGroups.empty.indices.includes(Number(o.value))));
    frontierSelections.push({sampleId:el('sample').value,occupied:table.frontierGroups.occupied.indices,empty:table.frontierGroups.empty.indices});
    groups.value = 'all'; groups.dispatchEvent(new Event('change'));
    verify(choices.options.length === size);
    const bytes = new TextEncoder().encode(JSON.stringify([...choices.options].map(o=>o.textContent)));
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    levelTables.push({sampleId:el('sample').value,rowsSHA256:Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('')});
    choices.value = String(size);
    el('choose-level').click();
    verify(el('mo').valueAsNumber === size && el('level-panel').hidden &&
      !choices.options.length && !el('result').textContent && !el('inspect').disabled);
    phase = 'discovery';
  }
  function recordGrid(observation) {
    const rows = [...el('values').rows].map(row => [...row.cells].slice(2).map(cell => cell.textContent));
    verify(rows.length === 4 && rows.every(row => row.length === 2) && observation.coordinateUnits === 'angstrom');
    coordinates.push(rows);
  }
  edit('filter', ' H2O ');
  verify(count() === 1 && el('sample').value === 'qm9_000003:frame-000322' && el('mo').max === '24');
  await chooseLastLevel(24);
  edit('mo', '25');
  verify(el('inspect').disabled && el('coverage').textContent.includes('0 of 1 matches'));
  el('compatible').click();
  verify(!count() && el('inspect').disabled);
  edit('field', 'ccsd-density');
  verify(count() === 1 && !el('inspect').disabled && el('mo').disabled && el('levels').disabled);
  edit('field', 'rhf-mo'); edit('filter', '');
  const compatible = count();
  verify(compatible > 0 && compatible < 100);
  edit('mo', '145'); verify(count() === 0);
  edit('mo', '144');
  verify(count() === 1 && el('sample').value === 'qm9_000230:frame-000209');
  await chooseLastLevel(144);
  edit('field', 'ccsd-density'); verify(count() === 100);
  edit('filter', 'C2H2N2O'); verify(count() === 4);
  edit('filter', ''); edit('field', 'rhf-mo');
  edit('mo', '24'); verify(count() === 100);
  edit('filter', 'frame-000322'); verify(count() === 1);
  phase = 'grid-boundary';
  edit('indices', '35000'); el('inspect').click();
  verify(el('status').textContent.includes('distinct grid indices') && !el('result').textContent && el('observation').hidden);
  edit('indices', '0,1,36,1296');
  el('inspect').click(); await wait(() => el('result').textContent.length > 0);
  const boundary = JSON.parse(el('result').textContent);
  recordGrid(boundary);
  edit('filter', 'no-such-sample');
  verify(!count() && el('inspect').disabled && !el('result').textContent && el('save').disabled);
  edit('filter', ''); el('compatible').click();
  const results = [];
  for (const [sampleId, field, index] of [
    ['qm9_000003:frame-000322', 'rhf-mo', 1],
    ['qm9_000004:frame-000234', 'ccsd-density', null],
    ['qm9_000184:frame-000226', 'rhf-mo', 70],
    ['qm9_000230:frame-000209', 'rhf-mo', 144],
    ['qm9_000171:frame-000225', 'ccsd-density', null],
    ['qm9_000172:frame-000248', 'ccsd-density', null]
  ]) {
    phase = field;
    edit('field', field); edit('mo', String(index ?? 1)); edit('sample', sampleId);
    verify(!el('inspect').disabled && !el('result').textContent && el('observation').hidden);
    el('inspect').click(); await wait(() => el('result').textContent.length > 0);
    const observed = JSON.parse(el('result').textContent);
    verify(!el('observation').hidden && el('identity').textContent.includes(sampleId) &&
      el('quantity').textContent.includes(field === 'rhf-mo' ? 'Orbital amplitude' : 'Electron density') &&
      el('quantity').textContent.includes(observed.units) && el('values').rows.length === observed.samples.length &&
      observed.samples.every((row,i) => el('values').rows[i].cells[1].textContent === String(row.value)));
    recordGrid(observed);
    results.push(observed);
  }
  results.push(boundary);
  coordinates.push(coordinates.shift());
  verify(new Set(results.map(item => item.sampleId)).size === 6 &&
    results[4].source.geometryFrameSHA256 !== results[5].source.geometryFrameSHA256 &&
    results[4].derivedCubeSHA256 !== results[5].derivedCubeSHA256);
  phase = 'cancel';
  el('sample').value = 'qm9_000003:frame-000322'; el('field').value = 'rhf-mo';
  el('sample').dispatchEvent(new Event('change')); el('inspect').click(); el('cancel').click();
  await new Promise(r => setTimeout(r, 250));
  const cancelled = el('status').textContent === 'Inspection cancelled.' && !el('result').textContent;
  phase = 'payload-diagnostics';
  const failures = [];
  for (const [id, code, expected] of [
    ['qm9_000005:frame-000347',403,'Access denied for the selected field. Check host permissions.'],
    ['qm9_000006:frame-000243',503,'Host error while retrieving the selected field.'],
    ['qm9_000007:frame-000271','digest','Integrity check failed for the selected field.']
  ]) {
    edit('sample', id);
    el('inspect').click();
    await wait(() => el('status').textContent === expected || !!el('result').textContent);
    verify(!el('result').textContent && el('observation').hidden && el('save').disabled);
    failures.push(code);
  }
  phase = 'missing-fixture';
  el('sample').value = 'qm9_000251:frame-000233'; el('sample').dispatchEvent(new Event('change')); el('inspect').click();
  await wait(() => el('status').textContent === 'Selected field assets unavailable.');
  failures.push(404);
  phase = 'index-reload';
  el('load').click();
  await wait(() => el('status').textContent === 'Host error while retrieving the retained catalogue.');
  const staleIndexCleared = !count() && !el('coverage').textContent && el('filter').disabled &&
    el('inspect').disabled && el('save').disabled && !el('result').textContent && el('observation').hidden;
  phase = 'failed-index';
  let rejectedStale = false;
  try {
    await inspectBrowserCafesField({ sampleId: 'qm9_000003:frame-000322', field: 'rhf-mo', index: 1, indices: [0,1] });
  } catch (error) { rejectedStale = error?.reason === 'SERVICE'; }
  verify(rejectedStale);
  await fetch('/__cafes-result', { method: 'POST', headers: { 'content-type': 'application/json',
    'x-fixture-nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify({ ok: true, results,
      cancelled, unavailable: true, compatible, failures, staleIndexCleared, coordinates, levelTables, frontierSelections }) });
} catch {
  await fetch('/__cafes-result', { method: 'POST', headers: { 'content-type': 'application/json',
    'x-fixture-nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify({ ok: false, phase }) });
}
