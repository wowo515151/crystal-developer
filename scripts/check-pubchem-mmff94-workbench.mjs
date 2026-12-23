import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { createOwnedWorkbenchServer } from './serve-owned-workbench.mjs';
import { runPubChemMMFF94Selection } from '../packages/sdk/src/pubchem-mmff94-native.mjs';
import { canonical } from '../packages/imports/src/json.ts';
import { createHash } from 'node:crypto';
import { getSolver } from '../dataviewer/solvers/registry.mjs';
import { pubchemMmff94Profile } from '../dataviewer/solvers/pubchem-profiles.mjs';
import { createPubChemMMFF94Study } from '../packages/chains/src/pubchem-mmff94-study.ts';
import { preparePubChemMMFF94GeometryChain } from '../packages/chains/src/pubchem-mmff94-geometry-chain.ts';

assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.GITHUB_WORKFLOW_REF,
  'wowo515151/crystal-developer/.github/workflows/pubchem-mmff94-workbench.yml@refs/heads/main');
assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
assert.equal(getSolver(pubchemMmff94Profile.id)?.name, pubchemMmff94Profile.name);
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
  // Search first with an exact formula, then choose a compatible solver.
  await evaluate("document.getElementById('molecule-query').value='C4H8O2';document.getElementById('molecule-search').click()");
  await wait("document.getElementById('molecule-result').options.length > 0", 'FORMULA_SEARCH');
  const formulaCid = await evaluate("document.getElementById('molecule-result').value");
  assert.match(formulaCid, /^[1-9][0-9]{0,9}$/);
  await evaluate("document.getElementById('identity-selected').click()");
  await wait("document.getElementById('identity-cids').value === " + JSON.stringify(formulaCid), 'FORMULA_SELECT');
  assert.equal(await evaluate(part('prepare') + '.disabled'), true);
  await evaluate(part('solver') + ".value='openchemlib-mmff94';" + part('solver') + ".dispatchEvent(new Event('change'));" + part('find') + '.click()');
  assert.equal(await evaluate("document.activeElement.id"), 'molecule-query');
  // Solver first, then a named result outside the curated examples. No capture or run is automatic.
  await evaluate("document.getElementById('molecule-query').value='ethyl acetate';document.getElementById('molecule-query').dispatchEvent(new Event('input'));document.getElementById('molecule-search').click()");
  await wait("[...document.getElementById('molecule-result').options].some(o=>o.value==='8857')", 'NAME_SEARCH');
  await evaluate("document.getElementById('molecule-result').value='8857';document.getElementById('molecule-result').dispatchEvent(new Event('change'));document.getElementById('identity-selected').click()");
  await wait("document.getElementById('identity-cids').value === '8857'", 'NAME_SELECT');
  assert.equal(await evaluate(part('result') + '.textContent'), 'No result.');
  await evaluate("document.getElementById('identity-capture').click()");
  await wait("document.getElementById('identity-status').textContent.startsWith('1 of 1')", 'CAPTURE');
  const capture = await evaluate("JSON.parse(document.getElementById('identity-raw').value)");
  assert.deepEqual(capture.cids, ['8857']);
  assert.equal(await evaluate(part('result') + ".textContent"), 'No result.');
  await evaluate(part('prepare') + '.click()');
  await wait("!" + part('run') + ".disabled", 'PREPARE');
  const selected = await evaluate('JSON.parse(' + part('input') + '.textContent)');
  assert.equal(selected.cid, '8857');
  const native = await runPubChemMMFF94Selection(capture, '8857');
  assert.deepEqual(native.runtime.execArgv, []);
  assert.equal(native.binding.inputSHA256, hash(selected.input));
  assert.equal(native.binding.propertiesSHA256, selected.provenance.propertiesSha256);
  await evaluate(part('run') + '.click()');
  await wait(part('status') + ".textContent === 'MMFF94 completed for CID 8857.'", 'RUN');
  const result = await evaluate('JSON.parse(' + part('result') + '.textContent)');
  assert.ok(result.metrics.some(m => m.label === 'Minimized MMFF94 total energy' && Number.isFinite(m.value)));
  assert.equal(result.provenance.version, '9.26.0');
  const study = await createPubChemMMFF94Study(capture, '8857', selected.input, result);
  const prepared = await preparePubChemMMFF94GeometryChain(study, [0, 1]);
  await evaluate(part('indices') + ".value='0,0';" + part('indices') + ".dispatchEvent(new Event('input'));" + part('describe') + '.click()');
  await wait(part('descriptor-status') + ".textContent.startsWith('Descriptor rejected')", 'INVALID_DESCRIPTOR');
  await evaluate(part('indices') + ".value='0,1';" + part('indices') + ".dispatchEvent(new Event('input'));" + part('describe') + '.click();' + part('stop-descriptor') + '.click()');
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(await evaluate(part('descriptor-result') + '.textContent'), 'No descriptor.');
  assert.equal(await evaluate(part('descriptor-status') + '.textContent'), 'Descriptor cancelled.');
  await evaluate(part('describe') + '.click()');
  await wait(part('descriptor-status') + ".textContent === 'Generated-point descriptor completed.'", 'DESCRIPTOR');
  const descriptor = await evaluate('JSON.parse(' + part('descriptor-result') + '.textContent)');
  assert.equal(descriptor.studySHA256, study.sha256);
  const histogram = descriptor.result;
  const [a, b] = prepared.geometry.coordinatesAngstrom;
  const reference = Math.hypot(...a.map((v, i) => v - b[i]));
  assert.ok(Math.abs(histogram.pairMeasurement.distanceAngstrom - reference) <= 1e-10);
  assert.deepEqual(descriptor.labels, prepared.geometry.siteLabels.slice(0, 2));
  await evaluate("document.getElementById('title').value='Hosted MMFF94 persistence';document.getElementById('create').click()");
  await wait("document.getElementById('project-state').textContent.startsWith('project:')", 'PROJECT_CREATE');
  const projectId = await evaluate("document.getElementById('project-id').value");
  await evaluate("document.getElementById('mmff94-save').click()");
  await wait("document.getElementById('status').textContent.startsWith('MMFF94 study retained · durable')", 'SAVE');
  await evaluate("document.getElementById('mmff94-save-descriptor').click()");
  await wait("document.getElementById('status').textContent.startsWith('MMFF94 descriptor retained · durable')", 'DESCRIPTOR_SAVE');
  await evaluate(part('run') + '.click();' + part('cancel') + '.click()');
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.equal(await evaluate(part('result') + '.textContent'), 'No result.');
  await evaluate("document.getElementById('mmff94-descriptor-list').click()");
  await wait("document.getElementById('mmff94-descriptor-data').textContent.includes('1 verified')", 'DESCRIPTOR_LIST');
  await evaluate("document.getElementById('mmff94-descriptor-show').click()");
  await wait("document.getElementById('mmff94-descriptor-data').textContent.includes('caller-unverified')", 'DESCRIPTOR_SHOW');
  const reopenedDescriptor = await evaluate("JSON.parse(document.getElementById('mmff94-descriptor-data').textContent)");
  assert.equal(reopenedDescriptor.studySHA256, study.sha256); assert.deepEqual(reopenedDescriptor.indices, [0, 1]);
  assert.deepEqual(reopenedDescriptor.execution.outputs[0].artifact.value, histogram); assert.equal(reopenedDescriptor.executed, false);
  assert.equal(await evaluate(part('status') + '.textContent'), 'Study cancelled.');
  assert.equal(await evaluate("document.getElementById('mmff94-save').disabled"), true);
  await send('Page.reload');
  await wait("document.getElementById('project-state')?.textContent === 'No project open.'", 'FRESH_DOCUMENT');
  await wait("document.readyState === 'complete' && !!document.getElementById('create') && !!document.querySelector('#pubchem-mmff94-panel [data-part=prepare]')", 'RELOAD');
  await evaluate("document.getElementById('project-id').value=" + JSON.stringify(projectId) + ";document.getElementById('open').click()");
  await wait("document.getElementById('project-state').textContent.startsWith(" + JSON.stringify(projectId) + ")", 'REOPEN');
  await evaluate("document.getElementById('mmff94-list').click()");
  await wait("document.getElementById('mmff94-saved-data').textContent.includes('1 verified')", 'LIST');
  await evaluate("document.getElementById('mmff94-show').click()");
  await wait("document.getElementById('mmff94-saved-data').textContent.includes('caller-unverified')", 'SHOW');
  const restored = await evaluate("JSON.parse(document.getElementById('mmff94-saved-data').textContent)");
  assert.equal(restored.cid, '8857'); assert.deepEqual(restored.result, result); assert.equal(restored.executed, false);
  assert.equal(await evaluate(part('result') + '.textContent'), 'No result.');
  await evaluate("document.getElementById('mmff94-export').click()");
  await wait("document.getElementById('mmff94-package').value.length > 0", 'EXPORT');
  await evaluate("document.getElementById('mmff94-inspect-package').click()");
  await wait("document.getElementById('mmff94-package-status').textContent.includes('caller-unverified')", 'PACKAGE');
  const packageCheck = await evaluate("(async()=>{ const m=await import('/crystal-developer/packages/chains/src/pubchem-mmff94-study.js'); const p=await import('/crystal-developer/apps/web/owned-workbench/pubchem-mmff94-project.js'); const checked=await p.inspectPubChemMMFF94ProjectPackage(document.getElementById('mmff94-package').value); const record=structuredClone(checked.studies.entries[0].record); record.binding.inputSHA256='0'.repeat(64); try {await m.inspectPubChemMMFF94Study(record);return false;}catch{return checked.executed===false;} })()");
  assert.equal(packageCheck, true);
  const descriptorCheck = await evaluate("(async()=>{const m=await import('/crystal-developer/packages/chains/src/pubchem-mmff94-descriptor.js');const p=await import('/crystal-developer/apps/web/owned-workbench/pubchem-mmff94-project.js');const read=await p.inspectPubChemMMFF94ProjectPackage(document.getElementById('mmff94-package').value);const d=read.descriptors.entries[0].record,s=read.studies.entries[0].record;const bad=structuredClone(d);bad.indices=[1,0];const altered=structuredClone(s);altered.cid='1';let rejected=0;for(const [a,b] of [[bad,s],[d,altered]]){try{await m.inspectMMFF94Descriptor(a,b);}catch{rejected++;}}return rejected===2 && read.executed===false;})()");
  assert.equal(descriptorCheck, true);
  console.log(JSON.stringify({ browser: version, buildSHA256: built.manifestSHA256, cid: '8857',
    formulaSearch: 'C4H8O2', formulaSelectedCid: formulaCid, nameSearch: 'ethyl acetate', solverFirst: true,
    generatedGeometryChain: { studySHA256: study.sha256, indices: [0, 1],
      geometrySHA256: prepared.geometry.source.sha256, referenceToleranceAngstrom: 1e-10,
      referenceDifferenceAngstrom: Math.abs(histogram.pairMeasurement.distanceAngstrom - reference), invalidIndicesRejected: true,
      visibleAction: true, cancellationAndStaleSuppression: true },
    binding: native.binding, workerExecArgv: native.runtime.execArgv, cleanup: native.cleanup.status,
    visibleResult: true, cancellationAndStaleSuppression: true, indexedDBReopen: true, inertPackage: true,
    invalidBindingRejected: true, descriptorReopened: true, descriptorLineageRejected: true, rawBodiesPublished: false, scientificQualification: false }));
} finally {
  socket?.close(); if (child) child.kill(); if (exited) await exited;
  if (server) await new Promise(resolve => server.close(resolve));
  rmSync(temp, { recursive: true, force: true });
}
