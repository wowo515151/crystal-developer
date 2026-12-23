import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { createOwnedWorkbenchServer } from './serve-owned-workbench.mjs';
import { runPubChemMMFF94Selection } from '../packages/sdk/src/pubchem-mmff94-native.mjs';
import { canonical } from '../packages/imports/src/json.ts';
import { createHash } from 'node:crypto';

assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.GITHUB_WORKFLOW_REF,
  'wowo515151/crystal-developer/.github/workflows/pubchem-mmff94-workbench.yml@refs/heads/main');
assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
const hash = value => createHash('sha256').update(canonical(value)).digest('hex');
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
  const part = name => "document.querySelector('#pubchem-mmff94-panel [data-part=" + name + "]')";
  await wait("document.readyState === 'complete' && !!" + part('prepare'), 'BOOT');
  await evaluate("document.getElementById('identity-cids').value='4133';document.getElementById('identity-cids').dispatchEvent(new Event('input'));document.getElementById('identity-capture').click()");
  await wait("document.getElementById('identity-status').textContent.startsWith('1 of 1')", 'CAPTURE');
  const capture = await evaluate("JSON.parse(document.getElementById('identity-raw').value)");
  assert.deepEqual(capture.cids, ['4133']);
  assert.equal(await evaluate(part('result') + ".textContent"), 'No result.');
  await evaluate(part('prepare') + '.click()');
  await wait("!" + part('run') + ".disabled", 'PREPARE');
  const selected = await evaluate('JSON.parse(' + part('input') + '.textContent)');
  assert.equal(selected.cid, '4133');
  const native = await runPubChemMMFF94Selection(capture, '4133');
  assert.deepEqual(native.runtime.execArgv, []);
  assert.equal(native.binding.inputSHA256, hash(selected.input));
  assert.equal(native.binding.propertiesSHA256, selected.provenance.propertiesSha256);
  await evaluate(part('run') + '.click()');
  await wait(part('status') + ".textContent === 'MMFF94 completed for CID 4133.'", 'RUN');
  const result = await evaluate('JSON.parse(' + part('result') + '.textContent)');
  assert.ok(result.metrics.some(m => m.label === 'Minimized MMFF94 total energy' && Number.isFinite(m.value)));
  assert.equal(result.provenance.version, '9.26.0');
  await evaluate(part('run') + '.click();' + part('cancel') + '.click()');
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.equal(await evaluate(part('result') + '.textContent'), 'No result.');
  assert.equal(await evaluate(part('status') + '.textContent'), 'Study cancelled.');
  console.log(JSON.stringify({ browser: version, buildSHA256: built.manifestSHA256, cid: '4133',
    binding: native.binding, workerExecArgv: native.runtime.execArgv, cleanup: native.cleanup.status,
    visibleResult: true, cancellationAndStaleSuppression: true, rawBodiesPublished: false, scientificQualification: false }));
} finally {
  socket?.close(); if (child) child.kill(); if (exited) await exited;
  if (server) await new Promise(resolve => server.close(resolve));
  rmSync(temp, { recursive: true, force: true });
}
