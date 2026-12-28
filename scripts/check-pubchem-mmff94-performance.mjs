// Hosted observation of the ordinary emitted workbench. No solver runs locally.
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { createOwnedWorkbenchServer } from './serve-owned-workbench.mjs';
import { stageSolverPackages } from './stage-solver-packages.mjs';
import { qualifyMMFF94MemoryPhases } from './qualify-mmff94-memory-phases.mjs';
import { measureMMFF94WorkerRequest } from './measure-mmff94-worker-request.mjs';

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

// Hosted fixture only. Each lane has one outstanding request; the opt-in
// phase trace supplies a run-scoped request identity for this matrix.
function workerMatrixProbe(cohort, sampleProcessMemory = true, sessionId = 'UNBOUND') {
  // Capture only local source coordinates and a fixed error class from page boot.
  let startup = 'NO_EXCEPTION';
  window.addEventListener('error', event => {
    if (startup !== 'NO_EXCEPTION' || !event.filename?.startsWith(location.origin + '/')) return;
    const module = new URL(event.filename).pathname.split('/').pop();
    const kind = ['SyntaxError', 'TypeError', 'ReferenceError', 'RangeError'].includes(event.error?.name)
      ? event.error.name : 'OTHER';
    startup = kind + '_' + (/^[a-z0-9-]{1,80}\.m?js$/.test(module) ? module : 'local') + '_' + event.lineno;
  });
  const path = new URL('./dataviewer/solvers/adapters/openchemlib-worker.mjs', location.href);
  const jobs = cohort.jobs;
  const check = (ok, code) => { if (!ok) throw Error(code); };
  const round = value => Math.round(value * 100) / 100;
  const request = async (worker, smiles, signal, identity, context) => {
    const measured = await window.__measureMMFF94WorkerRequest(worker,
      { smiles, maxIterations: 1000, forceFieldTable: 'MMFF94' }, identity, signal);
    const data = measured.data;
      const result = data?.result;
      const energy = result?.metrics?.find(metric => metric.label === 'Minimized MMFF94 total energy');
      if (data?.ok !== true || result?.provenance?.minimizerReturnCode !== 0 ||
          result.provenance.forceFieldTable !== 'MMFF94' || result.provenance.maxIterations !== 1000 ||
          !Number.isFinite(energy?.value) || energy.units !== 'kcal/mol' ||
          result.structure?.data?.split('\n')[1] !== 'OpenChemLib MMFF94 minimization for ' + smiles) {
        throw Error('WORKER_OUTPUT');
      }
    Object.assign(measured.trace, context);
    measured.trace.queueWaitMs = measured.trace.dequeuedAtMs - measured.trace.enqueuedAtMs;
    return { energy: energy.value, xyz: result.structure.data, replyMs: round(measured.trace.resultRoundTripMs), trace: measured.trace };
  };
  // The host takes a Linux session snapshot while the workers are idle.
  // Keep sampling outside the measured interval. No command or path crosses CDP.
  function snapshot(label = 'idle') {
    if (!sampleProcessMemory) return Promise.resolve({ label, skipped: true, observerEnabled: false });
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('MEMORY_TIMEOUT')), 5000);
      window.finishSample = sample => {
        clearTimeout(timeout);
        delete window.finishSample;
        if (!sample) reject(Error('MEMORY_SAMPLE'));
        else resolve(sample);
      };
      window.measureSession(label);
    });
  }
  function memoryPhase(action, label) {
    if (!sampleProcessMemory) return Promise.resolve({ label, complete: false, skipped: true, observerEnabled: false });
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('MEMORY_PHASE_TIMEOUT')), 5000);
      window.finishMemoryPhase = result => {
        clearTimeout(timeout);
        delete window.finishMemoryPhase;
        resolve(result?.phase ?? { label, complete: false, reason: result?.code || 'INVALID' });
      };
      window.measureMemoryPhase(action + ':' + label);
    });
  }
  async function group(slots, reuse, interrupt = false, sampleMemory = true, schedule = {}) {
    const owner = new AbortController(), active = new Set(), rounds = [];
    let created = 0, peak = 0;
    function create() {
      const worker = new Worker(path, { type: 'module', name: 'mmff94-measurement' });
      active.add(worker);
      created++;
      peak = Math.max(peak, active.size);
      return worker;
    }
    function close(worker) {
      if (active.delete(worker)) worker.terminate();
    }
    let cancelRequestedAtMs = null;
    try {
      const pool = [];
      for (let wave = 0; wave < (reuse ? 2 : 1); wave++) {
        const policy = reuse ? (wave ? 'warm-compute' : 'pool-start') : 'fresh-worker';
        const memoryLabel = policy + '-slots-' + slots + '-wave-' + (wave + 1);
        await memoryPhase('begin', memoryLabel);
        const start = performance.now(), rows = new Array(jobs.length), traces = [], enqueued = jobs.map(() => start);
        const lanes = Array.from({ length: slots }, async (_, lane) => {
          for (let index = lane; index < jobs.length; index += slots) {
            owner.signal.throwIfAborted();
            const enqueuedAtMs = enqueued[index], dequeuedAtMs = performance.now();
            const worker = reuse ? (pool[lane] ??= create()) : create();
            const workerCreatedAtMs = worker.__mmffCreatedAtMs ??= performance.now();
            const identity = { sessionId, sessionOrdinal: 1, repeat: schedule.repeat ?? 0,
              position: schedule.position ?? 0, wave: wave + 1, slots, slot: lane + 1,
              jobOrdinal: index, policy };
            try {
              rows[index] = await request(worker, jobs[index], owner.signal, identity,
                { enqueuedAtMs, dequeuedAtMs, workerCreatedAtMs });
              traces[index] = rows[index].trace;
            } catch (error) {
              if (error?.measurementTrace) traces[index] = Object.assign(error.measurementTrace,
                { ...identity, enqueuedAtMs, dequeuedAtMs, workerCreatedAtMs });
              throw error;
            }
            finally { if (!reuse) close(worker); }
          }
        });
        if (interrupt) { cancelRequestedAtMs = performance.now(); owner.abort(); }
        const states = await Promise.allSettled(lanes);
        if (interrupt) {
          const settledAtMs = performance.now();
          check(states.every(s => s.status === 'rejected' && s.reason.name === 'AbortError') &&
            !rows.some(Boolean) && created === slots, 'CANCEL_DRAIN');
          const memory = await memoryPhase('end', memoryLabel);
          return { terminated: created, pendingSkipped: jobs.length - created, repliesAccepted: 0, memory,
            measurement: { cancelRequestedAtMs, settledAtMs, settlementMs: round(settledAtMs - cancelRequestedAtMs),
              workerExitObserved: false, traces } };
        }
        const failure = states.find(s => s.status === 'rejected');
        if (failure) {
          await memoryPhase('end', memoryLabel);
          throw failure.reason;
        }
        check(rows.filter(Boolean).length === jobs.length && peak === slots, 'BATCH_COUNT');
        const elapsedMs = round(performance.now() - start);
        const memory = await memoryPhase('end', memoryLabel);
        rounds.push({ rows, elapsedMs, memory, traces, held: reuse && sampleMemory ? await snapshot('pool-held') : null });
      }
      if (reuse) {
        const pending = pool.map((worker, i) => request(worker, jobs[i], owner.signal,
          { sessionId, sessionOrdinal: 1, repeat: schedule.repeat ?? 0,
            position: schedule.position ?? 0, wave: 3, slots, slot: i + 1,
            jobOrdinal: i, policy: 'warm-cancel' },
          { enqueuedAtMs: performance.now(), dequeuedAtMs: performance.now(),
            workerCreatedAtMs: worker.__mmffCreatedAtMs ?? null }));
        owner.abort();
        for (const worker of pool) close(worker);
        const stopped = await Promise.allSettled(pending);
        check(stopped.every(state => state.status === 'rejected' && state.reason.name === 'AbortError') &&
          active.size === 0, 'WARM_CANCEL');
      }
      return { slots, reuse, created, peak, rounds };
    } finally {
      owner.abort();
      for (const worker of active) close(worker);
    }
  }
  async function checkBatchPanel(baseline) {
    // Isolated synthetic capture. It never enters the user's project or provider routes.
    const identity = await import('./packages/chains/src/pubchem-identity.js');
    const { mountPubChemMMFF94 } = await import('./apps/web/owned-workbench/pubchem-mmff94-view.mjs');
    const wait = async (condition, phase = 'BATCH') => {
      const end = performance.now() + 15000;
      while (!condition()) {
        if (performance.now() >= end) {
          const attached = document.querySelector('#pubchem-mmff94-panel [data-part="prepare"]');
          throw Error('PANEL_TIMEOUT_' + phase + '_' + document.readyState + '_' + startup +
            (attached ? '_MOUNTED' : '_UNMOUNTED') + (document.getElementById('molecule-search')?.disabled ? '_BUSY' : '_IDLE'));
        }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    };
    const retrievedAt = '2026-12-24T00:00:00.000Z';
    const cids = ['702', '6584', '2244', '6334', '180'];
    const byId = id => document.getElementById(id);
    await wait(() => document.readyState === 'complete', 'PAGE_LOAD');
    const orbital = new URL('./dataviewer/orbitals/library.mjs', location.href);
    const [base, fixed, other] = await Promise.all(['', '?cafes-fixed-native-v1', '?unlisted'].map(query =>
      fetch(orbital.href + query, { redirect: 'error', credentials: 'omit' })));
    check(base.status === 200 && fixed.status === 200 && other.status === 404 &&
      base.headers.get('content-type') === fixed.headers.get('content-type') &&
      (await base.text()) === (await fixed.text()), 'ORBITAL_ROUTE');
    // Inspect the document's existing module-map entry without creating a second workbench.
    const entry = document.querySelector('script[type="module"][src$="/owned-workbench/entry.mjs"]');
    check(entry && entry.src === new URL('./apps/web/owned-workbench/entry.mjs', location.href).href, 'ENTRY_IDENTITY');
    if (!byId('pubchem-mmff94-panel')?.querySelector('[data-part="prepare"]')) {
      try { await import(entry.src); }
      catch (error) {
        const location = /\/([a-z0-9-]{1,80}\.m?js):(\d+):\d+/.exec(String(error.stack));
        const reason = ['SyntaxError','TypeError','ReferenceError','RangeError'].includes(error.name) ? error.name : 'OTHER';
        throw Error('ENTRY_FAILURE_' + reason + '_' + (location ? location[1] + '_' + location[2] : 'MODULE_GRAPH'));
      }
      throw Error('ENTRY_INCOMPLETE');
    }
    const root = document.createElement('section');
    const panel = mountPubChemMMFF94(root);
    // The owned build stages exactly one public periodic source. Exercise it with no project.
    const field = name => byId('orbital-source-panel').querySelector('[data-part="' + name + '"]');
    field('list').click();
    await wait(() => field('dataset').options.length && field('cancel').disabled, 'FIELD_LIST');
    check(field('availability-counts').textContent.includes('31 fields matching reader format rules in the pinned baseline library manifest') &&
      field('availability-counts').textContent.includes('1 field asset in this workbench release') &&
      field('availability-counts').textContent.includes('30 fields listed without their bytes') &&
      field('dataset').options.length === 1 &&
      field('selected-availability').textContent.includes('Asset listed in this workbench release') &&
      field('field').options.length === 1, 'FIELD_RELEASE_INVENTORY');
    field('availability').value = 'all'; field('availability').dispatchEvent(new Event('change'));
    check(field('dataset').options.length === 8, 'FIELD_MANIFEST_DATASET_COUNT');
    check(field('dataset').value === 'water-b3lyp-631gstar', 'FIELD_MANIFEST_FIRST_DATASET');
    check(field('field').options.length === 5, 'FIELD_MANIFEST_FIELD_COUNT');
    check(field('selected-availability').textContent.includes('Listed in the pinned baseline manifest and matches reader format rules'),
      'FIELD_MANIFEST_FIELD_STATUS');
    check(field('selected-availability').textContent.includes('bytes are not in this workbench release'),
      'FIELD_MANIFEST_BYTES_STATUS');
    check(field('field-action-status').textContent.includes('No field action is available') &&
      field('field-action-status').textContent.includes('bytes are absent from this release') &&
      !field('field-action-status').textContent.includes('orbital-source.inspect@1'),
      'FIELD_MANIFEST_METHOD_UNAVAILABLE');
    let manifestOnlyFetches = 0;
    const originalFetch = window.fetch;
    window.fetch = (...args) => {
      if (String(args[0]).includes('/orbital-source-assets/')) manifestOnlyFetches++;
      return originalFetch.apply(window, args);
    };
    try {
      field('inspect').click();
      check(field('status').textContent.includes('data is not included in this workbench release') &&
        field('save').disabled && field('sample-panel').hidden &&
        field('cancel').disabled && manifestOnlyFetches === 0, 'FIELD_MANIFEST_INSPECTION_BLOCKED');
    } finally { window.fetch = originalFetch; }
    field('availability').value = 'staged'; field('availability').dispatchEvent(new Event('change'));
    check(field('dataset').options.length === 1 && field('dataset').value === 'materials-cloud-al-neutral' &&
      field('field').options.length === 1 &&
      field('selected-availability').textContent.includes('Asset listed in this workbench release'), 'FIELD_FILTER_RESET');
    field('dataset').value = 'materials-cloud-al-neutral';
    field('dataset').dispatchEvent(new Event('change'));
    check(!field('al-controls').hidden && field('field').value === 'neutral-electron-density', 'FIELD_SELECTION');
    check(field('field-action-status').textContent.includes('orbital-source.inspect@1') &&
      field('field-action-status').textContent.includes('inspect up to 32 stored grid samples') &&
      field('field-method-limits').textContent.includes('does not calculate a band structure') &&
      field('field-method-limits').textContent.includes('compare two layers'),
      'FIELD_METHOD_SCOPE');
    const setGrid = (name, n) => {
      field(name).value = String(n); field(name).dispatchEvent(new Event('input'));
    };
    setGrid('al-i', 47); field('al-patch').click();
    check(!field('indices').value && field('sample-panel').hidden && field('save').disabled, 'FIELD_BOUND');
    setGrid('al-i',46); setGrid('al-j',46); setGrid('al-k',49);
    field('al-patch').click();
    const indices = field('indices').value.split(',').map(Number);
    check(indices.length === 16 && indices[0] === 117349 && indices.at(-1) === 124999 &&
      field('sample-panel').hidden && !field('raw').textContent, 'FIELD_INERT');
    field('inspect').click();
    await wait(() => !field('sample-panel').hidden || field('status').textContent.includes('unavailable'), 'FIELD_LOAD');
    check(!field('sample-panel').hidden && field('sample-scope').textContent.includes('assumed') &&
      field('status').textContent.includes('10.24435/materialscloud:1p-1m') &&
      field('status').textContent.includes('CC BY 4.0'), 'FIELD_ATTRIBUTION');
    const orbitalData = JSON.parse(field('raw').textContent);
    const pointRows = [...field('points').rows].map(row => [...row.cells].map(c => c.textContent));
    check(pointRows.length === 16 && pointRows.every((row, i) => Number(row[0]) === indices[i] &&
      Number(row[5]) === orbitalData.samples[i].value), 'FIELD_OBSERVATIONS');
    byId('title').value = 'Hosted aluminium density layer study';
    byId('create').click();
    await wait(() => /^project:[a-f0-9-]{36} · revision 1 · /.test(byId('project-state').textContent), 'FIELD_PROJECT');
    const sourceProjectId = byId('project-state').textContent.split(' · ')[0];
    setGrid('al-second',49); field('al-compare').click();
    check(!field('indices').value && field('comparison').hidden && field('save').disabled, 'FIELD_DUPLICATE_LAYER');
    setGrid('al-second',17); field('al-compare').click();
    check(field('indices').value.split(',').length === 32 && !field('raw').textContent, 'FIELD_PAIR_INERT');
    field('inspect').click();
    await wait(() => !field('sample-panel').hidden || field('status').textContent.includes('unavailable'), 'FIELD_PAIR');
    const paired = [...field('points').rows].map(row => [...row.cells].map(c => c.textContent));
    const differences = [...field('differences').rows].map(row => [...row.cells].map(c => c.textContent));
    check(!field('comparison').hidden && field('first-layer').textContent === 'k = 49' &&
      field('second-layer').textContent === 'k = 17' && paired.length === 32 && differences.length === 16 &&
      differences.every(([ij,a,b,d], i) => ij === pointRows[i][1].slice(0,-4) &&
        a === pointRows[i][5] && b === paired[16+i][5] && Number(d) === Number(b) - Number(a)) &&
      differences.some(row => Number(row[3]) !== 0), 'FIELD_DIFFERENCES');
    field('save').click();
    await wait(() => field('status').textContent.startsWith('Observation retained in '), 'FIELD_SAVE');
    field('saved').click();
    await wait(() => field('status').textContent === 'Saved observations inspected as untrusted data.', 'FIELD_SAVED_READBACK');
    const savedEvidence = JSON.parse(field('raw').textContent);
    const savedRows = savedEvidence.entries.filter(row => row.status === 'integrity-checked-untrusted');
    check(savedEvidence.authority === 'none' && savedEvidence.executed === false && savedRows.length === 1,
      'FIELD_SAVED_AUTHORITY');
    const savedRecord = savedRows[0].record;
    check(savedRecord.projectId === sourceProjectId && savedRecord.plan.request.indices.length === 32 &&
      savedRecord.observation.samples.length === 32 &&
      savedRecord.plan.request.indices.every((index, i) => index === Number(paired[i][0]) &&
        savedRecord.observation.samples[i].linearIndex === index &&
        savedRecord.observation.samples[i].value === Number(paired[i][5])) &&
      savedRecord.observation.field.quantity === 'electron-density', 'FIELD_SAVED_ORDER');
    const originalRecordSHA256 = savedRecord.sha256;
    field('export').click();
    await wait(() => field('package').value.length > 0 && field('status').textContent === 'Project package exported to text.', 'FIELD_EXPORT');
    const packageText = field('package').value;
    field('reopen').click();
    await wait(() => field('status').textContent === 'Package inspected without execution.', 'FIELD_PACKAGE_INSPECT');
    const packageReadback = JSON.parse(field('raw').textContent);
    const packagedRows = packageReadback.evidence.entries.filter(row => row.status === 'integrity-checked-untrusted');
    check(packageReadback.originalProjectId === sourceProjectId && packageReadback.imported === false &&
      packageReadback.executed === false && packageReadback.authority === 'none' &&
      packagedRows.length === 1 && packagedRows[0].record.sha256 === originalRecordSHA256 &&
      packagedRows[0].record.plan.request.indices.join(',') === savedRecord.plan.request.indices.join(','),
      'FIELD_PACKAGE_IDENTITY');
    const restorePanel = byId('project-restore-panel');
    const restorePart = name => restorePanel.querySelector('[data-part="' + name + '"]');
    restorePart('text').value = packageText;
    restorePart('text').dispatchEvent(new Event('input'));
    restorePart('inspect').click();
    await wait(() => restorePart('status').textContent.startsWith('{') && !restorePart('restore').disabled,
      'FIELD_IMPORT_INSPECT');
    const inspectedImport = JSON.parse(restorePart('status').textContent);
    check(inspectedImport.originalProjectId === sourceProjectId && inspectedImport.executed === false &&
      inspectedImport.replayPerformed === false, 'FIELD_IMPORT_PREFLIGHT');
    restorePart('restore').click();
    await wait(() => restorePart('status').textContent.includes('Committed as a new project; open explicitly'),
      'FIELD_IMPORT_COMMIT');
    const restored = JSON.parse(restorePart('status').textContent);
    check(restored.importedInert === true && restored.executed === false && restored.replayPerformed === false &&
      restored.projectId !== sourceProjectId, 'FIELD_IMPORT_AUTHORITY');
    restorePart('open').click();
    await wait(() => byId('project-state').textContent.startsWith(restored.projectId + ' · '), 'FIELD_IMPORT_OPEN');
    field('saved').click();
    await wait(() => field('status').textContent === 'Saved observations inspected as untrusted data.', 'FIELD_IMPORTED_READBACK');
    const importedEvidence = JSON.parse(field('raw').textContent);
    const importedRows = importedEvidence.entries.filter(row => row.status === 'integrity-checked-untrusted');
    check(importedEvidence.authority === 'none' && importedEvidence.executed === false && importedRows.length === 1 &&
      importedRows[0].record.sha256 === originalRecordSHA256 &&
      importedRows[0].record.plan.request.indices.join(',') === savedRecord.plan.request.indices.join(',') &&
      importedRows[0].record.observation.samples.every((sample, i) => sample.linearIndex === Number(paired[i][0]) &&
        sample.value === Number(paired[i][5])), 'FIELD_IMPORTED_ORDER');
    field('compare-saved').click();
    await wait(() => field('saved-comparison-status').textContent.startsWith('All ordered samples match exactly.') ||
      field('saved-comparison-status').textContent === 'Current installed field is unavailable.',
      'FIELD_CURRENT_READBACK');
    const currentRows = [...field('saved-comparison-rows').rows].map(row => [...row.cells].map(cell => cell.textContent));
    const currentStatus = field('saved-comparison-status').textContent;
    for (const fieldName of ['dataset', 'field', 'units', 'source digest', 'manifest'])
      check(currentStatus.includes(fieldName + ' matches'), 'FIELD_CURRENT_' + fieldName.toUpperCase().replace(/ /g, '_'));
    check(currentRows.length === 32, 'FIELD_CURRENT_COUNT');
    check(currentRows.every((row, i) => Number(row[0]) === Number(paired[i][0]) &&
        Number(row[1]) === Number(paired[i][5]) && Number(row[2]) === Number(paired[i][5]) && row[3] === 'Exact'),
      'FIELD_CURRENT_VALUES');
    field('compare-saved').click();
    check(!field('cancel').disabled, 'FIELD_CURRENT_CANCEL_READY');
    field('cancel').click();
    await new Promise(resolve => setTimeout(resolve, 20));
    check(field('saved-comparison-panel').hidden && field('saved-comparison-table').hidden &&
      !field('saved-comparison-rows').childElementCount, 'FIELD_CURRENT_CANCEL_CLEAR');
    const projectRoundTrip = { saved: true, sampleCount: 32, layerOrder: [49,17],
      indicesOrdered: true, sourceProjectId, restoredProjectId: restored.projectId,
      recordSHA256: originalRecordSHA256, exportInspected: true, importedInert: true,
      executed: false, replayPerformed: false, readbackIntegrityCheckedUntrusted: true,
      currentSourceReinspection: true, exactSamplesMatched: currentRows.length, cancelCleared: true };
    setGrid('al-k', 0);
    check(!field('points').childElementCount && field('comparison').hidden && !field('differences').childElementCount &&
      field('sample-panel').hidden && field('save').disabled &&
      !field('raw').textContent && !field('indices').value, 'FIELD_RESET');
    field('indices').value = '0,1';
    field('indices').dispatchEvent(new Event('input'));
    field('inspect').click();
    await wait(() => field('points').childElementCount === 2 || field('status').textContent.includes('unavailable'), 'FIELD_MANUAL');
    const manual = [...field('points').rows].map(row => [...row.cells].map(c => c.textContent));
    check(manual.length === 2 && manual[1][1] === '0, 0, 1', 'FIELD_ORDER');
    field('indices').dispatchEvent(new Event('input'));
    const part = name => root.querySelector('[data-part="' + name + '"]');
    const cidField = byId('identity-cids'), add = byId('identity-add'), feedback = byId('identity-list-status');
    await wait(() => document.readyState !== 'loading' && !byId('molecule-search').disabled &&
      !!byId('pubchem-mmff94-panel').querySelector('[data-part="prepare"]'), 'PICKER_BOOT');
    const select = async cid => {
      byId('molecule-query').value = cid;
      byId('molecule-query').dispatchEvent(new Event('input'));
      byId('molecule-search').click();
      await wait(() => !add.disabled && byId('molecule-result').options.length > 0, 'PICKER_SEARCH_' + cid);
      byId('molecule-result').value = cid;
      byId('molecule-result').dispatchEvent(new Event('change'));
      check(byId('molecule-result').value === cid, 'PICKER_SELECTION');
    };
    await select(cids[0]);
    add.click(); await wait(() => !add.disabled);
    await select(cids[1]);
    add.click(); await wait(() => !add.disabled);
    const ordered = cids.slice(0,2).join(',');
    check(cidField.value === ordered, 'PICKER_ORDER');
    add.click(); await wait(() => !add.disabled);
    check(cidField.value === ordered && feedback.textContent.includes('already'), 'PICKER_DUPLICATE');
    const edit = value => { cidField.value = value; cidField.dispatchEvent(new Event('input')); };
    edit('702,');
    add.click(); await wait(() => !add.disabled);
    check(cidField.value === '702,' && feedback.textContent.includes('Correct'), 'PICKER_INVALID');
    const full = Array.from({ length: 16 }, (_, i) => String(i + 1)).join(',');
    edit(full);
    add.click(); await wait(() => !add.disabled);
    check(cidField.value === full && feedback.textContent.includes('16 places'), 'PICKER_CAP');
    byId('identity-selected').click();
    await wait(() => !add.disabled);
    check(cidField.value === cids[1] && !byId('identity-raw').value &&
      root.querySelector('[data-part="batch"]').disabled, 'PICKER_INERT');
    edit('');
    const inputs = [jobs[0], jobs[1], null, jobs[2], jobs[3]];
    const records = await Promise.all(cids.map(async (cid, i) => {
      const missing = requestUrl => ({ status: 'unavailable', reason: 'not-attempted', requestUrl, recordedAt: retrievedAt });
      const rawText = JSON.stringify({ PropertyTable: { Properties: [{ CID: cid, SMILES: inputs[i] }] } });
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawText));
      const sha256 = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
      const url = identity.pubchemIdentityPropertyUrl(cid);
      return { cid, sdfAttempts: [], sdf: missing(identity.pubchemIdentitySdfUrl(cid)),
        properties: inputs[i] ? { status: 'captured', url, retrievedAt, sha256, rawText,
          ...identity.propertyProjection(rawText, cid) } : missing(url) };
    }));
    const fixture = { format: identity.pubchemIdentityFormat, limitations: identity.pubchemIdentityLimitations(), cids, records };
    part('solver').value = 'openchemlib-mmff94';
    part('solver').dispatchEvent(new Event('change'));
    panel.setCapture(fixture);
    await wait(() => !part('batch').disabled, 'PANEL_AVAILABLE');
    const Native = window.Worker;
    let started = 0, stopped = 0, dispatched = 0, interrupt, rejectNext = false;
    window.Worker = class extends Native {
      constructor(url, options) {
        super(url, options);
        if (String(url) === path.href) { started++; this.measured = true; }
      }
      postMessage(...args) {
        if (this.measured && rejectNext) {
          rejectNext = false;
          throw new DOMException('Synthetic message failure', 'DataCloneError');
        }
        super.postMessage(...args);
        if (this.measured) {
          dispatched++;
          if (interrupt) queueMicrotask(interrupt);
        }
      }
      terminate() { if (this.measured) stopped++; super.terminate(); }
    };
    try {
      check(!started && !part('batch-rows').children.length, 'INERT_INPUT');
      part('eligibility').click();
      await wait(() => part('eligibility-rows').children.length === 5, 'CHECK_ONLY');
      const readiness = [...part('eligibility-rows').children].map(row => row.textContent);
      check(readiness.every((label, index) => label.startsWith('CID ' + cids[index] + ' · ')) &&
        readiness.filter(text => text.includes('Input ready')).length === 4 &&
        readiness[2].includes('PROVIDER_PROPERTIES_UNAVAILABLE') && !started && !dispatched &&
        !panel.completed() && !part('batch-rows').children.length, 'ELIGIBILITY_ONLY');
      part('eligibility').click();
      part('batch').click();
      await wait(() => part('batch-status').textContent.startsWith('Batch finished.'));
      const rows = [...part('batch-rows').children];
      check(rows.length === 5 && started === 1 && stopped === 1 && dispatched === 4 &&
        !part('eligibility-rows').children.length && !part('eligibility-status').textContent &&
        rows[2].textContent.includes('Excluded') && !rows[2].querySelector('pre') &&
        !panel.completed() && root.querySelector('#mmff94-save').disabled, 'BATCH_ACCOUNTING');
      let checked = 0;
      for (const [index, input] of inputs.entries()) {
        if (!input) continue;
        const record = JSON.parse(rows[index].querySelector('pre').textContent);
        check(record.cid === cids[index] && record.input.smiles === input &&
          record.binding.propertiesSHA256 === records[index].properties.sha256 &&
          record.result.structure.data === baseline[checked].xyz && record.trust === 'caller-unverified',
          'BATCH_BINDING');
        checked++;
      }
      const stale = rows[0].querySelector('button'), use = rows[1].querySelector('button');
      use.click();
      const selected = panel.completed();
      check(selected?.cid === cids[1] && selected.capture === fixture && part('cid').value === cids[1] &&
        selected.result.structure.data === baseline[1].xyz && !part('describe').disabled &&
        !root.querySelector('#mmff94-save').disabled && dispatched === 4 && !rows[2].querySelector('button'), 'BATCH_CHOOSE');
      panel.markSaved(selected); use.click();
      check(root.querySelector('#mmff94-save').disabled && panel.isCurrent(selected), 'BATCH_ALREADY_SAVED');
      stale.click();
      check(!panel.isCurrent(selected) && panel.completed()?.cid === cids[0] && dispatched === 4, 'BATCH_SWITCH');
      interrupt = () => part('stop-batch').click();
      part('batch').click();
      await wait(() => part('batch-status').textContent.startsWith('Batch cancelled.'));
      check(started === 2 && stopped === 2 && dispatched === 5 && !part('batch-rows').querySelector('pre'),
        'BATCH_CANCEL');
      stale.click();
      check(!panel.completed() && root.querySelector('#mmff94-save').disabled, 'BATCH_STALE_SELECTION');
      interrupt = () => panel.setCapture(null);
      part('batch').click();
      await wait(() => stopped === 3);
      check(started === 3 && dispatched === 6 && !part('batch-rows').children.length &&
        !part('batch-status').textContent && part('batch').disabled && !panel.completed(), 'BATCH_STALE');
      interrupt = undefined;
      // Exercise the 16-CID boundary and force a replacement before the next eligible input.
      const extra = Array.from({ length: 11 }, (_, i) => String(990001 + i));
      const absent = extra.map(cid => ({ cid, sdfAttempts: [],
        sdf: { ...records[2].sdf, requestUrl: identity.pubchemIdentitySdfUrl(cid) },
        properties: { ...records[2].properties, requestUrl: identity.pubchemIdentityPropertyUrl(cid) } }));
      panel.setCapture({ ...fixture, cids: cids.concat(extra), records: records.concat(absent) });
      rejectNext = true;
      part('batch').click();
      check(part('prepare').disabled && part('batch').disabled, 'BATCH_OVERLAP');
      await wait(() => part('batch-status').textContent.startsWith('Batch finished.'));
      const bound = [...part('batch-rows').children];
      check(bound.length === 16 && started === 5 && stopped === 5 && dispatched === 9 && !rejectNext &&
        !part('prepare').disabled && bound[0].textContent.includes('failed') &&
        bound.filter(row => row.textContent.includes('Excluded')).length === 12 &&
        bound.filter(row => row.querySelector('pre')).length === 3 &&
        JSON.parse(bound[1].querySelector('pre').textContent).result.structure.data === baseline[1].xyz &&
        bound.every((row, i) => row.textContent.startsWith('CID ' + [...cids, ...extra][i] + ' · ')), 'BATCH_RECOVERY');
      return { synthetic: true, requested: 5, excluded: 1, completed: checked, createdForFirstBatch: 1,
        screening: { requested: 5, ready: 4, missingProperties: 1, workerMessages: 0, staleSuppressed: true },
        ownedEntryMounted: true, fixedModuleParity: true, unknownQueryRejected: true,
        orbital: { pointRows: paired, manual, differences, projectRoundTrip,
          compressedSHA256: orbitalData.field.compressedSHA256, staleCleared: true },
        picker: { ordered: true, duplicateSkipped: true, invalidPreserved: true, cap: 16, replaceSingle: true },
        recovery: { requested: 16, excluded: 12, dispatchFailed: 1, completed: 3, workerReplaced: true },
        staleCleared: true, cancellation: true, totalWorkers: started, terminationCalls: stopped };
    } finally { panel.setCapture(null); window.Worker = Native; }
  }
  window.runMeasuredStudy = async () => {
    const measurementStartedAtMs = performance.now();
    const beforeWorkers = await snapshot('before-workers');
    const cancellation = await group(2, true, true);
    const batches = [];
    const repeatedWarmRounds = [];
    let baseline;
    const slotCounts = [1, 2, 4];
    for (const slots of slotCounts) {
      for (const reuse of [false, true]) {
        const { rounds, created, peak } = await group(slots, reuse);
        check(created === (reuse ? slots : jobs.length), 'WORKER_COUNT');
        for (const [wave, { rows, elapsedMs, held, memory }] of rounds.entries()) {
          baseline ??= rows;
          const differences = rows.map((row, i) => Math.abs(row.energy - baseline[i].energy));
          const maxDifference = Math.max(...differences);
          const sameXYZ = rows.filter((row, i) => row.xyz === baseline[i].xyz).length;
          batches.push({ slots, policy: !reuse ? 'fresh' : wave ? 'reused' : 'pool-start',
            created: wave ? 0 : created, peak, elapsedMs, held, memory, replyMs: rows.map(row => row.replyMs),
            traces: rounds[wave].traces,
            completed: rows.length, maxDifference, sameXYZ, withinTolerance: maxDifference <= 1e-4 });
        }
      }
    }
    // Repeat only reused-worker runs, with slot counts counterbalanced across
    // rounds. Every measurement runs the same ordered eight-job fixture.
    const slotOrders = [[1, 2, 4], [4, 1, 2], [2, 4, 1]];
    for (const [repeat, order] of slotOrders.entries()) {
      for (const [position, slots] of order.entries()) {
        const result = await group(slots, true, false, false, { repeat: repeat + 1, position: position + 1 });
        const warm = result.rounds[1];
        const reference = baseline;
        check(result.created === slots && result.peak === slots &&
          warm.rows.length === reference.length, 'REPEAT_WORKER_COUNT');
        const maxDifference = Math.max(...warm.rows.map((row, i) =>
          Math.abs(row.energy - reference[i].energy)));
        const sameXYZ = warm.rows.filter((row, i) => row.xyz === reference[i].xyz).length;
        check(maxDifference <= 1e-4 && sameXYZ === jobs.length, 'REPEAT_PARITY');
        const poolStart = result.rounds[0];
        const poolStartMaxDifference = Math.max(...poolStart.rows.map((row, i) => Math.abs(row.energy - warm.rows[i].energy)));
        const poolStartSameXYZ = poolStart.rows.filter((row, i) => row.xyz === warm.rows[i].xyz).length;
        repeatedWarmRounds.push({ repeat: repeat + 1, position: position + 1, slots,
          order, created: result.created, peak: result.peak, elapsedMs: warm.elapsedMs,
          poolStartMemory: result.rounds[0].memory, memory: warm.memory,
          replyMs: warm.rows.map(row => row.replyMs), traces: warm.traces, held: warm.held,
          completed: warm.rows.length, maxDifference, sameXYZ, withinTolerance: true,
          poolStart: { elapsedMs: poolStart.elapsedMs, orderIdentity: JSON.stringify(jobs),
            poolStartReplyMs: poolStart.rows.map(row => row.replyMs), warmReplyMs: warm.rows.map(row => row.replyMs),
            traces: poolStart.traces,
            maxEnergyDifference: poolStartMaxDifference, energyTolerance: 1e-4, sameXYZ: poolStartSameXYZ,
            completed: poolStart.rows.length, memory: poolStart.memory ?? null } });
      }
    }
    check(repeatedWarmRounds.length === 9 &&
      slotCounts.every(slots => repeatedWarmRounds.filter(row => row.slots === slots).length === 3),
      'REPEAT_MATRIX');
    const memoryPhaseCapacity = 1 + slotCounts.length * 3 + slotOrders.reduce((sum, order) => sum + 2 * order.length, 0);
    await new Promise(resolve => setTimeout(resolve, 500));
    const afterTermination = await snapshot('after-termination');
    const panel = await checkBatchPanel(baseline);
    const baselineReplyBytes = new TextEncoder().encode(JSON.stringify(
      baseline.map((row, index) => [index, row.energy, row.xyz])));
    const baselineReplyDigest = new Uint8Array(await crypto.subtle.digest('SHA-256', baselineReplyBytes));
    const baselineReplySHA256 = [...baselineReplyDigest].map(value => value.toString(16).padStart(2, '0')).join('');
    const measurementEndedAtMs = performance.now();
    const measurementPhases = { schema: 'mmff94-main-clock-phases@1', clockDomain: 'page-performance.now',
      sessionId, sessionOrdinal: 1, startedAtMs: measurementStartedAtMs, endedAtMs: measurementEndedAtMs,
      elapsedMs: measurementEndedAtMs - measurementStartedAtMs,
      requests: [...batches.flatMap(batch => batch.traces || []), ...repeatedWarmRounds.flatMap(row =>
        [...(row.poolStart.traces || []), ...(row.traces || [])])],
      cancellation: cancellation.measurement ?? null,
      note: 'received/ready/result are main-clock acknowledgment intervals; postMessageCallMs is synchronous call duration only; transfer duration and worker process exit are not observed.' };
    return { cohort: cohort.id, jobs, batches, repeatedWarmRounds, cancellation, beforeWorkers, afterTermination,
      measurementPhases,
      warmCancellationRequests: 28, panel,
      threadsReported: navigator.hardwareConcurrency,
      isolated: crossOriginIsolated, sharedArrayBuffer: typeof SharedArrayBuffer === 'function',
      toleranceKcalMol: 1e-4, measured: batches.length * jobs.length,
      baselineReplySHA256, baselineReplyOrder: baseline.map((_, index) => index),
      processMemorySamplingEnabled: sampleProcessMemory,
      memorySchedule: { cancellationPhases: 1, initialSlotCounts: slotCounts,
        initialPhasesPerSlot: { freshWorker: 1, poolStart: 1, warmCompute: 1 },
        repeatedOrders: slotOrders, phasesPerRepeatedSlot: 2,
        expectedPhases: memoryPhaseCapacity } };
  };
}

function chromeSessionMemory(pid) {
  assert.ok(Number.isSafeInteger(pid) && pid > 1);
  const ids = execFileSync('/usr/bin/ps', ['--sid', String(pid), '-o', 'pid='],
    { timeout: 2000, encoding: 'utf8', maxBuffer: 4096 }).trim().split(/\s+/);
  assert.ok(ids.includes(String(pid)) && ids.length <= 64);
  let pssKiB = 0, sampled = 0;
  for (const id of ids) {
    assert.match(id, /^[1-9]\d{0,8}$/);
    try {
      const status = readFileSync('/proc/' + id + '/smaps_rollup', 'utf8');
      const field = /^Pss:\s+(\d+) kB$/m.exec(status);
      assert.ok(field);
      pssKiB += Number(field[1]);
      sampled++;
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ESRCH') throw error;
    }
  }
  assert.ok(sampled && Number.isSafeInteger(pssKiB) && pssKiB > 0);
  return { pssKiB, sampled, exitedBeforeRead: ids.length - sampled };
}

// Read only the two procfs counters. Keep missing observations out of totals.
// Field presence and state can be reported without copying arbitrary process text.
function processMemoryFields(status) {
  const rss = status.match(/^VmRSS:[^\n]*/gm) ?? [];
  const hwm = status.match(/^VmHWM:[^\n]*/gm) ?? [];
  if (!rss.length && !hwm.length) {
    const zombie = /^State:[ \t]+Z(?:[ \t]|$)/m.test(status);
    return { invalid: zombie ? 'PROC_STATUS_VM_ABSENT_ZOMBIE' : 'PROC_STATUS_VM_ABSENT' };
  }
  if (!rss.length) return { invalid: 'PROC_STATUS_RSS_MISSING' };
  if (!hwm.length) return { invalid: 'PROC_STATUS_HWM_MISSING' };
  if (rss.length !== 1 || hwm.length !== 1) return { invalid: 'PROC_STATUS_VM_DUPLICATE' };
  const counter = line => {
    const field = /^Vm(?:RSS|HWM):[ \t]+(\d+)[ \t]+kB[ \t]*$/.exec(line);
    return field ? Number(field[1]) : null;
  };
  const rssKiB = counter(rss[0]), hwmKiB = counter(hwm[0]);
  if (!Number.isSafeInteger(rssKiB)) return { invalid: 'PROC_STATUS_RSS_INVALID' };
  if (!Number.isSafeInteger(hwmKiB)) return { invalid: 'PROC_STATUS_HWM_INVALID' };
  if (hwmKiB < rssKiB) return { invalid: 'PROC_STATUS_HWM_BELOW_RSS' };
  return { rssKiB, hwmKiB };
}
async function chromeSessionBudgetSample(pid) {
  assert.ok(Number.isSafeInteger(pid) && pid > 1);
  const ids = await new Promise((resolve, reject) => execFile('/usr/bin/ps',
    ['--sid', String(pid), '-o', 'pid='], { timeout: 2000, encoding: 'utf8', maxBuffer: 4096 },
    (error, stdout) => error ? reject(error) : resolve(stdout.trim().split(/\s+/).filter(Boolean))));
  assert.ok(ids.includes(String(pid)) && ids.length <= 64);
  const rows = await Promise.all(ids.map(async id => {
    if (!/^[1-9]\d{0,8}$/.test(id)) return { pid: null, invalid: 'PS_PID_FORMAT' };
    try {
      const [stat, status] = await Promise.all([
        readFile('/proc/' + id + '/stat', 'utf8'), readFile('/proc/' + id + '/status', 'utf8')]);
      const close = stat.lastIndexOf(')');
      if (close <= 0) return { pid: Number(id), invalid: 'PROC_STAT_LAYOUT' };
      const startTicks = stat.slice(close + 1).trim().split(/\s+/)[19];
      if (!/^\d+$/.test(startTicks ?? '')) return { pid: Number(id), invalid: 'PROC_STAT_STARTTIME' };
      const counters = processMemoryFields(status);
      if (counters.invalid) return { pid: Number(id), invalid: counters.invalid };
      return { key: id + ':' + startTicks, pid: Number(id), ...counters };
    } catch (error) {
      return { pid: Number(id), missing: ['ENOENT','ESRCH'].includes(error.code),
        inaccessible: ['EACCES','EPERM'].includes(error.code),
        readError: !['ENOENT','ESRCH','EACCES','EPERM'].includes(error.code),
        code: error.code || 'INVALID_STATUS' };
    }
  }));
  const observed = rows.filter(row => row.key);
  return { atMs: performance.now(), pidsListed: ids.length, processes: observed,
    rssSumKiB: observed.reduce((sum, row) => sum + row.rssKiB, 0),
    hwmSumKiB: observed.reduce((sum, row) => sum + row.hwmKiB, 0),
    vanishedBeforeRead: rows.filter(row => row.missing).length,
    invalidRecords: rows.filter(row => row.invalid).map(row => ({ pid: row.pid, code: row.invalid })),
    inaccessible: rows.filter(row => row.inaccessible).map(row => ({ pid: row.pid, code: row.code })),
    readErrors: rows.filter(row => row.readError).map(row => ({ pid: row.pid, code: row.code })) };
}
function createChromeMemoryBudget(pid) {
  const phases = [], completed = [], checkpoints = [], knownErrors = [];
  let active = null, samplePromise = null, timer = null;
  const failures = new Map();
  function addSample(phase, sample) {
    phase.samples.push(sample);
    const prior = phase.samples.at(-2);
    if (prior) phase.maxGapMs = Math.max(phase.maxGapMs, sample.atMs - prior.atMs);
    for (const item of sample.processes) {
      phase.processes.set(item.key, item);
      if (item.hwmKiB > (phase.hwmMaximums.get(item.key) ?? 0)) phase.hwmMaximums.set(item.key, item.hwmKiB);
    }
    phase.inaccessible += sample.inaccessible.length;
    phase.vanishedBeforeRead += sample.vanishedBeforeRead;
    phase.invalidRecords += sample.invalidRecords.length;
    phase.readErrors += sample.readErrors.length;
    for (const item of sample.inaccessible)
      phase.accessFailureCodes[item.code] = (phase.accessFailureCodes[item.code] || 0) + 1;
    for (const item of sample.invalidRecords)
      phase.invalidRecordCodes[item.code] = (phase.invalidRecordCodes[item.code] || 0) + 1;
    for (const item of sample.readErrors)
      phase.readErrorCodes[item.code] = (phase.readErrorCodes[item.code] || 0) + 1;
  }
  async function sample() {
    if (samplePromise) return samplePromise;
    samplePromise = (async () => {
      try {
        const value = await chromeSessionBudgetSample(pid);
        if (active) addSample(active, value);
      } catch (error) {
        const code = error.code || 'INVALID_SAMPLE';
        failures.set(code, (failures.get(code) || 0) + 1);
        if (active) active.errors.push(code);
        else knownErrors.push(code);
      } finally { samplePromise = null; }
    })();
    return samplePromise;
  }
  // A periodic read may have started before the last worker reply. Drain it
  // first so the final sample enumerates PIDs after the end marker.
  async function sampleBoundary() {
    if (samplePromise) await samplePromise;
    await sample();
  }
  timer = setInterval(() => { if (active) void sample(); }, 20);
  return {
    async begin(label) {
      if (active || !/^(fresh-worker|pool-start|warm-compute)-slots-[124]-wave-[12]$/.test(label))
        return { ok: false, code: 'PHASE_STATE' };
      const phase = { label, samples: [], processes: new Map(), hwmMaximums: new Map(),
        errors: [], inaccessible: 0, accessFailureCodes: {}, vanishedBeforeRead: 0,
        invalidRecords: 0, invalidRecordCodes: {}, readErrors: 0, readErrorCodes: {}, maxGapMs: 0 };
      active = phase;
      phases.push(phase);
      await sample();
      return { ok: true };
    },
    async end(label) {
      if (!active || active.label !== label) return { ok: false, code: 'PHASE_STATE' };
      await sampleBoundary();
      const phase = active;
      active = null;
      const baseline = new Map(phase.samples[0]?.processes.map(row => [row.key, row.hwmKiB]) || []);
      const hwmIncrease = [...phase.hwmMaximums].reduce((sum, [key, value]) =>
        sum + Math.max(0, value - (baseline.get(key) || 0)), 0);
      const rssPeak = phase.samples.reduce((peak, row) => Math.max(peak, row.rssSumKiB), 0);
      const processIncreases = [...phase.hwmMaximums].map(([key, value]) =>
        Math.max(0, value - (baseline.get(key) || 0)));
      const topProcess = [...phase.hwmMaximums].sort((a, b) => b[1] - a[1])[0];
      const output = { label: phase.label, complete: phase.errors.length === 0 &&
          phase.samples.length >= 2 && phase.processes.size > 0 && phase.inaccessible === 0 &&
          phase.vanishedBeforeRead === 0 && phase.invalidRecords === 0 && phase.readErrors === 0,
        sampleCount: phase.samples.length, maxSampleGapMs: Math.round(phase.maxGapMs * 100) / 100,
        invalidProcessRecords: phase.invalidRecords, invalidRecordCodes: phase.invalidRecordCodes,
        processReadErrors: phase.readErrors, processReadErrorCodes: phase.readErrorCodes,
        maxSampledProcessCount: Math.max(0, ...phase.samples.map(row => row.pidsListed)),
        distinctObservedProcessLifetimes: phase.processes.size,
        maxSampledAggregateRssKiB: rssPeak,
        aggregateMethod: 'sum of sampled VmRSS across the session PIDs; parallel reads are not atomic',
        vmHwmAggregation: 'per-process phase increases summed, not simultaneous; shared pages may count more than once',
        rssIncludesSharedPages: true,
        sumObservedProcessVmHwmIncreaseKiB: hwmIncrease,
        maxObservedProcessLifetimeVmHwmKiB: topProcess?.[1] ?? null,
        maxObservedProcessVmHwmIncreaseKiB: processIncreases.length ? Math.max(...processIncreases) : null,
        maxObservedProcessIdentity: topProcess?.[0] ?? null,
        vmHwmIsPerProcessLifetimeHighWater: true,
        vanishedBeforeRead: phase.vanishedBeforeRead, inaccessibleReads: phase.inaccessible,
        accessFailureCodes: phase.accessFailureCodes,
        sampleErrors: phase.errors, childChurnCanOccurBetweenSamples: true,
        simultaneousPeakClaim: false };
      completed.push(output);
      phase.samples.length = 0;
      phase.processes.clear();
      phase.hwmMaximums.clear();
      return { ok: true, phase: output };
    },
    async finishActive() {
      if (!active) return null;
      active.errors.push('MISSING_END_MARKER');
      const result = await this.end(active.label);
      return result.phase || null;
    },
    async checkpoint(label) {
      try {
        const sample = await chromeSessionBudgetSample(pid);
        const retained = [...sample.processes].sort((a, b) => b.hwmKiB - a.hwmKiB).slice(0, 12);
        const checkpoint = { label, atMs: sample.atMs, pidsListed: sample.pidsListed,
          observedProcessLifetimes: retained.map(row => ({ key: row.key, pid: row.pid,
            rssKiB: row.rssKiB, vmHwmKiB: row.hwmKiB })), aggregateSampledRssKiB: sample.rssSumKiB,
          omittedProcessRows: Math.max(0, sample.processes.length - retained.length),
          sumPerProcessLifetimeVmHwmKiB: sample.hwmSumKiB,
          vanishedBeforeRead: sample.vanishedBeforeRead, inaccessible: sample.inaccessible,
          aggregateMethod: 'single checkpoint; parallel reads are not atomic; RSS sums include shared pages' };
        checkpoints.push(checkpoint);
        return checkpoint;
      } catch (error) {
        const code = error.code || 'INVALID_SAMPLE';
        failures.set(code, (failures.get(code) || 0) + 1);
        return { label, complete: false, error: code };
      }
    },
    stop() { clearInterval(timer); },
    get checkpoints() { return checkpoints; },
    summary() { return { phases: phases.length, incompletePhases: completed.filter(item => !item.complete).length,
      checkpoints: checkpoints.length, sampleFailures: Object.fromEntries(failures),
      setupErrors: knownErrors }; }
  };
}

// Installed before application code. Observe the real worker without changing
// its requests or results. Worker lifetime includes startup and computation.
function providerBatchProbe(diversityCohort) {
  const cids = diversityCohort ? ['241','5793','223','5234'] : ['702','8857','2244','6334'];
  const el = id => document.getElementById(id);
  const part = name => document.querySelector('#pubchem-mmff94-panel [data-part="' + name + '"]');
  const check = (test, code) => { if (!test) throw Error(code); };
  async function wait(test, code, limit = 15000) {
    const deadline = performance.now() + limit;
    while (!test()) {
      check(performance.now() < deadline, code);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
  window.runMeasuredStudy = async () => {
    // Fixed public identifiers only. Keep the raw responses inside the browser.
    await wait(() => document.readyState === 'complete' && part('batch') && !el('molecule-search').disabled, 'START');
    part('solver').value = 'openchemlib-mmff94';
    part('solver').dispatchEvent(new Event('change'));
    for (const cid of cids) {
      el('molecule-query').value = cid;
      el('molecule-query').dispatchEvent(new Event('input'));
      el('molecule-search').click();
      await wait(() => el('molecule-result').value === cid && !el('identity-add').disabled, 'SEARCH');
      el('identity-add').click();
      await wait(() => !el('identity-add').disabled, 'APPEND');
    }
    check(el('identity-cids').value === cids.join(',') && !el('identity-raw').value && part('batch').disabled, 'LIST');
    const start = performance.now();
    el('identity-capture').click();
    await wait(() => !!el('identity-raw').value && !part('batch').disabled, 'CAPTURE', 75000);
    const captureMs = Math.round(performance.now() - start);
    const raw = JSON.parse(el('identity-raw').value);
    check(raw.cids.join(',') === cids.join(',') && raw.records.length === 4 && !part('batch-rows').children.length, 'CAPTURE_INERT');
    const { preparePubChemMMFF94Input } = await import('./packages/chains/src/pubchem-mmff94-selection.js');
    const { createPubChemMMFF94Study } = await import('./packages/chains/src/pubchem-mmff94-study.js');
    const prepared = await Promise.all(cids.map(cid => preparePubChemMMFF94Input(raw, cid, true)));
    part('eligibility').click();
    await wait(() => part('eligibility-rows').childElementCount === cids.length, 'SCREEN_INPUT');
    const screening = [...part('eligibility-rows').children].map(row => row.textContent);
    check(screening.every((label, index) => label.startsWith('CID ' + cids[index] + ' · ') &&
      label.includes(prepared[index].status === 'input-ready' ? 'Input ready' : prepared[index].reason)) &&
      !part('batch-rows').childElementCount && part('run').disabled, 'SCREEN_BINDING');
    const runStart = performance.now();
    part('batch').click();
    await wait(() => !part('batch').disabled && part('batch-status').textContent.startsWith('Batch finished.'), 'COMPLETE', 125000);
    const elapsedMs = Math.round(performance.now() - runStart);
    const rows = [...part('batch-rows').children];
    check(rows.length === cids.length && document.getElementById('mmff94-save').disabled, 'NO_SAVE');
    const outcomes = [];
    for (const [index, cid] of cids.entries()) {
      const record = raw.records[index], row = rows[index], selection = prepared[index];
      const item = { cid, sdf: record.sdf.status === 'captured', matchedProperties: record.properties.cidCheck === 'matched',
        reportedCharge: Number.isSafeInteger(selection.identityHints?.charge) ? selection.identityHints.charge : null,
        multipleComponents: selection.identityHints?.componentSeparator ?? null,
        dimension: selection.identityHints?.sdfDimension ?? null,
        scientificAdmission: false,
        eligible: selection.status === 'input-ready' };
      if (item.multipleComponents) check(screening[index].includes('multiple SMILES components'), 'COMPONENT_WARNING');
      if (item.reportedCharge) check(screening[index].includes('reported charge ' + item.reportedCharge), 'CHARGE_WARNING');
      check(['reported charge ', 'multiple SMILES components', 'SDF dimension unknown', 'charge unknown'].every(
        warning => !screening[index].includes(warning) || row.textContent.includes(warning)), 'RESULT_WARNING');
      item.screeningHintsPreserved = true;
      check(record.cid === cid && row.textContent.startsWith('CID ' + cid + ' · '), 'ROW_ORDER');
      const details = row.querySelector('pre');
      if (!item.eligible) {
        check(!details && row.textContent.includes('Excluded') && row.textContent.includes(selection.reason), 'EXCLUSION');
        item.outcome = 'excluded';
        item.reason = selection.reason;
      } else if (!details) {
        check(row.textContent.includes('failed') || row.textContent.includes('Timed out'), 'UNFINISHED');
        item.outcome = 'failed';
        item.reason = row.textContent.includes('Timed out') ? 'SOLVER_TIMEOUT' : 'SOLVER_OR_RESULT_REJECTED';
      } else {
        const shown = JSON.parse(details.textContent);
        const study = await createPubChemMMFF94Study(raw, cid, selection.input, shown.result);
        check(shown.cid === cid && shown.input.smiles === selection.input.smiles &&
          Object.entries(study.binding).every(([key, digest]) => shown.binding[key] === digest), 'BINDING');
        item.outcome = 'converged';
        item.inputSHA256 = study.binding.inputSHA256;
        item.resultSHA256 = study.binding.resultSHA256;
      }
      outcomes.push(item);
    }
    const selectedIndex = outcomes.findIndex(item => item.outcome === 'converged');
    let persisted = false, retention = null;
    if (selectedIndex >= 0) {
      const chosen = outcomes[selectedIndex];
      const button = rows[selectedIndex].querySelector('button');
      check(button && !button.disabled, 'STUDY_BUTTON');
      button.click();
      check(part('cid').value === chosen.cid && !el('mmff94-save').disabled, 'STUDY_SELECTION');
      el('title').value = 'Hosted selected batch study';
      el('create').click();
      await wait(() => el('project-state').textContent.startsWith('project:') && !el('mmff94-save').disabled, 'CREATE');
      el('mmff94-save').click();
      await wait(() => el('status').textContent.startsWith('MMFF94 study retained · durable'), 'SAVE');
      el('mmff94-list').click();
      await wait(() => el('mmff94-saved-select').options.length === 1 && !el('mmff94-show').disabled, 'LIST_SAVED');
      el('mmff94-show').click();
      await wait(() => el('mmff94-saved-data').textContent.startsWith('{'), 'READBACK');
      const inspected = JSON.parse(el('mmff94-saved-data').textContent);
      check(inspected.cid === chosen.cid && inspected.executed === false &&
        inspected.binding.inputSHA256 === chosen.inputSHA256 &&
        inspected.binding.resultSHA256 === chosen.resultSHA256 &&
        inspected.binding.propertiesSHA256 === raw.records[selectedIndex].properties.sha256, 'SAVED_PARITY');
      const projectId = el('project-id').value;
      check(/^project:[0-9a-f-]{36}$/.test(projectId), 'PROJECT_ID');
      part('indices').value = '0,1';
      part('indices').dispatchEvent(new Event('input'));
      part('describe').click();
      await wait(() => part('descriptor-status').textContent === 'Generated-point descriptor completed.', 'DESCRIPTOR');
      const descriptor = JSON.parse(part('descriptor-result').textContent);
      check(descriptor.cid === chosen.cid && descriptor.studySHA256 === inspected.sha256 &&
        descriptor.indices.join(',') === '0,1', 'DESCRIPTOR_SOURCE');
      el('mmff94-save-descriptor').click();
      await wait(() => el('status').textContent.startsWith('MMFF94 descriptor retained · durable'), 'SAVE_DESCRIPTOR');
      retention = { projectId, cid: chosen.cid, studySHA256: inspected.sha256,
        geometrySHA256: descriptor.geometrySHA256, inputSHA256: chosen.inputSHA256,
        resultSHA256: chosen.resultSHA256, propertiesSHA256: inspected.binding.propertiesSHA256 };
      persisted = true;
    }
    el('identity-cids').dispatchEvent(new Event('input'));
    check(!part('batch-rows').children.length && part('batch').disabled && !el('identity-raw').value, 'CLEAR');
    return { captureMs, elapsedMs, outcomes, requested: cids.length,
      eligible: outcomes.filter(item => item.eligible).length,
      converged: outcomes.filter(item => item.outcome === 'converged').length,
      excluded: outcomes.filter(item => item.outcome === 'excluded').length,
      failed: outcomes.filter(item => item.outcome === 'failed').length,
      independentlyValidated: 0, rawBodiesPublished: false, saved: persisted,
      savedCid: persisted ? outcomes[selectedIndex].cid : null, retention, inertReadback: persisted, scientificQualification: false };
  };
  window.inspectRetainedBatch = async retained => {
    await wait(() => document.readyState === 'complete' && part('batch') && el('project-state').textContent === 'No project open.', 'NEW_DOCUMENT');
    check(!el('identity-raw').value && !part('batch-rows').childElementCount && part('run').disabled, 'INERT_RELOAD');
    el('project-id').value = retained.projectId;
    el('open').click();
    await wait(() => el('project-state').textContent.startsWith(retained.projectId) && !el('mmff94-list').disabled, 'REOPEN');
    const inspect = async (prefix, selectId, dataId) => {
      el(prefix + '-list').click();
      await wait(() => el(selectId).options.length === 1 && !el(prefix + '-show').disabled, 'COUNT');
      el(prefix + '-show').click();
      await wait(() => el(dataId).textContent.startsWith('{') && !el(prefix + '-show').disabled, 'INSPECT');
      return JSON.parse(el(dataId).textContent);
    };
    const saved = await inspect('mmff94', 'mmff94-saved-select', 'mmff94-saved-data');
    const child = await inspect('mmff94-descriptor', 'mmff94-descriptor-select', 'mmff94-descriptor-data');
    check(saved.executed === false && child.executed === false && saved.cid === retained.cid &&
      saved.sha256 === retained.studySHA256 && child.studySHA256 === retained.studySHA256 &&
      child.indices.join(',') === '0,1' && child.geometrySHA256 === retained.geometrySHA256 &&
      saved.binding.inputSHA256 === retained.inputSHA256 && saved.binding.resultSHA256 === retained.resultSHA256 &&
      saved.binding.propertiesSHA256 === retained.propertiesSHA256 && !part('batch-rows').childElementCount &&
      part('result').textContent === 'No result.' && part('describe').disabled, 'RESTORED_PARITY');
    el('mmff94-export').click();
    await wait(() => el('mmff94-package').value && !el('mmff94-inspect-package').disabled, 'EXPORT');
    const packageText = el('mmff94-package').value;
    const size = new TextEncoder().encode(packageText).byteLength;
    check(size > 0 && size <= 2097152, 'PACKAGE_LIMIT');
    el('mmff94-inspect-package').click();
    await wait(() => el('mmff94-package-status').textContent.startsWith('{') && !el('mmff94-inspect-package').disabled, 'PACKAGE');
    const preview = JSON.parse(el('mmff94-package-status').textContent);
    check(preview.disclosure.inventory === 'unknown' && preview.disclosure.completeness !== 'complete' &&
      preview.disclosure.revisions >= 3 && preview.disclosure.records === 2 && preview.studies[0].capturedCount === 4 &&
      preview.disclosure.content.some(row => row.id === 'entry:native-project' && row.availability === 'included') &&
      preview.disclosure.content.some(row => row.id === 'entry:events' && row.availability === 'unavailable') &&
      !preview.disclosure.redistributionAssessed && preview.authority === 'none' && preview.imported === false &&
      !JSON.stringify(preview).includes('PropertyTable') && !JSON.stringify(preview).includes('rawText'), 'DISCLOSURE');
    check(preview.projectId === retained.projectId && preview.executed === false &&
      preview.studies.length === 1 && preview.descriptors.length === 1 &&
      preview.studies[0].cid === saved.cid && preview.studies[0].sha256 === saved.sha256 &&
      preview.descriptors[0].studySHA256 === saved.sha256 && preview.descriptors[0].sha256 === child.sha256 &&
      /^[a-f0-9]{64}$/.test(preview.packageSHA256), 'PACKAGE_BINDING');
    const packages = await import('./apps/web/owned-workbench/pubchem-mmff94-project.js');
    const restored = await packages.inspectPubChemMMFF94ProjectPackage(packageText);
    const original = restored.studies.entries[0].record, descriptor = restored.descriptors.entries[0].record;
    check(restored.executed === false && restored.packageSHA256 === preview.packageSHA256 &&
      original.capture.cids.length === cids.length && original.capture.cids.every((cid, i) => cid === cids[i]) &&
      original.binding.inputSHA256 === retained.inputSHA256 && original.binding.resultSHA256 === retained.resultSHA256 &&
      descriptor.geometrySHA256 === retained.geometrySHA256 && descriptor.indices.join(',') === '0,1', 'PACKAGE_SOURCE');
    const changed = packageText.replace(child.sha256, (child.sha256[0] === '0' ? '1' : '0') + child.sha256.slice(1));
    check(changed !== packageText, 'CHANGE_DIGEST');
    let rejected = false;
    try { await packages.inspectPubChemMMFF94ProjectPackage(changed); }
    catch { rejected = true; }
    check(rejected && el('mmff94-package').value === packageText && !part('batch-rows').childElementCount &&
      part('result').textContent === 'No result.' && part('run').disabled, 'PACKAGE_TAMPER');
    el('mmff94-export').click();
    el('mmff94-package').value = 'Private replacement';
    el('mmff94-package').dispatchEvent(new Event('input'));
    await wait(() => !el('mmff94-export').disabled, 'EDIT');
    check(el('mmff94-package').value === 'Private replacement' && !el('mmff94-package-status').textContent.includes(preview.packageSHA256), 'DRAFT');
    el('mmff94-package').value = '';
    el('mmff94-package').dispatchEvent(new Event('input'));
    check(el('mmff94-package-status').textContent === 'No package inspected.', 'CLEAR_INSPECTION');
    const recalculate = el('mmff94-recompute'), stop = el('mmff94-stop-recompute'), output = el('mmff94-comparison');
    // The export action can refresh the project view. Bind the latest selection explicitly.
    const shownAgain = await inspect('mmff94', 'mmff94-saved-select', 'mmff94-saved-data');
    check(shownAgain.sha256 === saved.sha256 && shownAgain.executed === false && !recalculate.disabled &&
      stop.disabled && output.textContent.includes('CID ' + saved.cid + ' '), 'FRESH_INERT');
    recalculate.click(); stop.click();
    await wait(() => output.textContent === 'Recalculation cancelled.' && !recalculate.disabled, 'FRESH_CANCEL');
    recalculate.click();
    await wait(() => output.textContent.startsWith('{') && !recalculate.disabled, 'FRESH_RESULT', 35000);
    const comparison = JSON.parse(output.textContent);
    check(comparison.cid === retained.cid && comparison.originalStudySHA256 === retained.studySHA256 &&
      comparison.originalResultSHA256 === retained.resultSHA256 && comparison.methodMatches && comparison.labelsMatch &&
      comparison.originalRuntimeVerified === false && comparison.independentValidation === false &&
      comparison.saved === false && comparison.providerRequested === false &&
      comparison.energyDeltaKcalMol <= 1e-4 && Number.isFinite(comparison.energyDeltaKcalMol) &&
      comparison.coordinateDeltaAngstrom <= 2e-6 && Number.isFinite(comparison.coordinateDeltaAngstrom) &&
      ['exact-result-identity','engineering-tolerance'].includes(comparison.grade), 'FRESH_COMPARE');
    recalculate.click();
    el('mmff94-saved-select').dispatchEvent(new Event('change'));
    await new Promise(resolve => setTimeout(resolve, 120));
    check(recalculate.disabled && stop.disabled && !output.textContent.includes('grade') &&
      part('result').textContent === 'No result.' && part('run').disabled, 'FRESH_STALE');
    return { cid: saved.cid, studySHA256: saved.sha256, descriptorSHA256: child.sha256,
      packageSHA256: preview.packageSHA256, bytes: size, sourceRecords: 4, corruptedCopyRejected: rejected,
      completeness: preview.disclosure.completeness, inventory: preview.disclosure.inventory,
      explicitCurrentBuild: comparison, cancelledBeforeSolve: true, staleComparisonSuppressed: true,
      revisions: preview.disclosure.revisions, editedDraftPreserved: true, staleInspectionCleared: true,
      geometrySHA256: child.geometrySHA256, indices: child.indices, studies: 1, descriptors: 1, executed: false };
  };
}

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
let server, browser, socket, exited, memoryBudget;
try {
  const manifest = join(temp, 'solver.json');
  writeFileSync(manifest, JSON.stringify({ schema: 1, packages: [spec] }));
  assert.equal((await stageSolverPackages(process.cwd(), manifest)).packages.length, 1);
  const built = buildOwnedWorkbench(join(temp, 'build'));
  const host = createOwnedWorkbenchServer(join(temp, 'build'), built.manifestSHA256); server = host.server;
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const chrome = '/opt/google/chrome/google-chrome';
  const version = execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim();
  const matrix = process.env.WORKER_MATRIX === 'true';
  const workerCohortName = process.env.WORKER_COHORT || 'original';
  assert.ok(['original', 'retained-variety'].includes(workerCohortName), 'WORKER_COHORT');
  const providerBatch = process.env.PROVIDER_BATCH === 'true';
  const diversityCohort = process.env.DIVERSITY_COHORT === 'true';
  const sampleProcessMemory = process.env.SAMPLE_PROCESS_MEMORY === 'true';
  assert.ok(['true', 'false'].includes(process.env.SAMPLE_PROCESS_MEMORY), 'SAMPLE_PROCESS_MEMORY');
  assert.ok(!diversityCohort || providerBatch, 'DIVERSITY_REQUIRES_PROVIDER_BATCH');
  assert.ok(!(matrix && providerBatch), 'ONE_MODE');
  browser = spawn(chrome, ['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-gpu',
    '--disable-background-networking','--disable-extensions','--enable-precise-memory-info','--remote-debugging-port=0',
    '--user-data-dir=' + join(temp, 'chrome'), 'about:blank'], { detached: matrix, stdio: ['ignore','ignore','pipe'] });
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
  memoryBudget = matrix && sampleProcessMemory ? createChromeMemoryBudget(browser.pid) : null;
  let samples = 0;
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const key = ++id, timer = setTimeout(() => { pending.delete(key); reject(Error('CDP_TIMEOUT')); }, 150000);
    pending.set(key, { resolve, reject, timer }); socket.send(JSON.stringify({ id: key, method, params }));
  });
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (matrix && message.method === 'Runtime.bindingCalled' && message.params.name === 'measureSession' &&
        samples < 8) {
      samples++;
      let sample = null;
      try { sample = chromeSessionMemory(browser.pid); }
      catch (error) { console.log('SESSION_SAMPLE_ERROR=' + (error.code || 'INVALID_SAMPLE')); }
      void (memoryBudget ? memoryBudget.checkpoint(String(message.params.payload)) : Promise.resolve(null)).then(hostMemory => {
        const enriched = sample ? { ...sample, hostMemory } : null;
        return send('Runtime.evaluate', { contextId: message.params.executionContextId,
          expression: 'window.finishSample(' + JSON.stringify(enriched) + ')' });
      }).catch(() => {});
      return;
    }
    if (matrix && message.method === 'Runtime.bindingCalled' && message.params.name === 'measureMemoryPhase') {
      const [action, ...parts] = String(message.params.payload).split(':');
      const label = parts.join(':');
      void (async () => {
        let outcome;
        try { outcome = action === 'begin' ? await memoryBudget.begin(label) :
          action === 'end' ? await memoryBudget.end(label) : { ok: false, code: 'ACTION' }; }
        catch (error) { outcome = { ok: false, code: error.code || 'SAMPLE' }; }
        if (action === 'end') console.log('MMFF94_MEMORY_PHASE=' + JSON.stringify(outcome.phase || outcome));
        await send('Runtime.evaluate', { contextId: message.params.executionContextId,
          expression: 'window.finishMemoryPhase(' + JSON.stringify(outcome) + ')' });
      })().catch(() => {});
      return;
    }
    const waiter = pending.get(message.id); if (!waiter) return;
    pending.delete(message.id); clearTimeout(waiter.timer);
    if (message.error) waiter.reject(Error(message.error.message)); else waiter.resolve(message.result);
  };
  await send('Page.enable');
  if (matrix) {
    await send('Runtime.enable');
    await send('Runtime.addBinding', { name: 'measureSession' });
    await send('Runtime.addBinding', { name: 'measureMemoryPhase' });
  }
  const probe = providerBatch ? providerBatchProbe : matrix ? workerMatrixProbe : browserProbe;
  const workerCohort = workerCohortName === 'retained-variety'
    ? (() => {
      const fixturePath = 'tests/fixtures/openchemlib-mmff94-variety-contract.json';
      const fixtureBytes = readFileSync(fixturePath);
      const fixture = JSON.parse(fixtureBytes.toString('utf8'));
      assert.equal(fixture.schema, 'crystaldeveloper.openchemlib-mmff94-variety-contract.v2');
      const selected = fixture.cases.filter(row => ['ocl-methane', 'ocl-ethane', 'ocl-cyclopropane', 'ocl-benzene'].includes(row.id));
      assert.equal(selected.length, 4);
      assert.deepEqual(selected.map(row => row.id), ['ocl-methane', 'ocl-ethane', 'ocl-cyclopropane', 'ocl-benzene']);
      assert.ok(selected.every(row => row.input.maxIterations === 1000 && (row.input.forceFieldTable ?? 'MMFF94') === 'MMFF94'));
      return { id: 'retained-openchemlib-variety-v2', fixturePath,
        caseIds: selected.map(row => row.id),
        fixtureSHA256: createHash('sha256').update(fixtureBytes).digest('hex'),
        jobs: [...selected.map(row => row.input.smiles), ...selected.map(row => row.input.smiles)] };
    })()
    : { id: 'original-20261224-eight-job-order', fixturePath: null, fixtureSHA256: null,
      caseIds: null,
      jobs: ['CCO', 'CC(=O)OC', 'CCC', 'CC(C)=O', 'CCC', 'CC(C)=O', 'CCO', 'CC(=O)OC'] };
  assert.equal(workerCohort.jobs.length, 8);
  assert.ok(!(workerCohortName !== 'original' && !matrix), 'COHORT_REQUIRES_WORKER_MATRIX');
  const probeArgs = providerBatch ? [diversityCohort] : matrix ? [workerCohort, sampleProcessMemory, process.env.GITHUB_RUN_ID] : [];
  const probeSource = matrix ? 'window.__measureMMFF94WorkerRequest=(' + measureMMFF94WorkerRequest.toString() + ');' : '';
  await send('Page.addScriptToEvaluateOnNewDocument', { source: probeSource + '(' + probe.toString() + ')(' + probeArgs.map(value => JSON.stringify(value)).join(',') + ')' });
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
  if (providerBatch && observed.exceptionDetails) {
    const code = /^Error: (START|SEARCH|APPEND|LIST|CAPTURE|CAPTURE_INERT|COMPLETE|NO_SAVE|ROW_ORDER|EXCLUSION|UNFINISHED|BINDING|CLEAR|STUDY_BUTTON|STUDY_SELECTION|CREATE|SAVE|LIST_SAVED|READBACK|SAVED_PARITY)\n/.exec(
      observed.exceptionDetails.exception?.description || '');
    throw Error('PROVIDER_BATCH_' + (code?.[1] || 'UNEXPECTED'));
  }
  assert.ok(!observed.exceptionDetails, 'PERFORMANCE_UI_' + (observed.exceptionDetails?.exception?.description?.split('\n')[0] || ''));
  const report = observed.result.value;
  if (providerBatch) {
    assert.equal(report.requested, 4);
    assert.equal(report.converged + report.failed + report.excluded, 4);
    assert.deepEqual(report.outcomes.map(row => row.cid), diversityCohort ?
      ['241','5793','223','5234'] : ['702','8857','2244','6334']);
    assert.equal(report.eligible, report.converged + report.failed);
    assert.ok(report.outcomes.every(row => row.scientificAdmission === false &&
      (row.outcome === 'converged' || typeof row.reason === 'string')));
    report.cohort = diversityCohort ? 'aromatic-stereo-ion-mixture' : 'retained-four';
    if (report.saved) {
      const { retention } = report;
      delete report.retention;
      assert.match(retention.projectId, /^project:[a-f0-9-]{36}$/);
      await send('Page.reload', { ignoreCache: true });
      let restored;
      for (let i = 0; i < 100 && !restored; i++) {
        try {
          const state = await send('Runtime.evaluate', { expression:
            'typeof window.inspectRetainedBatch === "function" && document.readyState === "complete" && !document.getElementById("identity-raw")?.value && !!document.querySelector("#pubchem-mmff94-panel [data-part=batch]")',
            returnByValue: true });
          restored = state.result.value === true;
        } catch { /* Page reload replaces the original execution context. */ }
        if (!restored) await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.ok(restored, 'RELOADED_DOCUMENT');
      const read = await send('Runtime.evaluate', { expression: 'window.inspectRetainedBatch(' + JSON.stringify(retention) + ')',
        awaitPromise: true, returnByValue: true });
      if (read.exceptionDetails) {
        const code = /^Error: (NEW_DOCUMENT|INERT_RELOAD|REOPEN|COUNT|INSPECT|RESTORED_PARITY|EXPORT|PACKAGE_LIMIT|PACKAGE|PACKAGE_BINDING|PACKAGE_SOURCE|CHANGE_DIGEST|PACKAGE_TAMPER|DISCLOSURE|EDIT|DRAFT|CLEAR_INSPECTION|FRESH_INERT|FRESH_CANCEL|FRESH_RESULT|FRESH_COMPARE|FRESH_STALE)\n/.exec(
          read.exceptionDetails.exception?.description || '');
        throw Error('REOPEN_BATCH_STUDY_' + (code?.[1] || 'UNEXPECTED'));
      }
      report.reopened = read.result.value;
      assert.equal(report.reopened.studySHA256, retention.studySHA256);
      assert.equal(report.reopened.executed, false);
      assert.equal(report.reopened.corruptedCopyRejected, true);
      assert.equal(report.reopened.explicitCurrentBuild.originalRuntimeVerified, false);
    }
    console.log('MMFF94_PROVIDER_BATCH=' + JSON.stringify({ sourceCommit: process.env.EXPECTED_SHA,
      runId: process.env.GITHUB_RUN_ID, browser: version, buildSHA256: built.manifestSHA256, ...report }));
    assert.ok(report.converged > 0, 'NO_PROVIDER_RESULT');
    assert.ok(report.saved && report.inertReadback, 'STUDY_NOT_RETAINED');
  } else if (matrix) {
    report.memoryBudget = memoryBudget ? { summary: memoryBudget.summary(), checkpoints: memoryBudget.checkpoints,
      units: 'Linux procfs kB (KiB)',
      observer: { requestedCadenceMs: 20, enabled: true, maximumSessionPidsPerSample: 64, checkpointCount: 8,
        maximumCheckpointProcessRows: 12, maximumMemoryPhases: report.memorySchedule.expectedPhases,
        resultJsonMaximumBytes: 1048576 },
      interpretation: 'Per-process VmHWM lifetime high-water and sampled aggregate VmRSS are separate observations. Neither is an allocation trace or a simultaneous true peak. Process churn between sample requests, non-atomic parallel PID reads, permissions, shared pages, and unobserved exits limit completeness. Sampling overhead is unmeasured and may affect timings. No Chrome or worker memory quota is configured by this probe.' } :
      { summary: { phases: 0, incompletePhases: 0, checkpoints: 0, sampleFailures: {}, setupErrors: [] },
        checkpoints: [],
        observer: { requestedCadenceMs: 20, enabled: false, maximumSessionPidsPerSample: 64,
          maximumCheckpointProcessRows: 12, maximumMemoryPhases: report.memorySchedule.expectedPhases,
          resultJsonMaximumBytes: 1048576 } };
    report.memoryPhaseCoverage = qualifyMMFF94MemoryPhases(report,
      process.env.GITHUB_RUN_ID + '.' + process.env.GITHUB_RUN_ATTEMPT);
    const observation = report.panel.orbital;
    const cube = readFileSync('electronic-pipeline/fixtures/baseline-728871/data/materials-cloud-al-neutral/neutral-density.cube.gz');
    assert.equal(createHash('sha256').update(cube).digest('hex'), observation.compressedSHA256);
    const plain = gunzipSync(cube, { maxOutputLength: 2000000 });
    const lines = plain.toString('utf8').split(/\r?\n/);
    const row = i => lines[i].trim().split(/\s+/).map(Number);
    const [n, ...origin] = row(2), axes = [row(3), row(4), row(5)];
    assert.ok(n >= 0 && n <= 256 && Number.isInteger(n));
    assert.deepEqual(axes.map(values => values[0]), [50,50,50]);
    const numbers = lines.slice(6 + n).join(' ').trim().split(/\s+/);
    assert.equal(numbers.length, 125000);
    for (const [index, cells] of [...observation.pointRows, ...observation.manual].entries()) {
      const ijk = index < 32 ? [46 + Math.floor(index % 16 / 4), 46 + index % 4, index < 16 ? 49 : 17] : [0,0,index - 32];
      const linear = ijk[0] * 2500 + ijk[1] * 50 + ijk[2];
      const coords = origin.map((value, axis) => (value + axes.reduce((total, vector, dim) =>
        total + vector[axis + 1] * ijk[dim], 0)) * 0.529177210903);
      assert.equal(Number(cells[0]), linear);
      assert.equal(cells[1], ijk.join(', '));
      assert.ok(coords.every((v, j) => Math.abs(v - Number(cells[j + 2])) <= 0.00000051));
      assert.equal(Number(cells[5]), Math.fround(Number(numbers[linear])));
    }
    assert.equal(observation.differences.length, 16);
    assert.equal(observation.projectRoundTrip.sampleCount, 32);
    assert.deepEqual(observation.projectRoundTrip.layerOrder, [49,17]);
    assert.equal(observation.projectRoundTrip.indicesOrdered, true);
    assert.equal(observation.projectRoundTrip.importedInert, true);
    assert.equal(observation.projectRoundTrip.executed, false);
    assert.equal(observation.projectRoundTrip.replayPerformed, false);
    assert.equal(observation.projectRoundTrip.readbackIntegrityCheckedUntrusted, true);
    assert.equal(observation.projectRoundTrip.currentSourceReinspection, true);
    assert.equal(observation.projectRoundTrip.exactSamplesMatched, 32);
    for (const [i, cells] of observation.differences.entries()) {
      const base = (46 + Math.floor(i / 4)) * 2500 + (46 + i % 4) * 50;
      const first = Math.fround(Number(numbers[base + 49])), second = Math.fround(Number(numbers[base + 17]));
      assert.deepEqual(cells.slice(1).map(Number), [first, second, second - first]);
    }
    report.panel.orbital = { samplesChecked: 34, layers: [49,17], differencesChecked: 16, lastIndex: 124999,
      projectRoundTrip: observation.projectRoundTrip, staleCleared: observation.staleCleared,
      sourceSHA256: observation.compressedSHA256, componentToleranceAngstrom: 0.00000051,
      scalarParity: 'Float32', unknownScalarQualification: true };
    assert.equal(report.measured, 72);
    assert.match(report.baselineReplySHA256, /^[a-f0-9]{64}$/);
    assert.deepEqual(report.baselineReplyOrder, [0,1,2,3,4,5,6,7]);
    if (workerCohortName === 'retained-variety') {
      assert.equal(report.cohort, 'retained-openchemlib-variety-v2');
      assert.equal(report.jobs.join('|'), ['C','CC','C1CC1','c1ccccc1','C','CC','C1CC1','c1ccccc1'].join('|'));
      const originalUnique = new Set(['CCO', 'CC(=O)OC', 'CCC', 'CC(C)=O']);
      const varietyUnique = [...new Set(report.jobs)];
      report.workload = { fixturePath: workerCohort.fixturePath, fixtureSHA256: workerCohort.fixtureSHA256,
        caseIds: workerCohort.caseIds, uniqueSmiles: varietyUnique,
        overlapWithOriginalUniqueSmiles: varietyUnique.filter(smiles => originalUnique.has(smiles)),
        originalUniqueCount: originalUnique.size, retainedUniqueCount: varietyUnique.length };
      assert.equal(report.workload.overlapWithOriginalUniqueSmiles.length, 0);
    }
    assert.equal(report.jobs.length, 8);
    assert.equal(report.repeatedWarmRounds.length * report.jobs.length, 72);
    assert.equal(report.panel.completed, 4);
    assert.equal(report.panel.terminationCalls, 5);
    assert.equal(report.panel.recovery.completed, 3);
    assert.equal(samples, 8);
    assert.equal(report.warmCancellationRequests, 28);
    assert.equal(report.batches.filter(batch => batch.held?.pssKiB > 0).length, 6);
    assert.equal(report.batches.length, 9);
    assert.equal(report.repeatedWarmRounds.length, 9);
    assert.equal(report.memoryBudget.summary.phases,
      sampleProcessMemory ? report.memorySchedule.expectedPhases : 0);
    assert.equal(report.memoryPhaseCoverage.accounted, report.memorySchedule.expectedPhases, 'MEMORY_PHASE_ACCOUNTING');
    assert.equal(report.memoryPhaseCoverage.identityUnique, true, 'MEMORY_PHASE_IDENTITY');
    assert.equal(report.memoryPhaseCoverage.orderValid, true, 'MEMORY_PHASE_ORDER');
    assert.equal(report.memoryPhaseCoverage.scheduleValid, true, 'MEMORY_PHASE_SCHEDULE');
    assert.equal(report.memoryPhaseCoverage.labelsValid, true, 'MEMORY_PHASE_LABEL');
    assert.equal(report.memoryPhaseCoverage.phaseCounterValid, true, 'MEMORY_PHASE_COUNTER');
    assert.equal(report.memoryPhaseCoverage.idleProbes.valid, true, 'MEMORY_IDLE_PROBES');
    assert.equal(report.memoryPhaseCoverage.counts.missing, 0, 'MEMORY_PHASE_MISSING');
    assert.equal(report.memoryPhaseCoverage.counts['observer-off'], sampleProcessMemory ? 0 : report.memorySchedule.expectedPhases, 'MEMORY_OBSERVER_STATUS');
    assert.equal(report.memoryPhaseCoverage.accountingComplete, true, 'MEMORY_PHASE_ACCOUNTING_INCOMPLETE');
    assert.equal(report.memoryBudget.summary.checkpoints, sampleProcessMemory ? 8 : 0);
    assert.equal(report.processMemorySamplingEnabled, sampleProcessMemory);
    assert.deepEqual(sampleProcessMemory ? report.memoryBudget.checkpoints.map(row => row.label).filter((label, index, all) =>
      index === 0 || label !== all[index - 1]) : [],
    sampleProcessMemory ? ['before-workers', 'pool-held', 'after-termination'] : []);
    assert.equal(report.cancellation.memory.label, 'pool-start-slots-2-wave-1');
    for (const [i, order] of [[1, 2, 4], [4, 1, 2], [2, 4, 1]].entries()) {
      const rounds = report.repeatedWarmRounds.filter(round => round.repeat === i + 1);
      assert.deepEqual(rounds.map(round => round.slots), order);
      for (const [position, round] of rounds.entries()) {
        assert.deepEqual(round.order, order);
        assert.equal(round.position, position + 1);
      }
    }
    assert.equal(report.cancellation.terminated, 2);
    assert.ok(report.batches.every(batch => batch.completed === 8 && Number.isFinite(batch.elapsedMs) && batch.elapsedMs > 0));
    assert.ok(report.repeatedWarmRounds.every(round => round.completed === 8 &&
      Number.isFinite(round.elapsedMs) && round.elapsedMs > 0 && round.withinTolerance &&
      round.sameXYZ === 8 && round.peak === round.slots));
    const workerResult = { sourceCommit: process.env.EXPECTED_SHA, runId: process.env.GITHUB_RUN_ID,
      browser: version, buildSHA256: built.manifestSHA256, ...report, scientificQualification: false,
      scope: 'Hosted loopback. The initial nine settings preserve the first 72 observations. Nine additional reused-worker batches repeat the same ordered jobs three times per slot count in position-balanced 1,2,4 / 4,1,2 / 2,4,1 rounds. Each reported interval covers dispatch through all worker replies and includes JavaScript scheduling. Phase memory records per-process lifetime VmHWM, phase-local increases and sampled aggregate VmRSS with process identity and observation gaps; non-atomic parallel status reads, shared pages and child churn prevent a true simultaneous peak or allocation claim. Idle-barrier PSS remains a separate measure. Sampling overhead is unmeasured and may affect timings. No enforced worker memory budget, device, deployment or scientific-accuracy claim.' };
    const workerResultJson = JSON.stringify(workerResult);
    assert.ok(Buffer.byteLength(workerResultJson, 'utf8') <= report.memoryBudget.observer.resultJsonMaximumBytes, 'WORKER_RESULT_CAP');
    console.log('MMFF94_WORKERS=' + workerResultJson);
    assert.ok(report.batches.every(batch => batch.withinTolerance), 'ENERGY_PARITY');
  } else {
  assert.equal(report.cid, '8857'); assert.equal(report.denominators.completed, 2);
  assert.ok(Number.isFinite(report.energyDifference));
  console.log('MMFF94_PERFORMANCE=' + JSON.stringify({ sourceCommit: process.env.EXPECTED_SHA, browser: version,
    buildSHA256: built.manifestSHA256, buildFiles: built.files, node: process.version, ...report,
    limits: { workbenchTimeoutMs: 30000, maxIterations: 1000, adapterInputMaxSmilesCharacters: 4000,
      adapterMaxIterations: 4000, maxHeavyAtoms: 60, maxExplicitAtoms: 300,
      workerProcessMemoryLimit: 'not set by adapter; host limit unmeasured' },
    scope: 'GitHub hosted headless Chrome, loopback emitted workbench. First and same-page repeat each construct a worker; provider search/capture separately timed. Display includes two animation frames. Worker lifetime includes startup and computation; engine initialization not isolated. JS heap is sampled page heap, not peak or process memory. Main-document ResourceTiming excludes worker-internal fetches; JSON bytes are serialized payload estimates, not network transfer. No physical validation or device/Pages qualification.',
    rawBodiesPublished: false, scientificQualification: false, publicDeployment: false }));
  }
} finally {
  if (memoryBudget) {
    const unfinished = await memoryBudget.finishActive();
    if (unfinished) console.log('MMFF94_MEMORY_PHASE=' + JSON.stringify(unfinished));
    memoryBudget.stop();
  }
  socket?.close(); if (browser) browser.kill(); if (exited) await exited;
  if (server) await new Promise(resolve => server.close(resolve));
  assert.equal(dirname(resolve(temp)), resolve(process.env.RUNNER_TEMP));
  // A renderer can finish its last profile write after the Chrome parent has exited.
  // Retry transient directory races only within this run's checked temporary root.
  rmSync(temp, { recursive: true, force: true, maxRetries: 4, retryDelay: 125 });
}
