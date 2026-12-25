// Hosted-only observation of the normal emitted workbench. No external requests.
performance.setResourceTimingBufferSize(5000);
const query = new URL(location.href).searchParams;
const pass = query.get('pass'), nonce = query.get('nonce');
const check = (value, code = 'FIXTURE') => { if (!value) throw Error(code); };
const failureCodes = new Set(['FIXTURE','PLANE_SELECTION','PLANE_HEAP','PLANE_IDENTITY','PLANE_ORIGIN',
  'PLANE_RESOURCE_SIZE','PLANE_RECORDS','PLANE_SAVED_SELECTION','PLANE_SAVED_RESULT','PLANE_FIRST_SAVE',
  'PLANE_WARM_PREIMAGE','PLANE_REOPEN_MISMATCH','PLANE_SAVED_BUTTON','PLANE_REPEAT_MISMATCH',
  'PASS_MODE','PROJECT_HEAP','PROJECT_PREIMAGE','PROJECT_STATUS',
  'WAIT_PLANE_LOAD','WAIT_PLANE_APPLICABILITY','WAIT_PLANE_RESULT','WAIT_PROJECT_READY',
  'WAIT_PLANE_SAVE','WAIT_PLANE_READ','WAIT_PLANE_SELECT_SAVED',
  'RESOURCE_COUNT','RESOURCE_ORIGIN','RESOURCE_SIZE','POST']);
const wait = async (predicate, phase) => {
  const deadline = performance.now() + 20000;
  while (!predicate()) {
    check(performance.now() < deadline, 'WAIT_' + phase);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
};
const post = report => fetch('/__workbench_performance_result', { method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
const planeId = 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-116:structure';
const indices = [1, 0, 0];
const planePanel = () => document.getElementById('retained-plane-panel');
const part = name => planePanel().querySelector('[data-part="' + name + '"]');
function planeSelection() {
  check([...part('structure').options].some(option => option.value === planeId), 'PLANE_SELECTION');
  part('structure').value = planeId;
  part('structure').dispatchEvent(new Event('input'));
  ['h','k','l'].forEach((name, index) => {
    part(name).value = String(indices[index]);
    part(name).dispatchEvent(new Event('input'));
  });
}
async function loadPlaneSelection() {
  part('load').click();
  await wait(() => [...part('structure').options].some(option => option.value === planeId), 'PLANE_LOAD');
  planeSelection();
}
async function runPlane() {
  const resourceStart = performance.getEntriesByType('resource').length;
  const heapBefore = performance.memory?.usedJSHeapSize;
  check(Number.isSafeInteger(heapBefore) && heapBefore > 0, 'PLANE_HEAP');
  const started = performance.now();
  part('check').click();
  await wait(() => part('status').textContent === 'Source and method input are eligible. Run explicitly.', 'PLANE_APPLICABILITY');
  part('run').click();
  await wait(() => part('status').textContent.startsWith(planeId + ' · ') && part('result').textContent.length > 0, 'PLANE_RESULT');
  const elapsedMs = Math.round(performance.now() - started);
  const heapAfter = performance.memory?.usedJSHeapSize;
  check(Number.isSafeInteger(heapAfter) && heapAfter > 0, 'PLANE_HEAP');
  const result = JSON.parse(part('result').textContent);
  const projection = result?.result?.inputs?.projection;
  const artifact = result?.result?.outputs?.[0]?.artifact;
  const distance = artifact?.value?.plane?.dSpacingAngstrom;
  check(projection?.structureId === planeId && projection?.source?.structureId === planeId &&
    projection.operatorInput?.millerIndices?.join() === indices.join() &&
    /^[a-f0-9]{64}$/.test(projection.bindingSHA256) &&
    /^[a-f0-9]{64}$/.test(projection.source.structureSHA256) &&
    /^[a-f0-9]{64}$/.test(artifact?.sha256) && Number.isFinite(distance) && distance > 0, 'PLANE_IDENTITY');
  const resources = performance.getEntriesByType('resource').slice(resourceStart);
  let transfer = 0, encoded = 0, decoded = 0;
  for (const entry of resources) {
    check(new URL(entry.name).origin === location.origin, 'PLANE_ORIGIN');
    for (const value of [entry.transferSize, entry.encodedBodySize, entry.decodedBodySize])
      check(Number.isSafeInteger(value) && value >= 0, 'PLANE_RESOURCE_SIZE');
    transfer += entry.transferSize; encoded += entry.encodedBodySize; decoded += entry.decodedBodySize;
  }
  return { elapsedMs, heapBefore, heapAfter, transfer, encoded, decoded, resources: resources.length,
    structureId: projection.structureId, millerIndices: [...projection.operatorInput.millerIndices],
    bindingSHA256: projection.bindingSHA256, structureSHA256: projection.source.structureSHA256,
    dSpacingAngstrom: distance, resultSHA256: artifact.sha256 };
}
function savedPlane() {
  const entries = JSON.parse(part('records').textContent).entries;
  check(Array.isArray(entries), 'PLANE_RECORDS');
  const matches = entries.filter(item => item.status === 'integrity-checked-untrusted' &&
    item.record.selection.structureId === planeId && item.record.selection.millerIndices?.join() === indices.join());
  check(matches.length === 1, 'PLANE_SAVED_SELECTION');
  const record = matches[0].record, result = record.observation;
  const projection = result?.result?.inputs?.projection, artifact = result?.result?.outputs?.[0]?.artifact;
  check(projection?.structureId === planeId && projection.operatorInput?.millerIndices?.join() === indices.join() &&
    /^[a-f0-9]{64}$/.test(projection.bindingSHA256) && /^[a-f0-9]{64}$/.test(record.sha256) &&
    /^[a-f0-9]{64}$/.test(artifact?.sha256) && Number.isFinite(artifact?.value?.plane?.dSpacingAngstrom), 'PLANE_SAVED_RESULT');
  return { structureId: projection.structureId, millerIndices: [...projection.operatorInput.millerIndices],
    bindingSHA256: projection.bindingSHA256, structureSHA256: projection.source.structureSHA256,
    dSpacingAngstrom: artifact.value.plane.dSpacingAngstrom, resultSHA256: artifact.sha256, recordSHA256: record.sha256 };
}
try {
  await new Promise(resolve => document.readyState === 'loading' ?
    document.addEventListener('DOMContentLoaded', resolve, { once: true }) : resolve());
  await import('/apps/web/owned-workbench/entry.mjs');
  check(pass === 'cold' || pass === 'warm', 'PASS_MODE');
  const readyMs = performance.now();
  const heapBefore = performance.memory?.usedJSHeapSize;
  check(Number.isSafeInteger(heapBefore) && heapBefore > 0, 'PROJECT_HEAP');
  const el = id => document.getElementById(id);
  const start = performance.now();
  if (pass === 'cold') {
    el('title').value = 'Hosted performance observation';
    el('create').click();
  } else {
    const id = sessionStorage.getItem('performance-project');
    check(id && /^project:[0-9a-f-]{36}$/.test(id), 'PROJECT_PREIMAGE');
    el('project-id').value = id; el('open').click();
  }
  await wait(() => el('project-state').textContent.startsWith('project:') && el('status').textContent !== 'Working…', 'PROJECT_READY');
  check(el('status').textContent === 'Completed.', 'PROJECT_STATUS');
  const actionMs = performance.now() - start;
  const projectId = el('project-state').textContent.split(' · ')[0];
  if (pass === 'cold') sessionStorage.setItem('performance-project', projectId);
  const projectHeapAfter = performance.memory?.usedJSHeapSize;
  check(Number.isSafeInteger(projectHeapAfter) && projectHeapAfter > 0, 'PROJECT_HEAP');
  await loadPlaneSelection();
  let firstPlane, plane;
  if (pass === 'cold') {
    firstPlane = await runPlane();
    part('save').click();
    await wait(() => part('status').textContent.startsWith('Retained study saved · '), 'PLANE_SAVE');
    part('read').click();
    await wait(() => part('records').textContent.includes('integrity-checked-untrusted'), 'PLANE_READ');
    const saved = savedPlane();
    check(saved.structureId === firstPlane.structureId && saved.millerIndices.join() === firstPlane.millerIndices.join() &&
      saved.bindingSHA256 === firstPlane.bindingSHA256 && saved.structureSHA256 === firstPlane.structureSHA256 &&
      saved.dSpacingAngstrom === firstPlane.dSpacingAngstrom && saved.resultSHA256 === firstPlane.resultSHA256, 'PLANE_FIRST_SAVE');
    sessionStorage.setItem('performance-plane', JSON.stringify({ projectId, saved }));
    plane = firstPlane;
  } else {
    const stored = JSON.parse(sessionStorage.getItem('performance-plane') ?? 'null');
    check(stored?.projectId === projectId && stored.saved?.structureId === planeId, 'PLANE_WARM_PREIMAGE');
    part('read').click();
    await wait(() => part('records').textContent.includes('integrity-checked-untrusted'), 'PLANE_READ');
    const retained = savedPlane();
    check(JSON.stringify(retained) === JSON.stringify(stored.saved), 'PLANE_REOPEN_MISMATCH');
    const button = [...planePanel().querySelectorAll('[data-part="select-saved-study"]')]
      .find(item => item.dataset.recordHash === retained.recordSHA256);
    check(button, 'PLANE_SAVED_BUTTON');
    button.click();
    await wait(() => part('status').textContent.startsWith('Saved selection filled from untrusted history.'), 'PLANE_SELECT_SAVED');
    plane = await runPlane();
    firstPlane = retained;
    check(plane.structureId === firstPlane.structureId && plane.millerIndices.join() === firstPlane.millerIndices.join() &&
      plane.bindingSHA256 === firstPlane.bindingSHA256 && plane.structureSHA256 === firstPlane.structureSHA256 &&
      plane.dSpacingAngstrom === firstPlane.dSpacingAngstrom && plane.resultSHA256 === firstPlane.resultSHA256, 'PLANE_REPEAT_MISMATCH');
  }
  const entries = performance.getEntriesByType('resource').filter(e => !e.name.includes('/__performance_probe'));
  check(entries.length > 20 && entries.length <= 1000, 'RESOURCE_COUNT');
  let transfer = 0, encoded = 0, decoded = 0, zero = 0;
  for (const e of entries) {
    check(new URL(e.name).origin === location.origin, 'RESOURCE_ORIGIN');
    for (const n of [e.transferSize, e.encodedBodySize, e.decodedBodySize]) check(Number.isSafeInteger(n) && n >= 0, 'RESOURCE_SIZE');
    transfer += e.transferSize; encoded += e.encodedBodySize; decoded += e.decodedBodySize;
    if (e.transferSize === 0) zero++;
  }
  const response = await post({ ok: true, pass, readyMs: Math.round(readyMs), actionMs: Math.round(actionMs),
    heapBefore, heapAfter: projectHeapAfter, transfer, encoded, decoded, resources: entries.length, zero, plane, firstPlane });
  check(response.ok, 'POST');
  if (pass === 'cold') location.assign('/index.html?nonce=' + encodeURIComponent(nonce) + '&pass=warm');
} catch (error) {
  const code = failureCodes.has(error?.message) ? error.message : 'FIXTURE';
  await post({ ok: false, pass: pass === 'cold' || pass === 'warm' ? pass : 'unknown', code });
}
