import { executeGpuJsMatmulChain, gpuJsMatmulAvailability, gpuJsMatmulCapacitySnapshot } from '../../../packages/chains/src/gpujs-matmul-study.ts';
import { exportGpuJsMatmulProject, inspectGpuJsMatmulProject, exportGpuJsMatmulResearchPackage,
  reopenGpuJsMatmulResearchPackage } from '../../../packages/chains/src/gpujs-matmul-project.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { canonical } from '../../../packages/imports/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';

const kind = 'gpujs-workbench-observation@1';
const check = value => { if (!value) throw Error('GPU study evidence or project changed.'); };
const hash = value => sha256Text(canonical(value));

export function gpuJsWorkbenchCapacityView(snapshot, runningRequests) {
  const usable = Math.max(0, snapshot.available);
  const prefix = usable < snapshot.capacity || snapshot.closed ? 'Degraded capacity: ' : 'Capacity: ';
  const held = snapshot.held ? ` · ${snapshot.held} slot held after stop request` : '';
  const queued = snapshot.queued ? ` · ${snapshot.queued} queued` : '';
  return Object.freeze({ text: `${prefix}${usable} of ${snapshot.capacity} slots usable${held}${queued}.`,
    runDisabled: runningRequests > 0 });
}

/** Inspect the current page on demand. Keep this independent of saved experiments. */
export function mountBrowserComputeCheck(root, signal, env = globalThis) {
  const button = root.querySelector('[data-part="check-compute"]');
  const output = root.querySelector('[data-part="compute-report"]');
  let pending = false;
  button.addEventListener('click', async () => {
    if (pending || signal.aborted) return;
    pending = true;
    button.disabled = true;
    output.textContent = 'Checking this page…';
    let timer, cancel;
    try {
      const secure = env.isSecureContext === true;
      const isolated = env.crossOriginIsolated === true;
      const worker = typeof env.Worker === 'function';
      const sharing = typeof env.SharedArrayBuffer === 'function';
      let memory = 'Use a serial WebAssembly build for this page.';
      if (isolated && sharing && worker && typeof env.WebAssembly?.Memory === 'function') {
        try {
          const page = new env.WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
          if (page.buffer instanceof env.SharedArrayBuffer && page.buffer.byteLength === 65536)
            memory = 'One shared 64 KiB WebAssembly page allocated. Threaded builds still need a worker test.';
        } catch { memory = 'Shared allocation failed. Use a serial WebAssembly build.'; }
      }
      let gpu = 'WebGPU unavailable in this context.';
      if (secure) {
        try {
          const api = env.navigator?.gpu;
          if (typeof api?.requestAdapter === 'function') {
            const timeout = Symbol();
            const deadline = new Promise(resolve => {
              cancel = () => resolve(timeout);
              signal.addEventListener('abort', cancel, { once: true });
              timer = setTimeout(cancel, 3000);
            });
            const adapter = await Promise.race([api.requestAdapter({ powerPreference: 'low-power' }), deadline]);
            if (signal.aborted) return;
            if (adapter === timeout) gpu = 'Adapter check timed out. Availability is unknown.';
            else if (!adapter) gpu = 'The browser returned no WebGPU adapter.';
            else {
              const info = adapter.info;
              const identity = ['vendor', 'architecture', 'device', 'description']
                .map(key => typeof info?.[key] === 'string' ? info[key] : '').join(' ').trim().toLowerCase();
              const fallback = info?.isFallbackAdapter ?? adapter.isFallbackAdapter;
              const intel = /\bintel\b|0x8086/u.test(identity);
              const conflictingVendor = /nvidia|geforce|\brtx\b|\bamd\b|advanced micro devices|apple|qualcomm|\barm\b|imagination|swiftshader|llvmpipe|lavapipe|software|\bwarp\b/u.test(identity);
              gpu = intel && !conflictingVendor && fallback === false
                ? 'Low-power preference returned a reported Intel non-fallback adapter. The preference is advisory; this report does not establish hardware speed or qualification.'
                : 'Intel GPU unavailable or unverified: the browser did not report a clearly identified Intel non-fallback adapter. No RTX or software fallback is accepted for this trial.';
            }
          }
        } catch { gpu = 'Intel GPU unavailable or unverified: the low-power adapter check failed or returned unsupported identity metadata. No RTX or software fallback is accepted for this trial.'; }
      }
      if (signal.aborted) return;
      output.textContent = [
        'Secure context: ' + secure + ' · cross-origin isolation: ' + isolated,
        'Worker API: ' + worker + ' · SharedArrayBuffer: ' + sharing,
        memory, gpu, 'Select a study to check its own runtime and numerical requirements.'
      ].join('\n');
    } catch {
      if (!signal.aborted) output.textContent = 'The browser restricted this feature check.';
    } finally {
      clearTimeout(timer);
      if (cancel) signal.removeEventListener('abort', cancel);
      pending = false;
      if (!signal.aborted) button.disabled = false;
    }
  }, { signal });
}

/** Saved observations remain untrusted even when their bindings validate. */
export async function readGpuJsWorkbenchEvidence(records) {
  inspectJson(records, { maxBytes:8388608, maxDepth:40, maxNodes:200000 });
  const selected = records.filter(row => row && typeof row === 'object' && row.kind === kind);
  check(selected.length <= 32);
  const entries = [];
  for (const row of selected) {
    try {
      check(Object.keys(row).sort().join(',') === 'baseRevision,kind,project,projectId,sha256,trust' &&
        row.trust === 'caller-unverified' && typeof row.projectId === 'string' &&
        /^[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,199}$/.test(row.projectId) && Number.isSafeInteger(row.baseRevision) && row.baseRevision >= 1);
      const { sha256, ...body } = row;
      check(sha256 === await hash(body));
      const opened = await inspectGpuJsMatmulProject(row.project);
      entries.push({ status:'integrity-checked-untrusted', sha256, project:row.project, result:opened.result });
    } catch { entries.push({ status:'invalid' }); }
  }
  return entries;
}

export async function saveGpuJsWorkbenchEvidence(session, result, id, revision, selected) {
  const current = () => selected() && session.state.project.id === id && session.state.project.revision === revision;
  check(current());
  const project = await exportGpuJsMatmulProject(result);
  const existing = await readGpuJsWorkbenchEvidence(session.document.authoredRecords);
  check(existing.length < 32 && current());
  const body = { kind, trust:'caller-unverified', projectId:id, baseRevision:revision, project };
  const record = { ...body, sha256:await hash(body) };
  check(current());
  const saved = await session.appendAuthoredRecords(revision, [record]);
  return { revision:saved.state.project.revision, accepted:saved.accepted };
}

/** User actions alone issue GPU work. Package and saved-project inspection are inert. */
export function mountGpuJsWorkbench(container, { save, list, changed }) {
  const root = document.createElement('section');
  root.setAttribute('data-gpujs-workbench', ''); root.setAttribute('data-independent-chain-view', '');
  root.innerHTML = `<h2>Bounded GPU matrix product</h2>
    <p>Dimensionless square matrices, size 2–8, entries within ±16. The worker requests a low-power Intel adapter and refuses non-Intel, software, fallback, or ambiguous adapters. The low-power hint is advisory, and reported adapter identity is not hardware qualification. RTX cards remain available for your other work.</p>
    <details>
      <summary>Browser support for workers and graphics</summary>
      <p>Check the current page for worker support, shared memory and a clearly reported Intel non-fallback WebGPU adapter using a low-power preference. The check stays in this tab and does not run a study. The preference is advisory, and adapter classification alone cannot establish hardware speed or numerical accuracy.</p>
      <button data-part="check-compute" type="button">Check browser features</button>
      <pre data-part="compute-report" role="status" aria-live="polite"></pre>
    </details>
    <label>Matrix input JSON <textarea data-part="input" rows="5" maxlength="16384" spellcheck="false"></textarea></label>
    <button data-part="run" type="button">Run GPU product</button>
    <button data-part="cancel" type="button" disabled>Cancel</button>
    <button data-part="save" type="button" disabled>Save outcome to open project</button>
    <p data-part="status" role="status" aria-live="polite"></p>
    <p data-part="capacity" role="status" aria-live="polite"></p>
    <pre data-part="result">No result retained.</pre>
    <fieldset><legend>Saved and portable evidence</legend>
      <button data-part="list" type="button">Inspect saved outcomes</button>
      <label>Saved outcome <select data-part="selection" disabled></select></label>
      <button data-part="open" type="button" disabled>Open selected outcome</button>
      <label>Research package JSON <textarea data-part="package" rows="6" maxlength="2097152" spellcheck="false"></textarea></label>
      <button data-part="export" type="button" disabled>Show package text</button>
      <button data-part="inspect" type="button">Inspect package without execution</button>
    </fieldset>`;
  container.replaceChildren(root);
  const el = part => root.querySelector(`[data-part="${part}"]`);
  const listeners = new AbortController();
  mountBrowserComputeCheck(root, listeners.signal);
  const on = (part, event, handler) => el(part).addEventListener(event, handler, { signal:listeners.signal });
  let generation = 0, controller = null, result = null, origin = null, saved = [], working = false,
    runningRequests = 0, disposed = false;
  const capacityTimers = new Set();
  const current = token => !disposed && token === generation;
  const status = (state, text) => { el('status').dataset.state = state; el('status').textContent = text; };
  const capacity = () => {
    el('capacity').textContent = gpuJsWorkbenchCapacityView(gpuJsMatmulCapacitySnapshot(), runningRequests).text;
  };
  const controls = () => {
    const available = gpuJsMatmulAvailability().available;
    const view = gpuJsWorkbenchCapacityView(gpuJsMatmulCapacitySnapshot(), runningRequests);
    el('run').disabled = working || view.runDisabled || !available; el('cancel').disabled = !controller;
    el('save').disabled = working || !result || origin !== 'live';
    el('export').disabled = working || !result;
    el('list').disabled = working; el('inspect').disabled = working;
    el('selection').disabled = working || !saved.length; el('open').disabled = working || !saved.length;
  };
  const show = (value, source) => {
    result = value; origin = source;
    el('result').textContent = JSON.stringify({ trust: source === 'live' ? 'live-browser-result' : 'integrity-checked-untrusted',
      definition:value.definition, inputs:value.inputs, definitionSHA256:value.definitionSHA256,
      inputsSHA256:value.inputsSHA256, outcomes:value.outputs }, null, 2);
  };
  const invalidate = () => {
    ++generation; controller?.abort(); controller = null; working = false; result = null; origin = null;
    el('result').textContent = 'Prior result cleared.'; capacity(); controls();
  };
  el('input').value = '{"a":[[1,2],[3,4]],"b":[[5,6],[7,8]]}';
  status(gpuJsMatmulAvailability().available ? 'ready' : 'unavailable',
    gpuJsMatmulAvailability().available ? 'Ready. The worker checks the adapter when run.' : 'Browser WebGPU API unavailable.');
  capacity();
  controls();
  on('input','input', () => { invalidate(); status('stale', 'Input changed. Prior result is no longer current.'); });
  on('run','click', async () => {
    if (working) return;
    invalidate(); const token = generation, abort = new AbortController(); controller = abort; working = true; runningRequests++; controls();
    const capacityTimer = setInterval(capacity, 100);
    capacityTimers.add(capacityTimer);
    status('running', 'Running bounded GPU product.');
    try {
      const text = el('input').value; check(text.length <= 16384 && new TextEncoder().encode(text).length <= 16384);
      const value = await executeGpuJsMatmulChain(JSON.parse(text), abort.signal);
      if (!current(token)) return;
      show(value, 'live');
      const node = value.outputs[0];
      status(node.status, node.status === 'succeeded' ? 'Typed GPU product retained.' : 'Outcome: ' + node.status + ' · ' + (node.code ?? 'unavailable'));
    } catch { if (current(token)) status('invalid', 'Input or execution rejected.'); }
    finally {
      clearInterval(capacityTimer); capacityTimers.delete(capacityTimer); capacity(); runningRequests--;
      if (current(token)) { controller = null; working = false; }
      if (!disposed) controls();
    }
  });
  on('cancel','click', () => { controller?.abort(); capacity(); status('cancelling', 'Cancellation requested; any unacknowledged worker still holds its slot.'); });
  on('save','click', async () => {
    if (working || !result || origin !== 'live') return;
    const token = generation, value = result; working = true; controls();
    try {
      const saved = await save(value, () => current(token));
      if (current(token)) { changed?.(); status('saved', 'Outcome saved to project revision ' + saved.revision + ' · ' + saved.accepted); }
    } catch { if (current(token)) status('save-unavailable', 'Open an unchanged project before saving.'); }
    finally { if (current(token)) { working = false; controls(); } }
  });
  on('list','click', async () => {
    const token = ++generation; working = true; controls();
    try {
      const rows = await list(); if (!current(token)) return;
      saved = rows.filter(row => row.status === 'integrity-checked-untrusted');
      el('selection').replaceChildren();
      saved.forEach((row, i) => { const option = document.createElement('option'); option.value = String(i);
        option.textContent = row.result.outputs[0].status + ' · ' + row.sha256; el('selection').append(option); });
      status('listed', saved.length + ' validated untrusted outcomes · ' + (rows.length - saved.length) + ' invalid.');
    } catch { if (current(token)) status('save-unavailable', 'Open a project to inspect saved outcomes.'); }
    finally { if (current(token)) { working = false; controls(); } }
  });
  on('open','click', () => {
    const row = saved[Number(el('selection').value)]; if (!row) return;
    ++generation; show(row.result, 'saved'); controls(); status('opened', 'Saved outcome inspected without execution.');
  });
  on('export','click', async () => {
    if (working || !result) return;
    const token = ++generation, value = result; working = true; controls();
    try {
      const project = await exportGpuJsMatmulProject(value), bundle = await exportGpuJsMatmulResearchPackage(project);
      if (current(token)) { el('package').value = bundle.text; status('exported', 'Package text ready. Dependencies remain explicit.'); }
    } catch { if (current(token)) status('package-invalid', 'Package export rejected.'); }
    finally { if (current(token)) { working = false; controls(); } }
  });
  on('package','input', () => { if (working && !controller) { ++generation; working = false; controls(); status('stale', 'Package text changed.'); } });
  on('inspect','click', async () => {
    if (working) return;
    invalidate(); const token = generation; working = true; controls(); status('inspecting', 'Inspecting inert package.');
    try {
      const opened = await reopenGpuJsMatmulResearchPackage(el('package').value);
      if (current(token)) { show(opened.result, 'imported'); status('opened', 'Package checked as untrusted. No GPU work was started.'); }
    } catch { if (current(token)) status('package-invalid', 'Package rejected.'); }
    finally { if (current(token)) { working = false; controls(); } }
  });
  return { projectChanged() { saved = []; el('selection').replaceChildren();
      if (origin === 'saved') { invalidate(); status('stale', 'Project changed. Inspect saved outcomes again.'); }
      controls(); },
    dispose() { disposed = true; ++generation; controller?.abort(); listeners.abort();
      for (const timer of capacityTimers) clearInterval(timer); capacityTimers.clear(); } };
}
