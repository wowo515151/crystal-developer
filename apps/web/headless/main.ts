import { nativeR1Options } from '../src/ui-profile.ts';
import { parseConsoleJSON, consoleResponseText } from '../src/console-json.ts';
import type { AutomationResponse } from '../../headless/src/automation.ts';
import type { WorkbenchSession } from '../../headless/src/workbench-session.ts';

const status = document.getElementById('status');
const fields = document.getElementById('command-fields');
const request = document.getElementById('request');
const response = document.getElementById('response');
const form = document.getElementById('commands');
const close = document.getElementById('close');
const copy = document.getElementById('copy');
if (!(status instanceof HTMLElement) || !(fields instanceof HTMLFieldSetElement)
  || !(request instanceof HTMLTextAreaElement) || !(response instanceof HTMLTextAreaElement)
  || !(form instanceof HTMLFormElement) || !(close instanceof HTMLButtonElement)
  || !(copy instanceof HTMLButtonElement)) throw new Error('Headless controls are unavailable.');
const controls = { status, fields, request, response, form, close, copy };

const startup = new AbortController();
let session: WorkbenchSession | undefined;
let uninstall: (() => void) | undefined;
let closing = false;
let pending = false;
let closeTask: Promise<void> | undefined;
function state(value: 'starting' | 'unavailable' | 'ready' | 'closing' | 'closed' | 'failed', message: string): void {
  document.documentElement.dataset.headlessState = value;
  controls.status.textContent = message;
}
async function initialize(): Promise<void> {
  state('starting', 'Opening the native headless session…');
  const native = nativeR1Options();
  if (!native) {
    state('unavailable', 'Headless execution is unavailable in this build. The native R1 build flag is disabled.');
    return;
  }
  // No session/science/compiler/runtime module is imported on the disabled path.
  const [{ createWorkbenchSession }, { installAutomation }] = await Promise.all([
    import('../../headless/src/workbench-session.ts'), import('../../headless/src/automation.ts'),
  ]);
  if (closing) return;
  const value = await createWorkbenchSession({ mode: 'headless', profile: 'r1', r1: native, signal: startup.signal });
  if (closing) { await value.dispose(); return; }
  session = value;
  uninstall = installAutomation(window, value);
  controls.fields.disabled = false;
  state('ready', 'Ready. No study has run. Use the documented local JSON commands or window.crystalDeveloper.');
}
const initialized = initialize().catch(async () => {
  await session?.dispose().catch(() => {});
  session = undefined;
  if (!closing) state('failed', 'The native headless session could not start. No study was submitted.');
});
async function dispose(): Promise<void> {
  if (closeTask) return closeTask;
  closing = true;
  startup.abort();
  uninstall?.();
  controls.fields.disabled = true;
  state('closing', 'Closing owned workers and storage…');
  return closeTask = (async () => {
    await initialized;
    uninstall?.();
    await session?.dispose();
    session = undefined;
    state('closed', 'Session closed. Owned workers and storage have been drained.');
  })();
}
controls.form.addEventListener('submit', event => {
  event.preventDefault();
  if (closing || pending) return;
  const api = window.crystalDeveloper;
  if (!api) return;
  pending = true;
  void (async () => {
    let result: AutomationResponse;
    try { result = await api.dispatch(parseConsoleJSON(controls.request.value)); }
    catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
      result = { protocolVersion: 1, requestId: 'invalid-request', ok: false,
        error: { code: code === 'RESOURCE_LIMIT' || code === 'SERIALIZATION_INVALID' ? code : 'INVALID_REQUEST',
          message: 'The request could not be processed. Use the documented bounded JSON command.', diagnostics: [] } };
    }
    controls.response.value = consoleResponseText(result);
  })().catch(() => {
    controls.response.value = '{"protocolVersion":1,"requestId":"invalid-request","ok":false,"error":{"code":"INTERNAL_ERROR","message":"The bounded response could not be displayed.","diagnostics":[]}}';
  }).finally(() => { pending = false; });
});
controls.close.addEventListener('click', () => { void dispose().catch(() => state('failed', 'Session cleanup could not finish.')); });
controls.copy.addEventListener('click', () => {
  void navigator.clipboard.writeText(controls.response.value).catch(() => {
    controls.response.focus(); controls.response.select();
    state('ready', 'Clipboard access is unavailable. The response is selected for manual copy.');
  });
});
window.addEventListener('pagehide', () => { void dispose().catch(() => {}); }, { once: true });
