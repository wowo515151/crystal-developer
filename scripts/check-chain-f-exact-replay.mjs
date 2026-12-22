// GitHub-only qualification of the actual native host, command and emitted UI.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createServer, request as httpRequest } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { createExactChainFHost } from './chain-f-exact-host.mjs';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { createOwnedWorkbenchServer } from './serve-owned-workbench.mjs';

const phases = ['HOST','PROFILE','HOST_LOAD','NATIVE_F','NATIVE_GUARDS','NATIVE_D','NATIVE_A','COMMAND','BUILD_EMIT','BUILD_SERVE','BROWSER','BROWSER_F','BROWSER_D','BROWSER_A','BROWSER_CONSOLE','BROWSER_STALL_NAV','BROWSER_STALL_CORE','BROWSER_STALL_LOAD','BROWSER_STALL_STUDY','BROWSER_STALL_CONSOLE','BROWSER_STALL_ABORT','CLEANUP','PASS'];
let phase = 'HOST', browser, server, stalledServer, temp, exact, identities;
const mark = p => { assert.ok(phases.includes(p)); phase = p; appendFileSync(process.env.GITHUB_OUTPUT, 'phase=' + p + '\n'); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const canonical = v => Array.isArray(v) ? '[' + v.map(canonical).join(',') + ']' :
  v && typeof v === 'object' ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}' : JSON.stringify(v);
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const result = await fn(); if (result) return result; await sleep(100); }
  throw Error('TIMEOUT');
}
function command(value) {
  return spawnSync(process.execPath, ['--experimental-strip-types','apps/headless/commands/chain-f-exact-replay.mjs'],
    { input: JSON.stringify(value), encoding: 'utf8', timeout: 65000, maxBuffer: 8 * 1024 * 1024 });
}
async function evaluate(socket, expression) {
  const id = 1;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('CDP_TIMEOUT')), 90000);
    socket.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.id !== id) return;
      clearTimeout(timer);
      if (message.error || message.result?.exceptionDetails) reject(Error('BROWSER_CHECK'));
      else resolve(message.result?.result?.value);
    };
    socket.onerror = () => { clearTimeout(timer); reject(Error('CDP_ERROR')); };
    socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });
}
try {
  mark('HOST');
  assert.equal(process.env.GITHUB_ACTIONS, 'true'); assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main'); assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
  assert.match(process.env.EXPECTED_SHA ?? '', /^[a-f0-9]{40}$/); assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
  assert.equal(process.env.ImageVersion, '20261129.29.1'); assert.equal(process.version, 'v24.22.3');
  assert.equal(execFileSync('git', ['rev-parse','HEAD'], { encoding: 'utf8' }).trim(), process.env.EXPECTED_SHA);
  const chrome = '/opt/google/chrome/google-chrome';
  assert.equal(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim(), 'Google Chrome 158.0.8127.88');
  mark('PROFILE');
  const profilePath = 'solver-pipeline/hosted-chain-f-exact-replay/profile.json';
  const profile = JSON.parse(readFileSync(profilePath));
  for (const item of [...profile.files, ...profile.assets]) assert.equal(sha(readFileSync(item.path)), item.sha256);
  // Initialize the observer before importing any scientific modules.
  mark('HOST_LOAD');
  exact = await createExactChainFHost();
  mark('NATIVE_F');
  const first = await exact.dispatch({ method: 'create', studyId: 'synthetic:reference:pellet-a', unknowns: ['prices'] });
  const preview = await exact.dispatch({ method: 'prepare', capsule: first.capsule });
  assert.equal(preview.declared.case.source.studyId, 'synthetic:reference:pellet-a');
  const saved = JSON.parse(first.capsule);
  assert.match(saved.binding.runtime.executableSHA256, /^[a-f0-9]{64}$/);
  assert.ok(saved.binding.runtime.files.some(f => f.path === 'packages/chains/src/chain-f.ts'));
  const fresh = await exact.dispatch({ method: 'recalculate', capsule: first.capsule, preview });
  assert.equal(fresh.comparison.sameValues, true); assert.equal(JSON.stringify(saved), JSON.stringify(JSON.parse(first.capsule)));
  mark('NATIVE_GUARDS');
  await assert.rejects(exact.dispatch({ method: 'prepare', capsule: first.project }));
  await assert.rejects(exact.dispatch({ method: 'recalculate', capsule: first.capsule, preview: { ...preview, bindingSHA256: '0'.repeat(64) } }));
  for (const change of [b => { b.runtime.executableSHA256 = '0'.repeat(64); },
    b => { b.declared.source.manifestSHA256 = '0'.repeat(64); }, b => { b.declared.operatorContractsSHA256 = '0'.repeat(64); },
    b => { b.model = 'undeclared-model'; }]) {
    const altered = structuredClone(saved); change(altered.binding); const { sha256: _, ...body } = altered;
    altered.sha256 = sha(canonical(body));
    await assert.rejects(exact.dispatch({ method: 'prepare', capsule: JSON.stringify(altered) }), e => e.code === 'VERSION_UNAVAILABLE');
  }
  mark('NATIVE_D');
  const model = await exact.dispatch({ method: 'create-model', request: { fixture: 'line', siteIds: ['C','B','A'], cutoffAngstrom: 2, modeCount: 2 } });
  const mp = await exact.dispatch({ method: 'prepare-model', capsule: model.capsule });
  assert.equal(mp.binding.model, 'first-party-gnm@1'); assert.match(mp.binding.methodContractsSHA256, /^[a-f0-9]{64}$/);
  const mr = await exact.dispatch({ method: 'recalculate-model', capsule: model.capsule, preview: mp });
  assert.equal(mr.comparison.sameValues, true);
  await assert.rejects(exact.dispatch({ method: 'create-model', request: { fixture: 'external', siteIds: ['C','B','A'], cutoffAngstrom: 2, modeCount: 2 } }));
  mark('NATIVE_A');
  // This is the existing explicitly synthetic Chain A fixture, never a provider acquisition.
  const { hostedCapture } = await import('../apps/web/chain-a/hosted-capture.mjs');
  const { runDeclaredChainA } = await import('../packages/chains/src/chain-a-service.ts');
  const captureA = hostedCapture();
  const originalA = await runDeclaredChainA({ capture: captureA, selectedCID: '11' });
  const baselineA = await exact.dispatch({ method: 'create-a', project: originalA.project });
  const capsuleA = JSON.parse(baselineA.capsule);
  const previewA = await exact.dispatch({ method: 'prepare-a', capsule: baselineA.capsule });
  assert.equal(previewA.binding.sourceCaptureTrust, 'caller-supplied-unverified');
  assert.equal(previewA.binding.selection.cid, '11');
  assert.ok(previewA.binding.runtime.files.some(f => f.path === 'packages/chains/src/chain-a-study.ts'));
  const resultA = await exact.dispatch({ method: 'recalculate-a', capsule: baselineA.capsule, preview: previewA });
  assert.equal(resultA.comparison.sameValues, true);
  assert.equal(resultA.comparison.originalRows.length, 3);
  assert.deepEqual(resultA.comparison.originalRows.map(r => r.status), ['succeeded','rejected','unavailable']);
  assert.equal(JSON.stringify(capsuleA), JSON.stringify(JSON.parse(baselineA.capsule)));
  await assert.rejects(exact.dispatch({ method: 'prepare-a', capsule: originalA.project }));
  await assert.rejects(exact.dispatch({ method: 'recalculate-a', capsule: baselineA.capsule,
    preview: { ...previewA, bindingSHA256: '0'.repeat(64) } }));
  const changedA = structuredClone(capsuleA); changedA.binding.runtime.executableSHA256 = '0'.repeat(64);
  const { sha256: ignoredA, ...bodyA } = changedA; changedA.sha256 = sha(canonical(bodyA));
  await assert.rejects(exact.dispatch({ method: 'prepare-a', capsule: JSON.stringify(changedA) }), e => e.code === 'VERSION_UNAVAILABLE');
  mark('COMMAND');
  const cli = command({ method: 'prepare', capsule: first.capsule });
  assert.equal(cli.status, 0); const cliPreview = JSON.parse(cli.stdout);
  assert.equal(cliPreview.fetchAttempts, 0); assert.deepEqual(cliPreview.result, preview);
  const cliRun = command({ method: 'recalculate-model', capsule: model.capsule, preview: mp });
  assert.equal(cliRun.status, 0); assert.equal(JSON.parse(cliRun.stdout).result.comparison.sameValues, true);
  const cliA = command({ method: 'recalculate-a', capsule: baselineA.capsule, preview: previewA });
  assert.equal(cliA.status, 0); assert.equal(JSON.parse(cliA.stdout).fetchAttempts, 0);
  assert.equal(JSON.parse(cliA.stdout).result.comparison.sameValues, true);
  assert.notEqual(command({ method: 'prepare', capsule: first.project }).status, 0);
  mark('BUILD_EMIT');
  temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'chain-f-exact-'));
  const build = buildOwnedWorkbench(join(temp, 'build'));
  mark('BUILD_SERVE');
  ({ server } = createOwnedWorkbenchServer(build.output, build.manifestSHA256, exact));
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  mark('BROWSER');
  const chromeDir = join(temp, 'chrome');
  browser = spawn(chrome, ['--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-component-update','--disable-sync','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--remote-debugging-port=0','--user-data-dir=' + chromeDir, origin + '/crystal-developer/'], { detached: true, stdio: 'ignore' });
  const portFile = join(chromeDir, 'DevToolsActivePort');
  await until(() => existsSync(portFile));
  const port = Number(readFileSync(portFile, 'utf8').split('\n')[0]);
  const tab = await until(async () => {
    try { return (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).find(t => t.type === 'page' && t.url.startsWith(origin)); }
    catch { return null; }
  });
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { socket.onopen = ok; socket.onerror = fail; });
  const report = await evaluate(socket, '(' + (async function () {
    const check = (x, code) => { if (!x) throw Error(code); };
    const wait = async fn => { const end = Date.now() + 30000; while (Date.now() < end) {
      if (fn()) return; await new Promise(r => setTimeout(r, 30)); } throw Error('UI_TIMEOUT'); };
    let stage = 'BROWSER';
    try {
    await wait(() => document.querySelector('#chain-f-panel [data-part="exact-create"]') &&
      document.querySelector('#chain-f-panel [data-part="study"]')?.options.length);
    const f = document.querySelector('#chain-f-panel'), d = document.querySelector('#chain-d-panel');
    const fp = n => f.querySelector('[data-part="exact-' + n + '"]');
    stage = 'BROWSER_F';
    fp('create').click(); await wait(() => fp('capsule').value.length > 0);
    const original = fp('capsule').value; fp('prepare').click(); await wait(() => !fp('run').disabled);
    fp('run').click(); await wait(() => fp('fresh').value.length > 0);
    check(fp('capsule').value === original && JSON.parse(fp('comparison').textContent).sameValues, 'F');
    stage = 'BROWSER_D';
    d.querySelector('[data-create]').click(); await wait(() => d.querySelector('[data-capsule]').value.length > 0);
    const modelCapsule = d.querySelector('[data-capsule]').value;
    d.querySelector('[data-prepare]').click(); await wait(() => !d.querySelector('[data-run]').disabled);
    d.querySelector('[data-run]').click(); await wait(() => d.querySelector('[data-fresh]').value.length > 0);
    check(d.querySelector('[data-capsule]').value === modelCapsule && JSON.parse(d.querySelector('[data-comparison]').textContent).sameValues, 'D');
    stage = 'BROWSER_A';
    const { chainAView } = await import('/crystal-developer/apps/web/owned-workbench/entry.mjs');
    chainAView.setCapture(CAPTURE_A);
    const a = document.querySelector('#chain-a-panel'), ap = n => a.querySelector('[data-part="' + n + '"]');
    ap('run').click(); await wait(() => !ap('exact-create').disabled);
    ap('exact-create').click(); await wait(() => ap('exact-capsule').value.length > 0);
    const originalACapsule = ap('exact-capsule').value;
    ap('exact-prepare').click(); await wait(() => !ap('exact-run').disabled);
    ap('exact-run').click(); await wait(() => ap('exact-fresh').value.length > 0);
    check(ap('exact-capsule').value === originalACapsule && JSON.parse(ap('exact-comparison').textContent).sameValues, 'A');
    stage = 'BROWSER_CONSOLE';
    const consoleRoot = document.querySelector('#native-command-console');
    const input = consoleRoot.querySelector('[data-command]'), button = consoleRoot.querySelector('[data-submit]');
    input.value = JSON.stringify({ method: 'prepare-model', capsule: modelCapsule }); button.click();
    await wait(() => consoleRoot.querySelector('[data-status]').textContent === 'Command completed.');
    const preview = JSON.parse(consoleRoot.querySelector('[data-response]').value);
    input.value = JSON.stringify({ method: 'recalculate-model', capsule: modelCapsule, preview });
    consoleRoot.querySelector('[data-status]').textContent = ''; button.click();
    await wait(() => consoleRoot.querySelector('[data-status]').textContent === 'Command completed.');
    check(JSON.parse(consoleRoot.querySelector('[data-response]').value).comparison.sameValues, 'CONSOLE');
    input.value = JSON.stringify({ method: 'prepare-a', capsule: originalACapsule }); button.click();
    await wait(() => consoleRoot.querySelector('[data-status]').textContent === 'Command completed.');
    const previewA = JSON.parse(consoleRoot.querySelector('[data-response]').value);
    input.value = JSON.stringify({ method: 'recalculate-a', capsule: originalACapsule, preview: previewA });
    consoleRoot.querySelector('[data-status]').textContent = ''; button.click();
    await wait(() => consoleRoot.querySelector('[data-status]').textContent === 'Command completed.');
    check(JSON.parse(consoleRoot.querySelector('[data-response]').value).comparison.sameValues, 'CONSOLE_A');
    return { graphicalChainF: true, graphicalModel: true, graphicalChainA: true, consoleModel: true, consoleChainA: true, originalPreserved: true };
    } catch { return { stage }; }
  }).toString().replace('CAPTURE_A', JSON.stringify(captureA)) + ')()');
  socket.close();
  if (phases.includes(report?.stage)) mark(report.stage);
  assert.deepEqual(report, { graphicalChainF: true, graphicalModel: true, graphicalChainA: true, consoleModel: true, consoleChainA: true, originalPreserved: true });
  mark('BROWSER_STALL_NAV');
  // Forward the real emitted site unchanged except for a capability response that never arrives.
  let probeSeen = false, probeAborted = false;
  stalledServer = createServer((req, res) => {
    if (req.url === '/chain-f/exact-capability') {
      probeSeen = true;
      res.on('close', () => { if (!res.writableEnded) probeAborted = true; });
      return;
    }
    const upstream = httpRequest({ hostname: '127.0.0.1', port: server.address().port,
      path: req.url, method: req.method, headers: { ...req.headers, host: '127.0.0.1:' + server.address().port }
    }, reply => { res.writeHead(reply.statusCode, reply.headers); reply.pipe(res); });
    upstream.on('error', () => res.destroy());
    req.pipe(upstream);
  });
  await new Promise((ok, fail) => { stalledServer.once('error', fail); stalledServer.listen(0, '127.0.0.1', ok); });
  const stalledOrigin = 'http://127.0.0.1:' + stalledServer.address().port;
  const stalledTab = await (await fetch('http://127.0.0.1:' + port + '/json/new?about:blank', { method: 'PUT' })).json();
  const stalledSocket = new WebSocket(stalledTab.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { stalledSocket.onopen = ok; stalledSocket.onerror = fail; });
  try {
    // Wait for the actual navigation before evaluating in its execution context.
    await new Promise((ok, fail) => {
      const timer = setTimeout(() => fail(Error('NAVIGATION_TIMEOUT')), 30000);
      let navigated = false;
      stalledSocket.onmessage = event => {
        const message = JSON.parse(event.data);
        if (message.error || (message.id === 3 && message.result?.errorText)) {
          clearTimeout(timer); fail(Error('NAVIGATION_FAILED'));
        } else if (message.id === 2) {
          stalledSocket.send(JSON.stringify({ id: 3, method: 'Page.navigate', params: { url: stalledOrigin + '/crystal-developer/' } }));
        } else if (message.method === 'Page.frameNavigated' && message.params?.frame?.url === stalledOrigin + '/crystal-developer/') {
          navigated = true;
        } else if (navigated && message.method === 'Page.loadEventFired') { clearTimeout(timer); ok(); }
      };
      stalledSocket.send(JSON.stringify({ id: 2, method: 'Page.enable' }));
    });
    mark('BROWSER_STALL_CORE');
    const usable = await evaluate(stalledSocket, '(' + (async function () {
      const wait = async fn => { const end = Date.now() + 30000; while (Date.now() < end) {
        if (fn()) return; await new Promise(r => setTimeout(r, 30)); } throw Error('UI_TIMEOUT'); };
      let stage = 'BROWSER_STALL_LOAD';
      try {
      await wait(() => document.querySelector('#chain-f-panel [data-part="study"]')?.options.length);
      const panel = document.querySelector('#chain-f-panel');
      if (panel.querySelector('[data-part="exact-create"]')) return { stage };
      stage = 'BROWSER_STALL_STUDY';
      const run = panel.querySelector('[data-part="run"]');
      await wait(() => !run.disabled); run.click();
      await wait(() => panel.querySelector('[data-part="status"]').textContent === 'Native case retained. Inspect the conditional evidence.');
      stage = 'BROWSER_STALL_CONSOLE';
      const consoleRoot = document.querySelector('#native-command-console');
      if (consoleRoot.querySelector('[data-submit]')) return { stage };
      const command = consoleRoot.querySelector('[data-part="run"]');
      await wait(() => !command.disabled); command.click();
      await wait(() => consoleRoot.querySelector('[data-part="status"]').textContent === 'Command completed.');
      return { ok: JSON.parse(consoleRoot.querySelector('[data-part="response"]').value).ok === true };
      } catch { return { stage }; }
    }).toString() + ')()');
    if (phases.includes(usable?.stage)) mark(usable.stage);
    assert.equal(usable?.ok, true);
    mark('BROWSER_STALL_ABORT');
    await until(() => probeSeen && probeAborted, 5000);
  } finally { stalledSocket.close(); }
  identities = [build.manifestSHA256, saved.binding.runtime.sha256, mp.binding.methodContractsSHA256, previewA.binding.runtime.sha256];
} catch { process.exitCode = 1; }
finally {
  if (identities) mark('CLEANUP');
  if (browser?.pid) {
    try { process.kill(-browser.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    if (browser.exitCode === null && browser.signalCode === null)
      await new Promise((ok, fail) => { const timer = setTimeout(() => fail(Error('BROWSER_CLEANUP')), 3000);
        browser.once('exit', () => { clearTimeout(timer); ok(); }); });
  }
  if (server?.listening) { server.closeAllConnections(); await new Promise(r => server.close(r)); }
  if (stalledServer?.listening) { stalledServer.closeAllConnections(); await new Promise(r => stalledServer.close(r)); }
  exact?.close();
  if (temp && dirname(realpathSync(temp)) === realpathSync(process.env.RUNNER_TEMP)) rmSync(temp, { recursive: true, force: true });
}
if (!process.exitCode) {
  mark('PASS');
  assert.ok(identities?.length === 4 && identities.every(x => /^[a-f0-9]{64}$/.test(x)));
  appendFileSync(process.env.GITHUB_OUTPUT, 'identities=' + identities.join(',') + '\n');
}
