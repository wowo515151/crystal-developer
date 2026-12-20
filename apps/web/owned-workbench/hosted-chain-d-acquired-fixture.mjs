// Authored PubChem responses only. The maintained client, handoff, contacts and GNM remain active.
const check = (value, code) => { if (!value) throw Error(code); };
const el = id => document.getElementById(id);
const panel = () => el('chain-d-panel');
const part = name => panel().querySelector(`[data-part="${name}"]`);
const status = () => part('status').textContent;
const wait = async predicate => {
  const end = performance.now() + 15000;
  while (!predicate()) { check(performance.now() < end, 'DOM_TIMEOUT'); await new Promise(r => setTimeout(r, 25)); }
};
const nativeFetch = fetch.bind(globalThis), calls = [];
globalThis.fetch = async (url, init) => {
  const u = new URL(typeof url === 'string' ? url : url.url, location.href);
  if (u.origin === 'https://pubchem.ncbi.nlm.nih.gov') {
    const match = /^\/rest\/pug\/compound\/cid\/(11|12|13|14)\/SDF$/.exec(u.pathname);
    check(match, 'PROVIDER_PATH');
    const cid = match[1], dimension = u.searchParams.get('record_type'); calls.push(cid + ':' + dimension);
    if (cid === '13' || (cid === '12' && dimension === '3d')) return new Response('', { status: 404 });
    const atoms = [0,1,2].map(x => [x,0,0].map(v => v.toFixed(4).padStart(10)).join('') + ' C');
    const embedded = cid === '14' ? '99' : cid;
    const sdf = [cid, 'Authored line ' + (dimension === '2d' ? '2D' : '3D'), '',
      '  3  0  0  0  0  0            999 V2000', ...atoms, 'M  END',
      '> <PUBCHEM_COMPOUND_CID>', embedded, '', '$$$$', ''].join('\n');
    return new Response(sdf, { status: 200 });
  }
  check(u.origin === location.origin, 'EXTERNAL'); return nativeFetch(url, init);
};
async function action(name, expected) {
  part(name).click();
  await wait(() => status().startsWith(expected) || status().includes('rejected:'));
  check(status().startsWith(expected), 'ACTION_' + name);
}
function choose(cid) {
  part('capture-cid').value = cid; part('capture-cid').dispatchEvent(new Event('change'));
}
function parameters(cutoff, modes) {
  part('cutoff').value = String(cutoff); part('modes').value = String(modes);
}
async function acquire() {
  el('chain-a-cids').value = '11,12,13,14'; el('chain-a-acquire').click();
  await wait(() => el('chain-a-acquire-status').textContent.startsWith('Retained 4'));
}
async function prepare(cid, expected) {
  choose(cid); part('prepare-capture').click();
  await wait(() => part('capture-status').textContent.startsWith(expected));
}
const close = (a,b) => Math.abs(a-b) <= 1e-10;
const metrics = (row, prefix) => row.metrics?.filter(m => m.label.startsWith(prefix)).map(m => m.value);
const near = (a,b) => Array.isArray(a) && a.length === b.length && a.every((v,i) => close(v,b[i]));
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
  byte => byte.toString(16).padStart(2, '0')).join('');
async function exportText() {
  await action('export', 'Project JSON ready to copy.');
  return part('project').value;
}
let report;
try {
  const { chainAView } = await import('/apps/web/owned-workbench/entry.mjs');
  const { prepareChainDAcquisition, runChainDAcquired } = await import('/packages/chains/src/chain-d-acquired.js');
  const { canonical } = await import('/packages/imports/src/json.js');
  await wait(() => el('chain-f-panel').querySelector('[data-part="status"]').textContent === 'Source studies loaded.');
  el('title').value = 'Authored acquired D'; el('create').click();
  await wait(() => el('project-state').textContent.includes('indexeddb'));
  await acquire();
  // Clear while real WebCrypto-backed preparation is pending.
  choose('11'); part('prepare-capture').click();
  el('molecule-query').dispatchEvent(new Event('input'));
  await new Promise(r => setTimeout(r, 250));
  check(part('run-capture').disabled && part('capture-cid').options.length === 0, 'CLEAR_SUPERSESSION');
  await acquire();
  for (const cid of ['12','13','14']) {
    await prepare(cid, 'Preparation rejected:'); check(part('run-capture').disabled, 'NEGATIVE_PREPARE');
  }
  const capture = chainAView.retainedCapture('11');
  const wrong = { ...capture, cid: '99', sourceUrl: 'https://pubchem.ncbi.nlm.nih.gov/compound/99',
    retrievalUrl: 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/99/SDF?record_type=3d' };
  let rejected = false; try { await prepareChainDAcquisition(wrong); } catch { rejected = true; }
  check(rejected, 'EMBEDDED_CID');
  const handle = await prepareChainDAcquisition(capture);
  rejected = false; try { await runChainDAcquired(structuredClone(handle), ['C1','C2'], 2, 1); } catch { rejected = true; }
  check(rejected, 'FORGED_HANDLE');
  await prepare('11', 'Prepared CID 11');
  check(part('status').textContent === 'Ready.', 'NO_IMPLICIT_RUN');
  part('sites').value = 'C3,C2,C1'; parameters(2,2); await action('run-capture', 'Result retained.');
  const source = JSON.parse(part('source').textContent);
  check(source.capture.cid === '11' && source.capture.sha256 === await digest(source.capture.sdf) &&
    source.geometry.source.sha256 !== source.capture.sha256 && source.source.sha256 !== source.geometry.source.sha256 &&
    source.capture.identityCheck === 'Embedded CID matches the requested CID.', 'SOURCE_BINDING');
  parameters(2.01,2); await action('compare', 'Comparison completed.');
  const rows = JSON.parse(part('comparison').textContent), [path, complete] = rows;
  check(rows.length === 2 && path.source.sha256 === complete.source.sha256 && path.inputsSHA256 === complete.inputsSHA256 &&
    path.definitionSHA256 !== complete.definitionSHA256 && path.status === 'succeeded' && complete.status === 'succeeded', 'LINEAGE');
  check(JSON.stringify(path.mapping.map(m => [m.sourceId,m.sourceIndex,m.modelIndex])) ===
    '[["C3",2,0],["C2",1,1],["C1",0,2]]' && JSON.stringify(path.edges) === '[[0,1],[1,2]]' &&
    JSON.stringify(complete.edges) === '[[0,1],[0,2],[1,2]]', 'MAPPING');
  check(near(metrics(path,'GNM positive eigenvalue'),[1,3]) &&
    near(metrics(path,'GNM relative fluctuation site'),[5/9,2/9,5/9]) &&
    near(metrics(complete,'GNM positive eigenvalue'),[3,3]) &&
    near(metrics(complete,'GNM relative fluctuation site'),[2/9,2/9,2/9]), 'REFERENCE_MODES');
  const portable = await exportText();
  const result = JSON.parse(portable).revisions.at(-1).document.authoredRecords[0].result;
  check(result.inputs.record.capture.sha256 === capture.sha256 && result.definitionSHA256 === complete.definitionSHA256 &&
    result.results[1].artifact.sha256 === complete.artifactSHA256, 'EXPORT_BINDING');
  await action('save-evidence', 'Evidence retained in ');
  // Reseal outer document and evidence around a contradictory derived source.
  const forged = JSON.parse(portable), revision = forged.revisions.at(-1), doc = revision.document;
  const entry = doc.authoredRecords[0], altered = entry.result, record = altered.inputs.record;
  record.sites[0].position[0] = 0.25;
  const { sha256: _sourceHash, ...sourceIdentity } = record.source;
  const { source: _source, ...recordBody } = record;
  record.source.sha256 = await digest(canonical({ ...recordBody, source: sourceIdentity }));
  altered.inputsSHA256 = await digest(canonical(altered.inputs));
  doc.source.source = canonical(record); doc.source.hash = await digest(doc.source.source);
  doc.input.inputs.inputsSHA256 = altered.inputsSHA256; doc.input.hash = await digest(JSON.stringify(doc.input.inputs));
  const { sha256: _evidenceHash, ...evidenceBody } = entry;
  entry.sha256 = await digest(canonical(evidenceBody)); revision.hash = await digest(JSON.stringify(doc));
  part('project').value = JSON.stringify(forged); part('reopen').click();
  await wait(() => status().startsWith('Operation rejected:'));
  check(JSON.stringify(JSON.parse(part('comparison').textContent)) === JSON.stringify(rows), 'FORGED_PRESERVATION');
  parameters(2,1); part('compare').click(); part('cancel').click();
  await new Promise(r => setTimeout(r, 250));
  check(status() === 'Pending operation superseded. Prior result retained.' &&
    JSON.stringify(JSON.parse(part('comparison').textContent)) === JSON.stringify(rows), 'CANCEL_PRESERVATION');
  part('project').value = portable; await action('reopen', 'Imported evidence inspected.');
  check(part('compare').disabled && part('save-evidence').disabled && part('identity').textContent.startsWith('Imported, untrusted'), 'INERT');
  check(await digest(await exportText()) === await digest(portable), 'REEXPORT');
  // Legacy synthetic path remains independently executable and inspectable.
  part('path').click(); await action('run', 'Result retained.');
  const legacy = await exportText();
  check(JSON.parse(legacy).revisions.at(-1).document.authoredRecords[0].kind === 'chain-d-native', 'LEGACY');
  part('project').value = legacy; await action('reopen', 'Imported evidence inspected.');
  check(await digest(await exportText()) === await digest(legacy), 'LEGACY_REOPEN');
  report = { ok: true, authored: true, source: path.source.sha256, captureTextSHA256: capture.sha256,
    geometrySHA256: source.geometry.source.sha256, definitions: [path.definitionSHA256,complete.definitionSHA256],
    artifacts: [path.artifactSHA256,complete.artifactSHA256], mapping: path.mapping, edges: [path.edges,complete.edges],
    eigen: [metrics(path,'GNM positive eigenvalue'),metrics(complete,'GNM positive eigenvalue')],
    fluctuations: [metrics(path,'GNM relative fluctuation site'),metrics(complete,'GNM relative fluctuation site')],
    calls, clearPreserved: true, cancelPreserved: true, inert: true, legacy: true, tolerance: 1e-10 };
} catch (error) { report = { ok: false, code: String(error.message).slice(0, 64) }; }
await nativeFetch('/__chain_d_acquired_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify(report) });
