// GitHub-hosted UI contract only. Synthetic transport; no solver runtime is provisioned.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { canonical } from '../packages/imports/src/json.ts';
import { runPubChemMMFF94Selection } from '../packages/sdk/src/pubchem-mmff94-native.mjs';
import { createPubChemMMFF94Server } from './serve-pubchem-mmff94.mjs';
import { acquirePubChemIdentityCapture } from '../packages/chains/src/pubchem-identity-data.ts';
import { makeFixtureFetch } from './pubchem-identity-fixtures.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const genuine = process.argv.includes('--genuine-record');
const cohort = process.argv.includes('--cohort');
const breadth = process.argv.includes('--breadth');
const sdkParity = process.argv.includes('--sdk-parity');
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
  && process.env.GITHUB_RUN_ATTEMPT === '1' && process.env.GITHUB_SHA === process.env.EXPECTED_SHA, 'HOST_SCOPE');
if (genuine) check(process.env.GITHUB_WORKFLOW_REF ===
  'wowo515151/crystal-developer/.github/workflows/' +
  (breadth ? 'pubchem-mmff94-breadth.yml' : sdkParity ? 'pubchem-mmff94-sdk.yml' : cohort ? 'pubchem-mmff94-cohort.yml' : 'pubchem-mmff94-genuine.yml') + '@refs/heads/main', 'LIVE_SCOPE');
const chrome = '/opt/google/chrome/google-chrome';
const version = execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim();
const capture = sdkParity ? await acquirePubChemIdentityCapture(['4133']) : null;
const native = sdkParity ? await runPubChemMMFF94Selection(capture, '4133') : null;
const observed = new Map();
// Notation observations only. Bracket contents are excluded from ring-closure
// detection, and none of these hints is a chemical interpretation.
function observe(record) {
  const p = record.properties;
  const props = p.status === 'captured' && p.cidCheck === 'matched' ? p.properties : null;
  const smiles = props?.SMILES;
  const outsideBrackets = typeof smiles === 'string' ? smiles.replace(/\[[^\]]*\]/gu, '') : null;
  return {
    properties: p.status === 'captured' ? (p.cidCheck === 'matched' ? 'matched' : p.cidCheck) : p.reason,
    charge: props?.Charge ?? null,
    componentSeparator: typeof smiles === 'string' ? smiles.includes('.') : null,
    ringClosureNotation: outsideBrackets === null ? null : /[0-9]/u.test(outsideBrackets),
    heteroatomNotation: typeof smiles === 'string' ? /Cl|Br|[NOSPFIBnos]|\[(?:\d+)?(?:Cl|Br|[NOSPFIBnos])/u.test(smiles) : null,
    stereoNotation: typeof smiles === 'string' ? /[@/\\]/u.test(smiles) : null,
    sdfDimension: record.sdf.status === 'captured' && record.sdf.cidCheck === 'matched' ? record.sdf.dimension : null,
    sdfStatus: record.sdf.status === 'captured' ? record.sdf.cidCheck : record.sdf.reason
  };
}
const server = breadth ? createPubChemMMFF94Server({ acquire: async (cids, options) => {
  check(cids.length === 1 && !observed.has(cids[0]), 'SINGLE_PREPARATION');
  const capture = await acquirePubChemIdentityCapture(cids, options);
  observed.set(cids[0], observe(capture.records[0]));
  return capture;
} }) : sdkParity ? createPubChemMMFF94Server({ acquire: async ([cid]) => {
  check(cid === '4133', 'CAPTURE_BINDING'); return capture;
} }) : genuine ? createPubChemMMFF94Server() : createPubChemMMFF94Server({
  search: async query => [{ id: '900000001', title: query }],
  acquire: async (cids, options) => {
    const { fetchFixture } = makeFixtureFetch();
    return acquirePubChemIdentityCapture(cids, { ...options, fetchImpl: async (...args) => {
      const response = await fetchFixture(...args);
      if (!String(args[0]).includes('/property/')) return response;
      const data = await response.json();
      data.PropertyTable.Properties[0].SMILES = 'CCO';
      return Response.json(data);
    } });
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const directory = mkdtempSync(join(process.env.RUNNER_TEMP, 'pubchem-mmff94-ui-'));
const child = spawn(chrome, ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
  '--remote-debugging-port=0', '--user-data-dir=' + directory, 'about:blank'], { stdio: ['ignore','ignore','pipe'] });
let socket;
const exited = new Promise(resolve => child.once('exit', resolve));
try {
  const endpoint = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(Error('CHROME_START_TIMEOUT')), 15000);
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
  let sequence = 0;
  const pending = new Map();
  socket.onmessage = event => {
    const message = JSON.parse(event.data), waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id); clearTimeout(waiter.timer);
    if (message.error) waiter.reject(Error(message.error.message)); else waiter.resolve(message.result);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(Error('CDP_TIMEOUT')); }, 10000);
    pending.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    check(!result.exceptionDetails, 'UI_EVALUATION'); return result.result.value;
  };
  const wait = async (expression, phase) => {
    const until = Date.now() + (genuine ? 40000 : 10000);
    while (Date.now() < until) {
      if (await evaluate(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const state = await evaluate("document.getElementById('status')?.textContent || document.readyState");
    throw Error('UI_WAIT_TIMEOUT_' + phase + ': ' + String(state).slice(0, 240));
  };
  if (!genuine) {
    await send('Page.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (url, ...args) => url === '/runtime-status'
        ? Promise.resolve(Response.json({ provisioned: true })) : originalFetch(url, ...args);
      globalThis.__createdWorkers = 0; globalThis.__lateWorkers = 0;
      globalThis.Worker = class extends EventTarget {
        constructor() { super(); globalThis.__createdWorkers++; }
        postMessage() {
          setTimeout(() => {
            globalThis.__lateWorkers++;
            this.dispatchEvent(new MessageEvent('message', { data: { ok: true, result: {} } }));
          }, 150);
        }
        terminate() {}
      };
    })();` });
  }
  await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/' });
  await wait("typeof document.getElementById('search')?.onclick === 'function'", 'MODULE_READY');
  if (cohort || breadth) {
    check(genuine, 'COHORT_SCOPE');
    // Planned classes are hypotheses. Identity hints describe the captured representation only.
    const planned = breadth ? JSON.parse(readFileSync('scripts/pubchem-mmff94-breadth.json', 'utf8')).records.map(r => [r.cid, r.planned]) : [
      ['702','small alcohol'], ['2519','heterocycle'], ['5793','stereochemical sugar'],
      ['223','ion'], ['5234','disconnected salt']
    ];
    check(!breadth || planned.length === 12 && new Set(planned.map(r => r[0])).size === 12, 'BREADTH_PROTOCOL');
    const rows = [];
    let providerStopped = false;
    for (const [cid, plannedClass] of planned) {
      const row = { cid, plannedClass, retrieved: false, inputReady: false, eligible: false,
        attempted: false, completed: false, converged: null, independentlyValidated: false };
      rows.push(row);
      if (providerStopped) { row.exclusion = 'provider-stop-no-retry'; continue; }
      let phase = 'search';
      try {
        await evaluate("document.getElementById('query').value=" + JSON.stringify(cid) + ";document.getElementById('search').click()");
        await wait("document.getElementById('matches').value === " + JSON.stringify(cid), 'COHORT_SEARCH');
        phase = 'provider';
        await evaluate("document.getElementById('prepare').click()");
        await wait("document.getElementById('input').value.length > 0 || /^(Input ineligible|Provider failure|Provider or preparation failure)/.test(document.getElementById('status').textContent)", 'COHORT_PREPARE');
        const hints = await evaluate("JSON.parse(document.getElementById('identity').textContent || 'null')");
        const ready = await evaluate("document.getElementById('input').value.length > 0");
        const state = await evaluate("document.getElementById('status').textContent");
        row.identityHints = hints; row.retrieved = !!hints; row.inputReady = ready;
        if (breadth) row.observed = observed.get(cid) ?? null;
        if (!hints) {
          row.failure = state.startsWith('Provider failure') ? 'provider-properties-unavailable'
            : state.startsWith('Provider or preparation failure') ? 'request-failure' : 'identity-unavailable';
          if (breadth && ['rate-limit','access-denied','authentication','timeout','network','temporarily-unavailable','provider-error'].includes(row.observed?.properties)) providerStopped = true;
          continue;
        }
        if (!ready) { row.failure = 'input-shape'; continue; }
        if (hints.charge !== 0 || hints.componentSeparator !== false) {
          row.exclusion = 'pilot-requires-declared-neutral-single-component-notation'; continue;
        }
        row.eligible = true; phase = 'solver';
        await wait("!document.getElementById('run').disabled", 'COHORT_RUNTIME');
        row.attempted = true;
        await evaluate("document.getElementById('run').click()");
        await wait("document.getElementById('status').textContent !== 'Running MMFF94.'", 'COHORT_SOLVER');
        const outcome = await evaluate("document.getElementById('status').textContent");
        if (outcome !== 'MMFF94 completed.') {
          row.failure = outcome.startsWith('Solver result failed validation') ? 'result-validation'
            : outcome === 'Solver timeout.' ? 'solver-timeout'
            : outcome.startsWith('Solver or parameter failure') ? 'solver-or-parameter' : 'solver-interface';
          continue;
        }
        const metrics = await evaluate("JSON.parse(document.getElementById('result').textContent).metrics.map(({label,value}) => ({label,value}))");
        row.completed = metrics.some(m => m.label.includes('Minimized') && Number.isFinite(m.value));
        const code = metrics.find(m => m.label === 'Minimizer return code')?.value;
        row.converged = Number.isFinite(code) ? code === 0 : null;
        if (!row.completed) row.failure = 'missing-finite-metric';
      } catch {
        row.failure = phase + '-timeout-or-interface';
        if (breadth && (phase === 'search' || phase === 'provider')) providerStopped = true;
      }
    }
    const count = key => rows.filter(row => row[key] === true).length;
    console.log(JSON.stringify({ browser: version, scope: breadth ? 'bounded exploratory notation and engineering execution; no chemical interpretation' : 'exploratory neutral single-component notation pilot',
      counts: { requested: rows.length, retrieved: count('retrieved'), inputReady: count('inputReady'),
        eligible: count('eligible'), attempted: count('attempted'), completed: count('completed'),
        converged: count('converged'), convergenceReported: rows.filter(r => r.converged !== null).length,
        independentlyValidated: count('independentlyValidated') }, rows, rawBodiesPublished: false,
      retrievalDefinition: 'matched provider properties; SDF status reported separately',
      eligibilityDefinition: 'input-ready, declared zero charge and no component separator',
      classEvidence: 'observed SMILES notation hints only; no chemical interpretation',
      scientificQualification: false }));
  } else {
  await evaluate("document.getElementById('query').value=" + JSON.stringify(genuine ? '4133' : 'synthetic') + ";document.getElementById('search').click()");
  await wait("document.getElementById('matches').options.length === 1", 'SEARCH');
  await evaluate("document.getElementById('prepare').click()");
  await wait("document.getElementById('input').value.length > 0", 'PREPARE');
  if (!genuine) check(await evaluate("document.getElementById('input').value.includes('CCO')"), 'SYNTHETIC_INPUT');
  check(await evaluate("document.getElementById('result').textContent === ''"), 'NO_AUTORUN');
  if (genuine) {
    check(await evaluate("document.getElementById('matches').value === '4133'"), 'CID');
    await wait("!document.getElementById('run').disabled", 'RUNTIME');
    await evaluate("document.getElementById('run').click()");
    await wait("document.getElementById('status').textContent === 'MMFF94 completed.'", 'SOLVER');
    check(await evaluate("JSON.parse(document.getElementById('result').textContent).metrics.some(m => m.label.includes('Minimized') && Number.isFinite(m.value))"), 'FINITE_METRIC');
    if (sdkParity) {
      const input = await evaluate("JSON.parse(document.getElementById('input').value)");
      const browser = await evaluate("JSON.parse(document.getElementById('result').textContent)");
      const hash = value => createHash('sha256').update(canonical(value)).digest('hex');
      check(hash(input) === native.binding.inputSHA256, 'INPUT_BINDING');
      const a = native.result, b = browser;
      for (const key of ['engine','version','forceFieldTable','conformerSeed','maxIterations','funcTol','gradTol'])
        check(a.provenance[key] === b.provenance[key], 'METHOD_BINDING_' + key);
      const metric = result => result.metrics.find(m => m.label === 'Minimized MMFF94 total energy')?.value;
      const delta = Math.abs(metric(a) - metric(b));
      const xyz = result => result.structure.data.trim().split(/\r?\n/).slice(2).map(line => {
        const [label, ...values] = line.trim().split(/\s+/); return { label, values: values.map(Number) };
      });
      const av = xyz(a), bv = xyz(b);
      const labelsMatch = av.length === bv.length && av.every((atom, i) => atom.label === bv[i].label);
      const coordinateDelta = labelsMatch ? Math.max(0, ...av.flatMap((atom, i) =>
        atom.values.map((value, j) => Math.abs(value - bv[i].values[j])))) : null;
      const report = { cid: '4133', binding: native.binding, method: a.provenance.method, seed: a.provenance.conformerSeed,
        energyDeltaKcalMol: delta, energyToleranceKcalMol: 1e-4, labelsMatch, coordinateDeltaAngstrom: coordinateDelta,
        coordinateToleranceAngstrom: 2e-6, nativeResultSHA256: hash(a), browserResultSHA256: hash(b),
        energyWithinTolerance: Number.isFinite(delta) && delta <= 1e-4,
        coordinatesWithinTolerance: labelsMatch && Number.isFinite(coordinateDelta) && coordinateDelta <= 2e-6,
        scientificQualification: false, rawBodiesPublished: false };
      console.log(JSON.stringify({ sdkParity: report }));
      check(report.energyWithinTolerance && report.coordinatesWithinTolerance, 'ENGINEERING_COMPARISON');
    }
    await evaluate("document.getElementById('run').click();document.getElementById('cancel').click()");
    await new Promise(resolve => setTimeout(resolve, 500));
    check(await evaluate("document.getElementById('result').textContent === '' && document.getElementById('status').textContent === 'Cancelled.'"), 'LIVE_CANCEL');
  } else {
    await wait("typeof globalThis.__createdWorkers === 'number'", 'MOCK_READY');
    const validation = await evaluate(`import(new URL('/dataviewer/solvers/adapters/openchemlib-adapter.mjs', location.href).href)
      .then(({runOpenChemLibMMFF94}) => runOpenChemLibMMFF94({smiles: ''}))
      .then(() => ({name:'resolved'}), error => ({name:error.name, created:globalThis.__createdWorkers}))`);
    check(validation.name === 'TypeError' && validation.created === 0, 'INPUT_VALIDATION_' + JSON.stringify(validation));
    await wait("!document.getElementById('run').disabled", 'RUN_READY');
    await evaluate("document.getElementById('run').click();document.getElementById('cancel').click()");
    await wait("globalThis.__lateWorkers === 1", 'LATE_WORKER');
    check(await evaluate("document.getElementById('result').textContent === '' && document.getElementById('status').textContent === 'Cancelled.'"), 'STALE_SUPPRESSION');
  }
  await evaluate("document.getElementById('cancel').click()");
  check(await evaluate("document.getElementById('input').value === '' && document.getElementById('run').disabled"), 'CANCEL');
  console.log(JSON.stringify({ browser: version, criterion: genuine ? 'CID search, prepare, explicit MMFF94 run, finite minimized metric, cancel' : 'synthetic search, select, prepare, no autorun, cancel',
    cid: genuine ? '4133' : null, solverExecuted: genuine, cancellationAndStaleSuppression: true, rawBodiesPublished: false }));
  }
} finally {
  socket?.close(); child.kill(); await exited;
  await new Promise(resolve => server.close(resolve));
  rmSync(directory, { recursive: true, force: true });
}
