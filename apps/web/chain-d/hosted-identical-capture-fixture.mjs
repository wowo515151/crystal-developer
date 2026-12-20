// Authored PubChem responses only. The standalone entry and workbench-style mounts use real services.
const check = (value, code) => { if (!value) throw Error(code); };
const wait = async predicate => {
  const deadline = performance.now() + 15000;
  while (!predicate()) { check(performance.now() < deadline, 'DOM_TIMEOUT'); await new Promise(r => setTimeout(r, 25)); }
};
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
  b => b.toString(16).padStart(2, '0')).join('');
const nativeFetch = fetch.bind(globalThis), calls = [];
globalThis.fetch = async (url, init) => {
  const parsed = new URL(typeof url === 'string' ? url : url.url, location.href);
  if (parsed.origin === 'https://pubchem.ncbi.nlm.nih.gov') {
    const match = /^\/rest\/pug\/compound\/cid\/(11|12|13|14|15)\/SDF$/.exec(parsed.pathname);
    check(match, 'PROVIDER_PATH');
    const cid = match[1], dimension = parsed.searchParams.get('record_type'); calls.push(cid + ':' + dimension);
    // Deliberately settle after cancellation to exercise publication ownership.
    if (cid === '15') await new Promise(r => setTimeout(r, 500));
    if (cid === '13' || (cid === '12' && dimension === '3d')) return new Response('', { status: 404 });
    const atoms = [0,1,2].map(x => [x,0,0].map(v => v.toFixed(4).padStart(10)).join('') + ' C');
    const sdf = [cid, 'Authored line ' + (dimension === '2d' ? '2D' : '3D'), '',
      '  3  0  0  0  0  0            999 V2000', ...atoms, 'M  END',
      '> <PUBCHEM_COMPOUND_CID>', cid === '14' ? '99' : cid, '', '$$$$', ''].join('\n');
    return new Response(sdf, { status: 200 });
  }
  check(parsed.origin === location.origin, 'EXTERNAL'); return nativeFetch(url, init);
};
const part = (root, name) => root.querySelector(`[data-part="${name}"]`);
const status = root => part(root, 'status').textContent;
async function action(root, name, expected) {
  part(root, name).click();
  await wait(() => status(root).startsWith(expected) || status(root).startsWith('Operation rejected:'));
  check(status(root).startsWith(expected), 'ACTION_' + name);
}
async function prepare(root, cid, expected) {
  part(root, 'capture-cid').value = cid; part(root, 'capture-cid').dispatchEvent(new Event('change'));
  part(root, 'prepare-capture').click();
  await wait(() => part(root, 'capture-status').textContent.startsWith(expected));
}
const metrics = (row, prefix) => row.metrics?.filter(m => m.label.startsWith(prefix)).map(m => m.value);
const near = (a,b) => Array.isArray(a) && a.length === b.length && a.every((v,i) => Math.abs(v-b[i]) <= 1e-10);
function parameters(root, cutoff, modes) {
  part(root, 'sites').value = 'C3,C2,C1'; part(root, 'cutoff').value = String(cutoff); part(root, 'modes').value = String(modes);
}
async function exportText(root) {
  await action(root, 'export', 'Project JSON ready to copy.'); return part(root, 'project').value;
}
let report;
try {
  const { chainDSource } = await import('/apps/web/chain-d/entry.mjs');
  const source = document.getElementById('chain-d-capture'), standalone = document.getElementById('chain-d-root');
  const sourcePart = name => source.querySelector(`[data-source-part="${name}"]`);
  async function acquire(ids, expected) {
    sourcePart('cids').value = ids; sourcePart('cids').dispatchEvent(new Event('input')); sourcePart('acquire').click();
    await wait(() => sourcePart('status').textContent.startsWith(expected));
  }
  await acquire('11,12,13,14', 'Retained 4');
  const snapshot = chainDSource.snapshot(), snapshotText = JSON.stringify(snapshot);
  check(snapshot.records[0].dimension === 3 && snapshot.records[1].dimension === 2 &&
    'unavailable' in snapshot.records[2] && 'unavailable' in snapshot.records[3], 'DENOMINATOR');
  await acquire('13', 'No eligible 3D capture returned.');
  const latest = JSON.parse(sourcePart('outcomes').textContent);
  check(JSON.stringify(chainDSource.snapshot()) === snapshotText && latest.length === 1 && latest[0].cid === '13' &&
    sourcePart('retained').textContent.includes(snapshot.records[0].retrievedAt) &&
    !sourcePart('retained').textContent.includes('CID 13'), 'UNAVAILABLE_PRESERVATION');
  sourcePart('cids').value = '15,11'; sourcePart('cids').dispatchEvent(new Event('input')); sourcePart('acquire').click();
  await wait(() => calls.includes('15:3d')); sourcePart('cancel').click();
  await wait(() => sourcePart('status').textContent.startsWith('Acquisition cancelled.'));
  const cancelled = JSON.parse(sourcePart('outcomes').textContent);
  check(cancelled.length === 2 && cancelled[0].cid === '15' && cancelled[1].cid === '11' &&
    cancelled[1].outcome === 'CANCELLED' && JSON.stringify(chainDSource.snapshot()) === snapshotText, 'LATE_ACQUISITION');
  for (const cid of ['12','13','14']) {
    await prepare(standalone, cid, 'Preparation rejected:'); check(part(standalone, 'run-capture').disabled, 'NEGATIVE_PREPARE');
  }
  // Mirror the workbench's shared A-retained-source -> D view wiring using the exact same snapshot.
  const { mountChainA } = await import('/apps/web/chain-a/view.mjs');
  const { mountChainD } = await import('/apps/web/chain-d/view.mjs');
  const aRoot = document.createElement('div'), wb = document.createElement('div'); document.body.append(aRoot, wb);
  let wbView;
  const aView = mountChainA(aRoot, { prefix: 'fixture-a-', onCaptureChange: ids => wbView?.setCaptureOptions(ids) });
  wbView = mountChainD(wb, { prefix: 'fixture-d-', getCapture: cid => aView.retainedCapture(cid) });
  aView.setCapture(snapshot);
  check(JSON.stringify(aView.retainedCapture('11')) === JSON.stringify(chainDSource.getCapture('11')), 'EXACT_CAPTURE');
  await prepare(standalone, '11', 'Prepared CID 11'); await prepare(wb, '11', 'Prepared CID 11');
  check(status(standalone) === 'Ready.' && status(wb) === 'Ready.', 'EXPLICIT_RUN');
  const rows = [], projects = []; let browserResult;
  for (const root of [standalone, wb]) {
    parameters(root, 2, 2); await action(root, 'run-capture', 'Result retained.');
    if (root === standalone) {
      const project = JSON.parse(await exportText(root));
      browserResult = project.revisions.at(-1).document.authoredRecords[0].result;
    }
    parameters(root, 2.01, 2); await action(root, 'compare', 'Comparison completed.');
    const pair = JSON.parse(part(root, 'comparison').textContent);
    check(pair.length === 2 && pair.every(row => row.status === 'succeeded'), 'MODEL_STATUS');
    const [path, complete] = pair;
    check(JSON.stringify(path.mapping.map(m => [m.sourceId,m.sourceIndex,m.modelIndex])) ===
      '[["C3",2,0],["C2",1,1],["C1",0,2]]' && JSON.stringify(path.edges) === '[[0,1],[1,2]]' &&
      JSON.stringify(complete.edges) === '[[0,1],[0,2],[1,2]]', 'MAPPING');
    check(near(metrics(path, 'GNM positive eigenvalue'), [1,3]) && near(metrics(complete, 'GNM positive eigenvalue'), [3,3]) &&
      near(metrics(path, 'GNM relative fluctuation site'), [5/9,2/9,5/9]) &&
      near(metrics(complete, 'GNM relative fluctuation site'), [2/9,2/9,2/9]), 'REFERENCE');
    const text = await exportText(root), result = JSON.parse(text).revisions.at(-1).document.authoredRecords[0].result;
    check(result.inputs.record.capture.sdf === snapshot.records[0].sdf &&
      result.inputs.record.capture.retrievedAt === snapshot.records[0].retrievedAt &&
      result.inputs.record.capture.sha256 === await digest(snapshot.records[0].sdf) &&
      result.results[1].artifact.sha256 === complete.artifactSHA256, 'EXPORT_BINDING');
    rows.push(pair); projects.push(text);
  }
  check(JSON.stringify(rows[0]) === JSON.stringify(rows[1]), 'SHARED_PARITY');
  // Clearing during real asynchronous preparation must not publish a new prepared handle or erase results.
  part(standalone, 'prepare-capture').click(); sourcePart('clear').click(); await new Promise(r => setTimeout(r, 250));
  check(part(standalone, 'run-capture').disabled && !chainDSource.snapshot() &&
    JSON.stringify(JSON.parse(part(standalone, 'comparison').textContent)) === JSON.stringify(rows[0]), 'CLEAR_PRESERVATION');
  part(standalone, 'project').value = projects[0]; await action(standalone, 'reopen', 'Imported evidence inspected.');
  check(part(standalone, 'compare').disabled && part(standalone, 'run-capture').disabled &&
    status(standalone).startsWith('Imported evidence'), 'INERT');
  check(await digest(await exportText(standalone)) === await digest(projects[0]), 'REEXPORT');
  wbView.dispose(); aView.dispose(); aRoot.remove(); wb.remove();
  report = { capture: snapshot.records[0], browserResult, ok: true, authored: true, sameSnapshot: true, parity: true, clearPreserved: true, lateSuppressed: true,
    unavailablePreserved: true, inert: true, source: rows[0][0].source.sha256, captureTextSHA256: snapshot.records[0].sha256,
    geometrySHA256: JSON.parse(projects[0]).revisions.at(-1).document.authoredRecords[0].result.inputs.record.geometry.source.sha256,
    definitions: rows[0].map(r => r.definitionSHA256), artifacts: rows[0].map(r => r.artifactSHA256),
    eigen: rows[0].map(r => metrics(r, 'GNM positive eigenvalue')),
    fluctuations: rows[0].map(r => metrics(r, 'GNM relative fluctuation site')), calls, tolerance: 1e-10 };
} catch (error) { report = { ok: false, code: String(error.message).slice(0, 64) }; }
await nativeFetch('/__identical_d_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify(report) });
