// Authored finite-point capture; no provider requests or substituted operators.
const check = (condition, code) => { if (!condition) throw Error(code); };
const part = (root, name) => root.querySelector(`[data-part="${name}"]`);
const status = root => part(root, 'status').textContent;
const wait = async predicate => {
  const end = performance.now() + 15000;
  while (!predicate()) { check(performance.now() < end, 'DOM_TIMEOUT'); await new Promise(r => setTimeout(r, 25)); }
};
const change = (root, name, value) => {
  const select = part(root, name); select.value = value; select.dispatchEvent(new Event('change'));
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
  byte => byte.toString(16).padStart(2, '0')).join('');
const realFetch = fetch.bind(globalThis);
globalThis.fetch = (url, init) => {
  const address = new URL(typeof url === 'string' ? url : url.url, location.href);
  check(address.origin === location.origin, 'EXTERNAL_REQUEST'); return realFetch(url, init);
};
async function exported(root) {
  part(root, 'package').value = ''; part(root, 'export').click();
  await wait(() => status(root) === 'Portable JSON ready in the text field.' || status(root).startsWith('Export rejected:'));
  check(status(root) === 'Portable JSON ready in the text field.', 'EXPORT');
  return part(root, 'package').value;
}
async function exercise(root, textExport) {
  await wait(() => !part(root, 'run').disabled); part(root, 'run').click();
  await wait(() => status(root).startsWith('Completed '));
  check(status(root) === 'Completed 2 of 4 requested records. Scientific qualification: 0.', 'DENOMINATOR');
  change(root, 'compare-left', '11'); change(root, 'compare-right', '12');
  let detail = JSON.parse(part(root, 'compare-detail').textContent);
  const [a,b] = detail.rows;
  const expected = [[0,0,0,1,2,3,0,0,0,0,0,0],[0,0,1,1,0,1,0,0,0,0,0,0]];
  check(detail.compatibleBins, 'COMPARE_COMPATIBILITY');
  check(a.pointCount === 4 && a.pairCount === 6 && b.pointCount === 3 && b.pairCount === 3, 'POINT_PAIR_COUNTS');
  check(same(a.binCounts, expected[0]) && same(b.binCounts, expected[1]), 'HAND_BINS');
  check(a.distanceUnits === 'Å' && b.distanceUnits === 'Å', 'DISTANCE_UNITS');
  check([a,b].every(row => [row.source.sha256,row.geometrySHA256,row.definitionSHA256,row.inputsSHA256,
    row.projectionSHA256,row.artifactSHA256].every(h => /^[0-9a-f]{64}$/.test(h))), 'IDENTITY_HASHES');
  check(part(root, 'compare-bins').children.length === 12, 'BIN_ROWS');
  const identities = detail.rows.map(row => [row.cid,row.source.sha256,row.artifactSHA256]);
  change(root, 'selection', '12'); change(root, 'compare-right', '13');
  detail = JSON.parse(part(root, 'compare-detail').textContent);
  check(detail.selectedExport.cid === '12' && detail.selectedExport.artifactSHA256 === b.artifactSHA256 &&
    detail.rows[1].status === 'rejected' && detail.rows[1].pointCount === null && detail.rows[1].binCounts === null &&
    !detail.compatibleBins, 'REJECTED');
  change(root, 'compare-right', '14'); detail = JSON.parse(part(root, 'compare-detail').textContent);
  check(detail.rows[1].status === 'unavailable' && detail.rows[1].source === null && detail.rows[1].pairCount === null &&
    detail.selectedExport.cid === '12' && !detail.compatibleBins, 'UNAVAILABLE');
  change(root, 'compare-right', '11');
  check(part(root, 'compare-detail').textContent.includes('distinct'), 'DUPLICATE');
  change(root, 'compare-right', '12');
  let exportSHA256 = null;
  if (textExport) {
    const text = await exported(root), entries = JSON.parse(text).entries;
    const document = JSON.parse(entries.find(e => e.id === 'project').data).revisions.at(-1).document;
    const study = document.authoredRecords[0].study;
    check(study.selection.cid === '12' && study.selection.artifactSHA256 === b.artifactSHA256 &&
      document.input.inputs.selection.cid === '12' && study.rows[0].result.outputs[0].artifact.sha256 === a.artifactSHA256 &&
      study.rows[1].result.outputs[0].artifact.sha256 === b.artifactSHA256, 'EXPORT_SELECTION');
    exportSHA256 = await digest(text);
    part(root, 'package').value = text; part(root, 'reopen').click();
    await wait(() => status(root).startsWith('Package integrity checked.') || status(root).startsWith('Package rejected:'));
    check(status(root).startsWith('Package integrity checked.') && part(root, 'run').disabled &&
      (!part(root, 'save-evidence') || part(root, 'save-evidence').disabled), 'INERT');
    change(root, 'compare-left', '11'); change(root, 'compare-right', '12');
    check(JSON.parse(part(root, 'compare-detail').textContent).trust === 'imported-unverified', 'IMPORTED_COMPARE');
    const again = await exported(root), againStudy = JSON.parse(JSON.parse(again).entries.find(e => e.id === 'project').data)
      .revisions.at(-1).document.authoredRecords[0].study;
    check(againStudy.selection.cid === '12' && againStudy.selection.artifactSHA256 === b.artifactSHA256 &&
      againStudy.rows[0].result.outputs[0].artifact.sha256 === a.artifactSHA256, 'REEXPORT_BINDING');
  }
  return { identities, bins: expected, points: [a.pointCount,b.pointCount], pairs: [a.pairCount,b.pairCount],
    selected: '12', negativeRows: ['rejected','unavailable'], exportSHA256, importedInert: textExport };
}
const nonce = new URL(location.href).searchParams.get('nonce');
let report;
try {
  if (location.pathname === '/index.html') {
    const { chainAView } = await import('/apps/web/owned-workbench/entry.mjs');
    const capture = await (await realFetch('/retained-cohort.json')).json(); chainAView.setCapture(capture);
    const embedded = await exercise(document.getElementById('chain-a-panel'), true);
    sessionStorage.setItem('chain-a-comparison', JSON.stringify(embedded));
    location.href = '/apps/web/chain-a/index.html?nonce=' + encodeURIComponent(nonce);
  } else {
    const embedded = JSON.parse(sessionStorage.getItem('chain-a-comparison')); sessionStorage.removeItem('chain-a-comparison');
    const standalone = await exercise(document.getElementById('chain-a-root'), false);
    check(same(embedded.identities, standalone.identities) && same(embedded.bins, standalone.bins), 'MOUNT_PARITY');
    report = { ok: true, embedded, standalone, externalRequests: 0 };
  }
} catch (error) { report = { ok: false, code: String(error.message).slice(0, 64) }; }
if (report) await realFetch('/__chain_a_comparison_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
