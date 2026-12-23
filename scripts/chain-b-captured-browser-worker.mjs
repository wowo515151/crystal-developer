// Hosted provisioning places this fixed first-party entry beside the pinned runtime.
import { createCapturedChainBStudyHost, inspectCapturedChainBMappedSmiles, snapshotCapturedChainBRequest, capturedChainBRuntimeIdentity } from '../../packages/chains/src/chain-b-study.js';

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
  return { run: createCapturedChainBStudyHost(OCL, capturedChainBRuntimeIdentity),
    inspect: (request, signal) => inspectCapturedChainBMappedSmiles(OCL, capturedChainBRuntimeIdentity, request, signal) };
})();
initialized.catch(() => {});
let active = null;
self.addEventListener('message', async ({ data }) => {
  const id = data?.id;
  if (data?.type === 'cancel' && Number.isSafeInteger(id) && id > 0 && Object.keys(data).length === 2) {
    if (active?.id === id) active.controller.abort();
    return;
  }
  if (!['run','inspect-smiles'].includes(data?.type) || !Number.isSafeInteger(id) || id < 1 || Object.keys(data).length !== 3 || active) {
    self.postMessage({ type:'error', id, code:'VALIDATION_FAILED' }); return;
  }
  const controller = new AbortController(); active = { id, controller };
  let response;
  try {
    const request = snapshotCapturedChainBRequest(data.request);
    const host = await initialized;
    if (data.type === 'inspect-smiles') {
      const receipt = await host.inspect(request, controller.signal);
      response = { type:'smiles-result', id, receipt };
    } else {
      const { project } = await host.run(request, controller.signal);
      response = { type:'result', id, project };
    }
    if (controller.signal.aborted) response = { type:'error', id, code:'CANCELLED' };
  } catch (e) {
    const inspectionCodes = ['SMILES_SOURCE','SMILES_SERIALIZE','SMILES_PARSE','SMILES_MAP','SMILES_MAP_API','SMILES_MAP_COUNT','SMILES_MAP_TAG','SMILES_MAP_COVERAGE','SMILES_GRAPH','SMILES_HYDROGEN','SMILES_DIGEST'];
    response = { type:'error', id, code:controller.signal.aborted ? 'CANCELLED' :
      data.type === 'inspect-smiles' && inspectionCodes.includes(e?.code) ? e.code :
      e?.code === 'VALIDATION_FAILED' ? e.code : 'OPERATOR_FAILED' };
  } finally { active = null; }
  // Settlement acknowledgment occurs only after the run has returned.
  self.postMessage(response);
});
