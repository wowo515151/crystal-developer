import { canonical } from '/packages/imports/src/json.js';
import { sha256Text } from '/packages/chains/src/sha256.js';
const check = (v, code) => { if (!v) throw Error(code); };
const wait = async (test, ms) => {
  const until = performance.now() + ms;
  while (!test()) { check(performance.now() < until, 'TIMEOUT'); await new Promise(r => setTimeout(r, 25)); }
};
const el = id => document.getElementById(id);
const part = name => el('chain-a-panel').querySelector('[data-part="' + name + '"]');
let phase = 'IMPORT', report;
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  phase = 'ACQUIRE';
  el('chain-a-cids').value = '962,241';
  el('chain-a-acquire').click();
  await wait(() => el('chain-a-acquire-status').textContent.startsWith('Retained ') ||
    el('chain-a-acquire-status').textContent.startsWith('Acquisition rejected:'), 60000);
  check(el('chain-a-acquire-status').textContent.startsWith('Retained 2'), 'ACQUISITION_REJECTED');
  phase = 'RUN'; check(!part('run').disabled, 'HANDOFF'); part('run').click();
  await wait(() => part('status').textContent.startsWith('Completed '), 15000);
  check(part('status').textContent.includes('2 of 2'), 'SOURCE_UNAVAILABLE');
  phase = 'SELECT'; part('selection').value = '241'; part('selection').dispatchEvent(new Event('change'));
  part('export').click(); await wait(() => part('package').value.length > 0, 15000);
  const text = part('package').value;
  const pkg = JSON.parse(text), project = JSON.parse(pkg.entries.find(e => e.id === 'project').data);
  const study = project.revisions.at(-1).document.authoredRecords[0].study;
  check(study.capture.schemaVersion === 2 && study.capture.cids.join() === '962,241' &&
    study.selection.cid === '241' && study.selection.artifactSHA256 === study.rows[1].result.outputs[0].artifact.sha256 &&
    study.counts.completed === 2 && study.counts.scientificallyQualified === 0, 'BINDING');
  check(await sha256Text(canonical(study.capture)) === study.captureSHA256, 'CAPTURE_HASH');
  const records = [];
  for (const [index, record] of study.capture.records.entries()) {
    const row = study.rows[index];
    check(record.cid === row.cid && record.dimension === 3 &&
      record.sourceUrl === 'https://pubchem.ncbi.nlm.nih.gov/compound/' + record.cid &&
      record.retrievalUrl === 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/' + record.cid + '/SDF?record_type=3d' &&
      await sha256Text(record.sdf) === record.sha256 && row.status === 'succeeded', 'SOURCE_BINDING');
    records.push({cid:record.cid, dimension:record.dimension, sourceSHA256:record.sha256,
      outputSHA256:row.result.outputs[0].artifact.sha256});
  }
  phase = 'REOPEN'; part('reopen').click();
  await wait(() => part('status').textContent.startsWith('Package integrity checked.') ||
    part('status').textContent.startsWith('Package rejected:'), 15000);
  check(part('status').textContent.startsWith('Package integrity checked.') &&
    part('identity').textContent.includes('Imported result') && part('save-evidence').disabled, 'IMPORTED');
  report = {ok:true, requested:2, completed:2, selected:'241', scientificallyQualified:0, importedSaveDisabled:true,
    records, captureSHA256:study.captureSHA256, packageSHA256:await sha256Text(text)};
} catch (error) { report = {ok:false, phase, code:String(error.message).slice(0, 48)}; }
await fetch('/__chain_a_browser_binding_result', {method:'POST', headers:{'Content-Type':'application/json',
  'X-Fixture-Nonce':new URL(location.href).searchParams.get('nonce')}, body:JSON.stringify(report)});
