// Hosted-only observation of the normal emitted workbench. No external requests.
performance.setResourceTimingBufferSize(5000);
const query = new URL(location.href).searchParams;
const pass = query.get('pass'), nonce = query.get('nonce');
const check = value => { if (!value) throw Error('FIXTURE'); };
const wait = async predicate => {
  const deadline = performance.now() + 20000;
  while (!predicate()) {
    check(performance.now() < deadline);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
};
const post = report => fetch('/__workbench_performance_result', { method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
try {
  await new Promise(resolve => document.readyState === 'loading' ?
    document.addEventListener('DOMContentLoaded', resolve, { once: true }) : resolve());
  await import('/apps/web/owned-workbench/entry.mjs');
  check(pass === 'cold' || pass === 'warm');
  const readyMs = performance.now();
  const heapBefore = performance.memory?.usedJSHeapSize;
  check(Number.isSafeInteger(heapBefore) && heapBefore > 0);
  const el = id => document.getElementById(id);
  const start = performance.now();
  if (pass === 'cold') {
    el('title').value = 'Hosted performance observation';
    el('create').click();
  } else {
    const id = sessionStorage.getItem('performance-project');
    check(id && /^project:[0-9a-f-]{36}$/.test(id));
    el('project-id').value = id; el('open').click();
  }
  await wait(() => el('project-state').textContent.startsWith('project:') && el('status').textContent !== 'Working…');
  check(el('status').textContent === 'Completed.');
  const actionMs = performance.now() - start;
  if (pass === 'cold') sessionStorage.setItem('performance-project', el('project-state').textContent.split(' · ')[0]);
  const heapAfter = performance.memory?.usedJSHeapSize;
  check(Number.isSafeInteger(heapAfter) && heapAfter > 0);
  const entries = performance.getEntriesByType('resource').filter(e => !e.name.includes('/__performance_probe'));
  check(entries.length > 20 && entries.length <= 1000);
  let transfer = 0, encoded = 0, decoded = 0, zero = 0;
  for (const e of entries) {
    check(new URL(e.name).origin === location.origin);
    for (const n of [e.transferSize, e.encodedBodySize, e.decodedBodySize]) check(Number.isSafeInteger(n) && n >= 0);
    transfer += e.transferSize; encoded += e.encodedBodySize; decoded += e.decodedBodySize;
    if (e.transferSize === 0) zero++;
  }
  const response = await post({ ok: true, pass, readyMs: Math.round(readyMs), actionMs: Math.round(actionMs),
    heapBefore, heapAfter, transfer, encoded, decoded, resources: entries.length, zero });
  check(response.ok);
  if (pass === 'cold') location.assign('/index.html?nonce=' + encodeURIComponent(nonce) + '&pass=warm');
} catch {
  await post({ ok: false, pass: pass === 'cold' || pass === 'warm' ? pass : 'unknown' });
}
