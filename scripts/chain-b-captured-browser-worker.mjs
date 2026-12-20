// Hosted provisioning places this fixed first-party entry beside the pinned runtime.
import { createCapturedChainBStudyHost, snapshotCapturedChainBRequest, capturedChainBRuntimeIdentity } from '../../packages/chains/src/chain-b-study.js';

async function digest(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2,'0')).join('');
}
const initialized = (async () => {
  const read = async (name, limit) => {
    const response = await fetch(new URL(name, import.meta.url), { cache:'no-store', redirect:'error', credentials:'same-origin' });
    if (!response.ok) throw Error('Runtime unavailable.');
    const reader = response.body?.getReader();
    if (!reader) throw Error('Runtime stream unavailable.');
    const chunks = []; let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        size += value.byteLength;
        if (size > limit) { await reader.cancel(); throw Error('Runtime size exceeded.'); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return bytes;
  };
  const [moduleBytes, resources] = await Promise.all([read('./openchemlib.js', 16777216), read('./resources.json', 16777216)]);
  if (await digest(moduleBytes) !== capturedChainBRuntimeIdentity.moduleSHA256 ||
      await digest(resources) !== capturedChainBRuntimeIdentity.resourcesSHA256) throw Error('Runtime identity mismatch.');
  const resourceURL = new URL('./resources.json', import.meta.url).href;
  globalThis.fetch = async input => {
    if (String(input) !== resourceURL) throw Error('Runtime resource access denied.');
    return new Response(resources, { headers:{ 'content-type':'application/json' } });
  };
  const OCL = await import('./openchemlib.js');
  await OCL.Resources.registerFromUrl(resourceURL);
  return createCapturedChainBStudyHost(OCL, capturedChainBRuntimeIdentity);
})();
initialized.catch(() => {});
let active = null;
self.addEventListener('message', async ({ data }) => {
  const id = data?.id;
  if (data?.type === 'cancel' && Number.isSafeInteger(id) && id > 0 && Object.keys(data).length === 2) {
    if (active?.id === id) active.controller.abort();
    return;
  }
  if (data?.type !== 'run' || !Number.isSafeInteger(id) || id < 1 || Object.keys(data).length !== 3 || active) {
    self.postMessage({ type:'error', id, code:'VALIDATION_FAILED' }); return;
  }
  const controller = new AbortController(); active = { id, controller };
  let response;
  try {
    const request = snapshotCapturedChainBRequest(data.request);
    const run = await initialized;
    const { project } = await run(request, controller.signal);
    response = controller.signal.aborted ? { type:'error', id, code:'CANCELLED' } : { type:'result', id, project };
  } catch (e) {
    response = { type:'error', id, code:controller.signal.aborted ? 'CANCELLED' :
      e?.code === 'VALIDATION_FAILED' ? e.code : 'OPERATOR_FAILED' };
  } finally { active = null; }
  // Settlement acknowledgment occurs only after the run has returned.
  self.postMessage(response);
});
