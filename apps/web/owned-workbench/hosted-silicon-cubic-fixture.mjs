const panel = document.getElementById('silicon-cubic-panel');
const part = name => panel.querySelector('[data-' + name + ']');
let phase = 'BOOT', checks = 0;
const check = condition => { if (!condition) throw Error('CHECK'); checks++; };
async function wait(predicate) {
  const end = performance.now() + 15000;
  while (!predicate()) {
    if (performance.now() > end) throw Error('TIMEOUT');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}
let report;
const byId = id => document.getElementById(id), originalFetch = window.fetch;
let gate, entered = false;
try {
  await wait(() => part('inspect'));
  phase = 'PROJECT_CONTROLS';
  const create = async title => {
    const prior = byId('project-id').value;
    byId('title').value = title; byId('create').click();
    await wait(() => !byId('create').disabled && byId('project-id').value.startsWith('project:') && byId('project-id').value !== prior);
    return byId('project-id').value;
  };
  const open = async id => {
    byId('project-id').value = id; byId('open').click();
    await wait(() => !byId('open').disabled && byId('project-state').textContent.startsWith(id + ' ·'));
  };
  const first = await create('Silicon control fixture');
  check(part('cancel').disabled); await open(first); check(part('cancel').disabled);
  let release;
  gate = new Promise(resolve => { release = resolve; });
  window.fetch = async function(input, options) {
    const response = await originalFetch.call(window, input, options);
    if (gate && new URL(input, location.href).pathname.endsWith('/silicon-cubic-zhang-2014.json')) {
      entered = true; await gate;
    }
    return response;
  };
  part('inspect').click(); await wait(() => entered); check(!part('cancel').disabled);
  const second = await create('Silicon pending control fixture'); check(!part('cancel').disabled);
  await open(second); check(!part('cancel').disabled);
  release(); gate = undefined;
  await wait(() => part('status').textContent.includes('comparison complete') || part('status').textContent.includes('unavailable'));
  check(part('status').textContent.includes('comparison complete') && part('cancel').disabled);
  window.fetch = originalFetch;
  phase = 'DIRECTIONS';
  const rows = [];
  for (const direction of ['100','110','111','311']) {
    part('direction').value = direction;
    part('direction').dispatchEvent(new Event('change', { bubbles: true }));
    part('inspect').focus(); check(document.activeElement === part('inspect'));
    part('inspect').click();
    await wait(() => part('status').textContent.includes('comparison complete') || part('status').textContent.includes('unavailable'));
    check(part('status').textContent.includes('comparison complete'));
    const row = JSON.parse(part('result').textContent);
    check(row.direction === direction && row.scientificAdmission === false && row.experimentalValidation === false &&
      row.source.temperatureK === null && row.result.derived.input.source.temperatureK === null);
    rows.push(row);
  }
  phase = 'STALE';
  part('inspect').click();
  part('direction').value = '100';
  part('direction').dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(resolve => setTimeout(resolve, 100));
  check(part('result').textContent === '' && part('status').textContent.includes('Selection changed') && part('cancel').disabled);
  phase = 'CANCEL';
  part('inspect').click(); part('cancel').click();
  await new Promise(resolve => setTimeout(resolve, 100));
  check(part('result').textContent === '' && part('status').textContent.includes('cancelled'));
  report = { ok: true, checks, rows, projectControls: true, staleSuppressed: true, cancelled: true };
} catch { report = { ok: false, phase }; }
finally { window.fetch = originalFetch; }
const nonce = new URL(location.href).searchParams.get('nonce');
await fetch('/__silicon_cubic_result', { method: 'POST', headers: { 'content-type': 'application/json', 'x-fixture-nonce': nonce }, body: JSON.stringify(report) });
