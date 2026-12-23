import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { createOwnedWorkbenchServer } from './serve-owned-workbench.mjs';
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.GITHUB_WORKFLOW_REF, 'wowo515151/crystal-developer/.github/workflows/materials-cloud-browser.yml@refs/heads/main');
assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'pubchem-mmff94-workbench-'));
let server, child, socket, exited;
try {
  const built = buildOwnedWorkbench(join(temp, 'build'));
  const host = createOwnedWorkbenchServer(join(temp, 'build'), built.manifestSHA256);
  server = host.server;
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const chrome = '/opt/google/chrome/google-chrome';
  const version = execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim();
  child = spawn(chrome, ['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-gpu',
    '--remote-debugging-port=0','--user-data-dir=' + join(temp, 'chrome'), 'about:blank'], { stdio: ['ignore','ignore','pipe'] });
  exited = new Promise(resolve => child.once('exit', resolve));
  const endpoint = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(Error('CHROME_TIMEOUT')), 15000);
    child.stderr.on('data', chunk => {
      output = (output + chunk).slice(-8192);
      const match = output.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+)\//);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    child.once('error', reject);
    child.once('exit', () => { clearTimeout(timer); reject(Error('CHROME_EXIT')); });
  });
  const page = await (await fetch(endpoint.replace('ws:', 'http:') + '/json/new?about:blank', { method: 'PUT' })).json();
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let id = 0;
  const pending = new Map();
  socket.onmessage = event => {
    const message = JSON.parse(event.data), waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id); clearTimeout(waiter.timer);
    if (message.error) waiter.reject(Error(message.error.message)); else waiter.resolve(message.result);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const key = ++id, timer = setTimeout(() => { pending.delete(key); reject(Error('CDP_TIMEOUT')); }, 10000);
    pending.set(key, { resolve, reject, timer }); socket.send(JSON.stringify({ id: key, method, params }));
  });
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    assert.ok(!result.exceptionDetails, 'UI_EVALUATION'); return result.result.value;
  };
  const wait = async (expression, phase) => {
    const until = Date.now() + 40000;
    while (Date.now() < until) {
      if (await evaluate(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error('UI_TIMEOUT_' + phase);
  };
  await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/crystal-developer/' });
  const part = name => "document.querySelector('#orbital-source-panel [data-part=" + name + "]')";
  await wait("document.readyState === 'complete' && !!" + part('list'), 'BOOT');
  await evaluate(part('list') + '.click()');
  await wait("[..." + part('dataset') + ".options].some(o=>o.value==='materials-cloud-al-neutral')", 'LIST');
  assert.equal(await evaluate("[..." + part('dataset') + ".options].some(o=>o.value==='materialscloud-nio-down-projectors')"), false);
  await evaluate("document.getElementById('title').value='Density browser proof';document.getElementById('create').click()");
  await wait("document.getElementById('project-state').textContent.startsWith('project:')", 'PROJECT');
  await evaluate(part('dataset') + ".value='materials-cloud-al-neutral';" + part('dataset') + ".dispatchEvent(new Event('change'));" + part('inspect') + '.click();' + part('cancel') + '.click()');
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.equal(await evaluate(part('status') + '.textContent'), 'Inspection cancelled.');
  assert.equal(await evaluate(part('raw') + '.textContent'), '');
  await evaluate(part('inspect') + '.click()');
  await wait(part('status') + ".textContent.includes('10.24435/materialscloud:1p-1m')", 'INSPECT');
  const observation = await evaluate('JSON.parse(' + part('raw') + '.textContent)');
  const value = observation.observation ?? observation;
  assert.equal(value.dataset.id, 'materials-cloud-al-neutral'); assert.equal(value.field.quantity, 'electron-density');
  assert.equal(value.field.units, 'electron/bohr^3'); assert.equal(value.dataset.source.license, 'CC BY 4.0');
  assert.ok(value.dataset.source.creators.length && value.dataset.provenance.densityConvention);
  assert.equal(value.field.compressedSHA256, 'c4f4607b232ea1e03cd3124e03a733aafddbeb3f96143b5a0f42f53dc244e0a8');
  await evaluate(part('save') + '.click()');
  await wait(part('status') + ".textContent.includes('retained')", 'SAVE');
  await evaluate(part('export') + '.click()');
  await wait(part('package') + '.value.length > 0', 'EXPORT');
  await evaluate(part('reopen') + '.click()');
  await wait(part('status') + ".textContent === 'Package inspected without execution.'", 'PACKAGE');
  console.log(JSON.stringify({ browser: version, buildSHA256: built.manifestSHA256, dataset: value.dataset.id,
    field: value.field.id, quantity: value.field.quantity, units: value.field.units, sourceDOI: value.dataset.source.doi,
    attribution: true, compressedSHA256: value.field.compressedSHA256, textSHA256: value.field.textSHA256,
    heldNiO: true, cancellationAndStaleSuppression: true, savedAndInertExport: true, physicalQualification: false }));
} finally {
  socket?.close(); if (child) child.kill(); if (exited) await exited;
  if (server) await new Promise(resolve => server.close(resolve));
  rmSync(temp, { recursive: true, force: true });
}
