import { createWorkbenchNativeCommandConsole } from '../../headless/src/workbench-native-command-console.ts';
import { ConsoleJSONError, consoleResponseText, parseConsoleJSON } from '../src/console-json.ts';
import { mountExactReplayConsole } from './exact.mjs';

const methods = ['getCapabilities','getApiReference','runSyntheticThermal','inspectSyntheticThermalProject','runChainF','inspectChainFProject'];
let nextFeedbackId = 0;

/** Local text controls for the fixed native study interface. */
export function mountNativeCommandConsole(root, catalogues, exactCommand) {
  root.innerHTML = `<h2>Native study command console</h2>
    <p>Run a declared synthetic thermal or route-cost study, or inspect its saved result. Commands are JSON data.
    Synthetic results do not establish measured performance.</p>
    <label>Command template <select data-part="template">
      <option value="">Choose a template</option>
      <option value="getCapabilities">Discover capabilities</option>
      <option value="getApiReference">Read command reference</option>
      <option value="runSyntheticThermal">Run synthetic thermal study</option>
      <option value="inspectSyntheticThermalProject">Inspect retained thermal project</option>
      <option value="runChainF">Run synthetic route-cost study</option>
      <option value="inspectChainFProject">Inspect retained route-cost project</option>
    </select></label>
    <label>JSON request <textarea data-part="request" rows="8" spellcheck="false"></textarea></label>
    <span data-part="request-error"></span>
    <button data-part="check" disabled>Check command structure</button>
    <button data-part="run" disabled>Run command</button>
    <button data-part="cancel" disabled>Cancel pending command</button>
    <p data-part="status" role="status">Preparing local study interface.</p>
    <label>JSON response <textarea data-part="response" rows="10" readonly spellcheck="false"></textarea></label>
    <p data-part="freshness">No response yet.</p>`;
  const el = name => root.querySelector('[data-part="' + name + '"]');
  let host, generation = 0, pending = null, lastProject = '', disposed = false;
  const listeners = new AbortController();
  const on = (name, event, handler) => el(name).addEventListener(event, handler, { signal: listeners.signal });
  let feedbackId;
  do { feedbackId = 'console-request-error-' + (++nextFeedbackId); } while (root.ownerDocument.getElementById(feedbackId));
  el('request-error').id = feedbackId; el('request').setAttribute('aria-describedby', feedbackId);
  function clearFeedback() { el('request').removeAttribute('aria-invalid'); el('request-error').textContent = ''; }
  function requestFeedback(error) {
    const message = error instanceof ConsoleJSONError ? error.message
      : error?.code === 'VALIDATION_FAILED' ? 'Check the command method, fields and argument types.' : null;
    if (!message) return;
    el('request-error').textContent = message; el('request').setAttribute('aria-invalid', 'true'); el('request').focus();
  }
  function validateRequest() {
    try {
      const request = parseConsoleJSON(el('request').value);
      host.validate(request); return request;
    } catch (error) { requestFeedback(error); throw error; }
  }
  const command = (method, args = {}) => ({ protocolVersion: 1, requestId: 'console:' + crypto.randomUUID(), method, arguments: args });
  const template = method => command(method, method === 'getApiReference' ? { section: 'host' }
    : method === 'runSyntheticThermal' ? { case: 'reference' }
    : method === 'runChainF' ? { studyId: 'synthetic:reference:pellet-a', unknowns: [] }
    : method === 'inspectSyntheticThermalProject' || method === 'inspectChainFProject' ? { project: lastProject || 'Replace with returned project text' } : {});
  const status = text => { el('status').textContent = text; };
  function invalidate() {
    generation++; pending?.abort(); pending = null;
    el('cancel').disabled = true; el('check').disabled = !host; el('run').disabled = !host;
    if (el('response').value) el('freshness').textContent = 'Response belongs to an earlier request.';
  }
  el('request').value = JSON.stringify(template('getCapabilities'), null, 2);
  on('request', 'input', () => { clearFeedback(); invalidate(); status('Request changed. Check or run explicitly.'); });
  on('template', 'change', () => {
    const method = el('template').value;
    if (!methods.includes(method)) return;
    clearFeedback(); invalidate(); el('request').value = JSON.stringify(template(method), null, 2);
    el('template').value = ''; status('Template prepared. Check or run explicitly.');
  });
  function errorResponse(error) {
    const code = error instanceof ConsoleJSONError ? error.code
      : ['VALIDATION_FAILED','UNAVAILABLE','CANCELLED','RESOURCE_LIMIT'].includes(error?.code) ? error.code : 'INTERNAL_ERROR';
    return { protocolVersion: 1, requestId: 'invalid-request', ok: false,
      error: { code, message: error instanceof ConsoleJSONError ? error.message : 'The local command was rejected.', diagnostics: [] } };
  }
  function show(response) {
    try { el('response').value = consoleResponseText(response); }
    catch { el('response').value = JSON.stringify(errorResponse({ code: 'RESOURCE_LIMIT' }), null, 2); }
    el('freshness').textContent = 'Response for the current request.';
  }
  on('check', 'click', () => {
    clearFeedback();
    try { validateRequest(); status('Command structure is valid. No study was run.'); }
    catch (error) { show(errorResponse(error)); status('Command structure rejected.'); }
  });
  on('run', 'click', async () => {
    clearFeedback();
    const token = ++generation; pending?.abort(); pending = new AbortController();
    el('run').disabled = true; el('check').disabled = true; el('cancel').disabled = false; status('Running local command.');
    try {
      const request = validateRequest();
      const response = await host.dispatch(request, pending.signal);
      if (disposed || token !== generation) return;
      if (response.ok && ['runSyntheticThermal','runChainF'].includes(response.method) && typeof response.value?.project === 'string') lastProject = response.value.project;
      show(response); status(response.ok ? 'Command completed.' : 'Command rejected.');
    } catch (error) {
      if (!disposed && token === generation) { show(errorResponse(error)); status('Command rejected.'); }
    } finally {
      if (!disposed && token === generation) { pending = null; el('run').disabled = false; el('check').disabled = false; el('cancel').disabled = true; }
    }
  });
  on('cancel', 'click', () => { invalidate(); status('Pending command cancelled.'); });
  void createWorkbenchNativeCommandConsole(catalogues).then(value => {
    if (disposed) return; host = value; el('check').disabled = false; el('run').disabled = false; status('Native study commands are ready.');
  }).catch(() => { if (!disposed) status('Native study interface is unavailable.'); });
  const exactRoot = exactCommand ? root.ownerDocument.createElement('section') : null;
  if (exactRoot) root.append(exactRoot);
  const disposeExact = exactRoot ? mountExactReplayConsole(exactRoot, exactCommand) : null;
  return () => { if (disposed) return; disposed = true; disposeExact?.(); listeners.abort(); host = null; invalidate(); };
}
