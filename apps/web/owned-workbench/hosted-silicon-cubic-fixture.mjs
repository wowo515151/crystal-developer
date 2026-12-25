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
  const transportPanel = byId('silicon-transport-panel');
  const transportPart = name => transportPanel.querySelector('[data-' + name + ']');
  phase = 'TRANSPORT_SELECTION';
  await wait(() => transportPart('compare'));
  transportPart('record').value = 'JVASP-1002';
  transportPart('record').dispatchEvent(new Event('change', { bubbles: true }));
  check(!transportPart('compare').disabled &&
    transportPart('source-hash').textContent === '51702770d98933370353c12817139b862aec906b134a39cf744ecc4f19989910');
  const setTransportInput = (name, value) => {
    transportPart(name).value = value;
    transportPart(name).dispatchEvent(new Event('input', { bubbles: true }));
  };
  setTransportInput('xx', '-220.00');
  setTransportInput('yy', '-225.00');
  setTransportInput('zz', '-224.00');
  phase = 'TRANSPORT_RESULT';
  transportPart('compare').click();
  await wait(() => transportPart('status').textContent.includes('Signed candidate-minus-source') ||
    transportPart('status').textContent.includes('Comparison unavailable'));
  check(transportPart('status').textContent.includes('Signed candidate-minus-source'), 'TRANSPORT_UI_RESULT');
  const transportResult = JSON.parse(transportPart('result').textContent);
  phase = 'TRANSPORT_BINDING';
  check(transportResult.selectedStructureId === 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-1002:structure' &&
    transportResult.sourceResponseBodySHA256 === '51702770d98933370353c12817139b862aec906b134a39cf744ecc4f19989910' &&
    transportResult.interpretation === 'Computed same-source documentary deltas only; no acceptance threshold or independent validation.' &&
    JSON.stringify(transportResult.signedDeltasMicroVPerK) === JSON.stringify([
      { column: 'xx', independentMinusSource: '4.030000' },
      { column: 'yy', independentMinusSource: '-0.970000' },
      { column: 'zz', independentMinusSource: '0.030000' }
    ]), 'TRANSPORT_UI_BINDING');
  phase = 'TRANSPORT_RESET';
  transportPart('record').value = '';
  transportPart('record').dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(resolve => setTimeout(resolve, 50));
  const transportReset = transportPart('result').textContent === '' &&
    transportPart('status').textContent.includes('Selection changed') && transportPart('compare').disabled;
  check(transportReset, 'TRANSPORT_UI_RESET');
  report = { ok: true, checks, rows, projectControls: true, staleSuppressed: true, cancelled: true, transport: transportResult, transportReset };
} catch {
  const signals = globalThis.__cdSiliconBootSignals;
  let importOutcome = 'not-attempted', importProfileIndex = -1;
  if (phase === 'BOOT' && signals?.moduleErrorObserved === true) {
    try {
      await import('./entry.mjs');
      importOutcome = 'resolved';
    } catch (error) {
      const name = typeof error?.name === 'string' ? error.name : '';
      const message = typeof error?.message === 'string' ? error.message : '';
      const specifierURL = /https?:\/\/[^\s"'<>]+/.exec(message)?.[0];
      if (specifierURL) {
        try {
          const url = new URL(specifierURL, location.href);
          if (url.origin === location.origin) {
            const index = globalThis.__cdProfileModuleIndexes?.[url.pathname];
            if (Number.isInteger(index) && index >= 0) importProfileIndex = index;
          }
        } catch {}
      }
      importOutcome = /does not provide an export named/.test(message) ? 'missing-export' :
        name === 'SyntaxError' ? 'syntax' : name === 'ReferenceError' &&
        /^Cannot access '[A-Za-z_$][A-Za-z0-9_$]*' before initialization$/.test(message) ? 'tdz' :
        name === 'TypeError' ? 'type' : /Failed to fetch dynamically imported module/.test(message) ? 'module-fetch' : 'other';
    }
  }
  report = { ok: false, phase, ...(phase === 'BOOT' ? { boot: {
    panelPresent: Boolean(panel), inspectPresent: Boolean(panel?.querySelector('[data-inspect]')),
    syntaxErrorObserved: signals?.syntaxErrorObserved === true,
    moduleErrorObserved: signals?.moduleErrorObserved === true,
    resourceErrorObserved: signals?.resourceErrorObserved === true,
    rejectionObserved: signals?.rejectionObserved === true,
    referenceErrorObserved: signals?.referenceErrorObserved === true,
    typeErrorObserved: signals?.typeErrorObserved === true,
    tdzObserved: signals?.tdzObserved === true,
    moduleGroup: ['entry','silicon','transport','worker','other'].includes(signals?.moduleGroup) ? signals.moduleGroup : 'other',
    moduleProfileIndex: Number.isInteger(signals?.moduleProfileIndex) ? signals.moduleProfileIndex : -1,
    importOutcome: ['not-attempted','resolved','syntax','tdz','missing-export','type','module-fetch','other'].includes(importOutcome) ? importOutcome : 'other',
    importProfileIndex
  } } : {}) };
}
finally { window.fetch = originalFetch; }
const nonce = new URL(location.href).searchParams.get('nonce');
await fetch('/__silicon_cubic_result', { method: 'POST', headers: { 'content-type': 'application/json', 'x-fixture-nonce': nonce }, body: JSON.stringify(report) });
