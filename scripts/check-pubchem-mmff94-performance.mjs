// Hosted observation of the ordinary emitted workbench. No solver runs locally.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { createOwnedWorkbenchServer } from './serve-owned-workbench.mjs';
import { stageSolverPackages } from './stage-solver-packages.mjs';

assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.RUNNER_OS, 'Linux');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.equal(process.env.GITHUB_WORKFLOW_REF, 'wowo515151/crystal-developer/.github/workflows/pubchem-mmff94-performance.yml@refs/heads/main');
assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
assert.match(process.env.EXPECTED_SHA || '', /^[a-f0-9]{40}$/);
assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
assert.equal(process.version, 'v24.22.3');
const spec = JSON.parse(readFileSync('solver-pipeline/packages.json', 'utf8')).packages.find(p => p.name === 'openchemlib');
assert.equal(spec.version, '9.26.0'); assert.equal(spec.license, 'BSD-3-Clause');
assert.equal(spec.url, 'https://registry.npmjs.org/openchemlib/-/openchemlib-9.26.0.tgz');
assert.equal(spec.integrity, 'sha512-pbB641c9ykhZC8eRjqQzaaYhMOWiyp2RTsZo/fvgw7fie6fvMkgzsSvK+6/ERSOTZzyZ4X8ukhJG/MxI7aGFMA==');
assert.deepEqual(spec.members, { 'package/dist/openchemlib.js': 'openchemlib.js',
  'package/dist/resources.json': 'resources.json', 'package/LICENSE': 'openchemlib-LICENSE.txt' });

// Installed before application code. Observe the real worker without changing
// its requests or results. Worker lifetime includes startup and computation.
function browserProbe() {
  const workers = [], NativeWorker = window.Worker, encoder = new TextEncoder();
  const bytes = value => { try { return encoder.encode(JSON.stringify(value)).byteLength; } catch { return null; } };
  window.Worker = class extends NativeWorker {
    constructor(url, options) {
      super(url, options);
      if (String(url).includes('openchemlib-worker.')) {
        const item = { start: performance.now(), reply: null, stop: null, requestBytes: null, replyBytes: null };
        this.observation = item; workers.push(item);
        this.addEventListener('message', event => { item.reply = performance.now(); item.replyBytes = bytes(event.data); }, { once: true });
      }
    }
    postMessage(...args) { if (this.observation) this.observation.requestBytes = bytes(args[0]); return super.postMessage(...args); }
    terminate() { if (this.observation) this.observation.stop = performance.now(); return super.terminate(); }
  };
  const check = (condition, code) => { if (!condition) throw Error(code); };
  const wait = async (condition, code) => {
    const deadline = performance.now() + 35000;
    while (!condition()) {
      check(performance.now() < deadline, code);
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  };
  const el = id => document.getElementById(id);
  const part = name => document.querySelector('#pubchem-mmff94-panel [data-part="' + name + '"]');
  const heap = () => Number.isSafeInteger(performance.memory?.usedJSHeapSize) ? performance.memory.usedJSHeapSize : null;
  const resources = () => {
    const entries = performance.getEntriesByType('resource');
    return { count: entries.length, transfer: entries.reduce((n, e) => n + e.transferSize, 0),
      encoded: entries.reduce((n, e) => n + e.encodedBodySize, 0), decoded: entries.reduce((n, e) => n + e.decodedBodySize, 0),
      zero: entries.filter(e => e.transferSize === 0).length };
  };
  const difference = (after, before) => Object.fromEntries(Object.keys(after).map(k => [k, after[k] - before[k]]));
  const round = n => Math.round(n * 100) / 100;
  window.runMeasuredStudy = async () => {
    performance.setResourceTimingBufferSize(5000);
    await wait(() => document.readyState === 'complete' && !!part('prepare'), 'BOOT');
    const readyMs = round(performance.now()), bootResources = resources();
    const searchStart = performance.now();
    el('molecule-query').value = 'ethyl acetate';
    el('molecule-query').dispatchEvent(new Event('input')); el('molecule-search').click();
    await wait(() => [...el('molecule-result').options].some(o => o.value === '8857'), 'SEARCH');
    const searchMs = round(performance.now() - searchStart);
    el('molecule-result').value = '8857'; el('molecule-result').dispatchEvent(new Event('change'));
    el('identity-selected').click();
    await wait(() => el('identity-cids').value === '8857', 'SELECT');
    const captureStart = performance.now(); el('identity-capture').click();
    await wait(() => el('identity-status').textContent.startsWith('1 of 1'), 'CAPTURE');
    const captureMs = round(performance.now() - captureStart);
    check(JSON.parse(el('identity-raw').value).cids.join(',') === '8857', 'IDENTITY');
    part('solver').value = 'openchemlib-mmff94'; part('solver').dispatchEvent(new Event('change'));
    check(part('result').textContent === 'No result.', 'INERT_CAPTURE');
    const measure = async label => {
      const memoryBefore = heap(), resourceBefore = resources(), workerIndex = workers.length;
      const start = performance.now();
      part('cid').value = '8857'; part('cid').dispatchEvent(new Event('change'));
      const selected = performance.now(); part('prepare').click();
      await wait(() => !part('run').disabled, 'PREPARE');
      check(JSON.parse(part('input').textContent).cid === '8857', 'INPUT');
      const prepared = performance.now(); part('run').click();
      await wait(() => part('status').textContent === 'MMFF94 completed for CID 8857.', 'RUN');
      const completed = performance.now();
      const result = JSON.parse(part('result').textContent);
      check(result.provenance.version === '9.26.0', 'VERSION');
      const energy = result.metrics.find(m => m.label === 'Minimized MMFF94 total energy')?.value;
      check(Number.isFinite(energy), 'ENERGY');
      part('result').getBoundingClientRect();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const displayed = performance.now(), observation = workers[workerIndex];
      check(workers.length === workerIndex + 1 && observation?.reply !== null && observation?.stop !== null, 'WORKER');
      return { label, selectionMs: round(selected - start), prepareMs: round(prepared - selected),
        runMs: round(completed - prepared), displayMs: round(displayed - completed), totalMs: round(displayed - start),
        workerToReplyMs: round(observation.reply - observation.start), workerLifetimeMs: round(observation.stop - observation.start),
        requestJSONBytes: observation.requestBytes, replyJSONBytes: observation.replyBytes,
        heapBefore: memoryBefore, heapAfter: heap(), mainResourceDelta: difference(resources(), resourceBefore),
        energy, minimizerReturnCode: result.provenance.minimizerReturnCode };
    };
    const cold = await measure('first-run'), warm = await measure('same-page-repeat');
    const resourceBeforeCancel = resources(), index = workers.length;
    part('run').click(); part('cancel').click();
    await new Promise(resolve => setTimeout(resolve, 500));
    check(part('status').textContent === 'Study cancelled.' && part('result').textContent === 'No result.', 'CANCEL_STALE');
    check(workers.length === index + 1 && workers[index].stop !== null, 'CANCEL_WORKER');
    part('prepare').click(); await wait(() => !part('run').disabled, 'REPREPARE');
    check(part('result').textContent === 'No result.', 'REPREPARE_INERT');
    return { cid: '8857', readyMs, searchMs, captureMs, bootResources, cold, warm,
      energyDifference: Math.abs(cold.energy - warm.energy), engineeringTolerance: 1e-4,
      cancellation: { requested: true, terminationRequested: true, staleResultSuppressed: true, reprepareInert: true,
        workerReplyObserved: workers[index].reply !== null, mainResourceDelta: difference(resources(), resourceBeforeCancel) },
      denominators: { selected: 1, captured: 1, measuredAttempts: 2, completed: 2, failed: 0, cancelled: 1 } };
  };
}

const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'mmff94-performance-'));
let server, browser, socket, exited;
try {
  const manifest = join(temp, 'solver.json');
  writeFileSync(manifest, JSON.stringify({ schema: 1, packages: [spec] }));
  assert.equal((await stageSolverPackages(process.cwd(), manifest)).packages.length, 1);
  const built = buildOwnedWorkbench(join(temp, 'build'));
  const host = createOwnedWorkbenchServer(join(temp, 'build'), built.manifestSHA256); server = host.server;
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const chrome = '/opt/google/chrome/google-chrome';
  const version = execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim();
  browser = spawn(chrome, ['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-gpu',
    '--disable-background-networking','--disable-extensions','--enable-precise-memory-info','--remote-debugging-port=0',
    '--user-data-dir=' + join(temp, 'chrome'), 'about:blank'], { stdio: ['ignore','ignore','pipe'] });
  exited = new Promise(resolve => browser.once('exit', resolve));
  const endpoint = await new Promise((resolve, reject) => {
    let output = ''; const timer = setTimeout(() => reject(Error('CHROME_TIMEOUT')), 15000);
    browser.stderr.on('data', chunk => {
      output = (output + chunk).slice(-8192); const match = output.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+)\//);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    browser.once('error', reject); browser.once('exit', () => { clearTimeout(timer); reject(Error('CHROME_EXIT')); });
  });
  const page = await (await fetch(endpoint.replace('ws:', 'http:') + '/json/new?about:blank', { method: 'PUT' })).json();
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let id = 0; const pending = new Map();
  socket.onmessage = event => {
    const message = JSON.parse(event.data), waiter = pending.get(message.id); if (!waiter) return;
    pending.delete(message.id); clearTimeout(waiter.timer);
    if (message.error) waiter.reject(Error(message.error.message)); else waiter.resolve(message.result);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const key = ++id, timer = setTimeout(() => { pending.delete(key); reject(Error('CDP_TIMEOUT')); }, 150000);
    pending.set(key, { resolve, reject, timer }); socket.send(JSON.stringify({ id: key, method, params }));
  });
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + browserProbe.toString() + ')()' });
  const url = 'http://127.0.0.1:' + server.address().port + '/crystal-developer/';
  await send('Page.navigate', { url });
  let ready = false;
  for (let attempt = 0; attempt < 100 && !ready; attempt++) {
    try {
      const state = await send('Runtime.evaluate', { expression: 'location.href === ' + JSON.stringify(url) +
        ' && typeof window.runMeasuredStudy === "function"', returnByValue: true });
      ready = state.result.value === true;
    } catch { /* Navigation may replace the execution context. */ }
    if (!ready) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'PERFORMANCE_DOCUMENT');
  const observed = await send('Runtime.evaluate', { expression: 'window.runMeasuredStudy()', awaitPromise: true, returnByValue: true });
  assert.ok(!observed.exceptionDetails, 'PERFORMANCE_UI_' + (observed.exceptionDetails?.exception?.description?.split('\n')[0] || ''));
  const report = observed.result.value;
  assert.equal(report.cid, '8857'); assert.equal(report.denominators.completed, 2);
  assert.ok(Number.isFinite(report.energyDifference));
  console.log('MMFF94_PERFORMANCE=' + JSON.stringify({ sourceCommit: process.env.EXPECTED_SHA, browser: version,
    buildSHA256: built.manifestSHA256, buildFiles: built.files, node: process.version, ...report,
    limits: { workbenchTimeoutMs: 30000, maxIterations: 1000, adapterInputMaxSmilesCharacters: 4000,
      adapterMaxIterations: 4000, maxHeavyAtoms: 60, maxExplicitAtoms: 300,
      workerProcessMemoryLimit: 'not set by adapter; host limit unmeasured' },
    scope: 'GitHub hosted headless Chrome, loopback emitted workbench. First and same-page repeat each construct a worker; provider search/capture separately timed. Display includes two animation frames. Worker lifetime includes startup and computation; engine initialization not isolated. JS heap is sampled page heap, not peak or process memory. Main-document ResourceTiming excludes worker-internal fetches; JSON bytes are serialized payload estimates, not network transfer. No physical validation or device/Pages qualification.',
    rawBodiesPublished: false, scientificQualification: false, publicDeployment: false }));
} finally {
  socket?.close(); if (browser) browser.kill(); if (exited) await exited;
  if (server) await new Promise(resolve => server.close(resolve));
  assert.equal(dirname(resolve(temp)), resolve(process.env.RUNNER_TEMP));
  rmSync(temp, { recursive: true, force: true });
}
