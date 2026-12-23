import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { createOwnedWorkbenchServer } from './serve-owned-workbench.mjs';
import { dispatchCodDataAgent } from '../packages/sdk/src/cod-data-agent.mjs';

assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.RUNNER_OS, 'Linux');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
assert.equal(process.env.GITHUB_WORKFLOW_REF, 'wowo515151/crystal-developer/.github/workflows/cod-workbench-parity.yml@refs/heads/main');
assert.equal(process.env.HOSTED_EXECUTION_AUTHORIZED, 'true');
assert.match(process.env.EXPECTED_SHA || '', /^[a-f0-9]{40}$/u);
assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), process.env.EXPECTED_SHA);
assert.equal(process.version, 'v24.22.3');

const attributes = {
  chemical_formula_descriptive: 'MgO', chemical_formula_reduced: 'MgO', nsites: 2,
  lattice_vectors: [[4, 0, 0], [0, 4, 0], [0, 0, 4]], dimension_types: [1, 1, 1], nperiodic_dimensions: 3,
  cartesian_site_positions: [[0, 0, 0], [2, 2, 2]], species_at_sites: ['Mg', 'O'],
  species: [{ name: 'Mg', chemical_symbols: ['Mg'], concentration: [1] },
    { name: 'O', chemical_symbols: ['O'], concentration: [1] }]
};
const ids = ['1000001', '1000002'];
function fixture(url) {
  const target = new URL(url);
  assert.equal(target.origin, 'https://www.crystallography.net');
  if (target.pathname === '/cod/optimade/v1/structures') {
    assert.equal(target.searchParams.get('filter'), 'chemical_formula_reduced="MgO"');
    return { data: ids.map(id => ({ id, type: 'structures', attributes })) };
  }
  const id = target.pathname.split('/').at(-1);
  assert.ok(ids.includes(id));
  const fields = id === ids[0] ? attributes : { ...attributes, dimension_types: [1, 1, 0], nperiodic_dimensions: 2 };
  return { data: { id, type: 'structures', attributes: fields }, meta: { api_version: '1.1.0' } };
}
const fetchImpl = async url => new Response(JSON.stringify(fixture(url)), { headers: { 'content-type': 'application/json' } });
const native = async id => {
  const result = JSON.parse(await dispatchCodDataAgent(JSON.stringify({
    protocolVersion: 1, requestId: 'browser-parity', method: 'cod.data.select', arguments: [{ id, formula: 'MgO' }]
  }), { fetchImpl }));
  assert.equal(result.ok, true);
  return result.value;
};
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'cod-parity-'));
let server, browser, socket, exited, report;
try {
  const built = buildOwnedWorkbench(join(temp, 'build'));
  server = createOwnedWorkbenchServer(built.output, built.manifestSHA256).server;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const chrome = '/opt/google/chrome/google-chrome';
  const version = execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim();
  browser = spawn(chrome, ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
    '--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=127.0.0.1',
    '--remote-debugging-port=0', '--user-data-dir=' + join(temp, 'chrome'), 'about:blank'],
  { detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
  exited = new Promise(resolve => browser.once('exit', resolve));
  const endpoint = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(Error('CHROME_TIMEOUT')), 15000);
    browser.stderr.on('data', chunk => {
      output = (output + chunk).slice(-8192);
      const match = output.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+)\//u);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    browser.once('error', reject);
    browser.once('exit', () => { clearTimeout(timer); reject(Error('CHROME_EXIT')); });
  });
  const page = await (await fetch(endpoint.replace('ws:', 'http:') + '/json/new?about:blank', { method: 'PUT' })).json();
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let sequence = 0;
  const pending = new Map(), requests = [], failures = [];
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence, timer = setTimeout(() => { pending.delete(id); reject(Error('CDP_TIMEOUT')); }, 10000);
    pending.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params }));
  });
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Fetch.requestPaused') {
      const { requestId, request } = message.params;
      try {
        const url = new URL(request.url);
        assert.equal(request.method, 'GET');
        const body = Buffer.from(JSON.stringify(fixture(url.href))).toString('base64');
        requests.push(url.pathname);
        void send('Fetch.fulfillRequest', { requestId, responseCode: 200, body, responseHeaders: [
          { name: 'Content-Type', value: 'application/json' }, { name: 'Access-Control-Allow-Origin', value: '*' }
        ] }).catch(error => failures.push(error.message));
      } catch (error) {
        failures.push(error.message);
        void send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
      }
      return;
    }
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id); clearTimeout(waiter.timer);
    if (message.error) waiter.reject(Error(message.error.message)); else waiter.resolve(message.result);
  };
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    assert.ok(!result.exceptionDetails, 'UI_EVALUATION'); return result.result.value;
  };
  const wait = async expression => {
    const until = Date.now() + 30000;
    while (Date.now() < until) {
      if (await evaluate(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error('UI_TIMEOUT');
  };
  await send('Fetch.enable', { patterns: [{ urlPattern: 'https://*', requestStage: 'Request' }] });
  await send('Page.navigate', { url: origin + '/crystal-developer/' });
  await wait("document.readyState === 'complete' && !!document.getElementById('cod-search')");
  await evaluate("document.getElementById('cod-query').value='MgO';document.getElementById('cod-search').click()");
  await wait("document.getElementById('cod-result').options.length === 2 && document.getElementById('status').textContent === 'Completed.'");
  const results = [];
  for (const id of ids) {
    await evaluate("document.getElementById('cod-result').value=" + JSON.stringify(id) +
      ";document.getElementById('cod-result').dispatchEvent(new Event('change'));document.getElementById('cod-inspect').click()");
    await wait("document.getElementById('cod-raw').textContent.includes('sourceFieldsSHA256') && document.getElementById('status').textContent === 'Completed.'");
    const ui = await evaluate("JSON.parse(document.getElementById('cod-raw').textContent)");
    const expected = await native(id);
    assert.equal(ui.record.id, id);
    assert.deepEqual(ui.record.sourceFields, expected.record.sourceFields);
    assert.equal(ui.record.retrievedAt, new Date(ui.record.retrievedAt).toISOString());
    assert.equal(expected.record.retrievedAt, new Date(expected.record.retrievedAt).toISOString());
    if (ui.decision.geometry) {
      assert.equal(ui.decision.geometry.retrievedAt, ui.record.retrievedAt);
      assert.equal(expected.decision.geometry.retrievedAt, expected.record.retrievedAt);
    }
    const comparable = decision => decision.geometry
      ? { ...decision, geometry: { ...decision.geometry, retrievedAt: '<independent retrieval>' } } : decision;
    assert.deepEqual(comparable(ui.decision), comparable(expected.decision));
    assert.equal(ui.sourceFieldsSHA256, expected.sourceFieldsSHA256);
    assert.equal(ui.sourceFieldsSHA256, createHash('sha256').update(JSON.stringify(ui.record.sourceFields)).digest('hex'));
    assert.equal(ui.decision.eligible, id === ids[0]);
    const rendered = await evaluate("document.getElementById('cod-data').textContent");
    assert.ok(rendered.includes(id) && rendered.includes(ui.sourceFieldsSHA256));
    assert.ok(rendered.includes(id === ids[0] ? 'Ordered 3D geometry passed' : 'Periodic input unavailable'));
    results.push({ id, eligible: ui.decision.eligible, sourceFieldsSHA256: ui.sourceFieldsSHA256 });
  }
  assert.deepEqual(failures, []);
  assert.deepEqual(requests, ['/cod/optimade/v1/structures', ...ids.map(id => '/cod/optimade/v1/structures/' + id)]);
  report = { source: process.env.GITHUB_SHA, run: process.env.GITHUB_RUN_ID,
    buildManifestSHA256: built.manifestSHA256, chrome: version, results,
    scope: 'Authored intercepted HTTP responses only. No live COD or solver execution.' };
} finally {
  socket?.close();
  if (browser?.pid) {
    try { process.kill(-browser.pid, 'SIGKILL'); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
    const stopped = await Promise.race([exited.then(() => true), new Promise(resolve => setTimeout(() => resolve(false), 3000))]);
    assert.ok(stopped, 'Chrome exit unconfirmed');
  }
  if (server) await new Promise(resolve => server.close(resolve));
  const actual = realpathSync(temp);
  assert.equal(dirname(actual), realpathSync(process.env.RUNNER_TEMP));
  rmSync(actual, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
}
console.log('COD_WORKBENCH_PARITY=' + JSON.stringify({ ...report, cleanup: 'process-group-exited-and-temp-removed' }));
