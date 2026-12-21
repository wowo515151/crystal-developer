import test from 'node:test';
import assert from 'node:assert/strict';
import * as dataViewer from '../dataviewer/clients/pubchem.mjs';
import { loadPubChemIdentitySdf, loadPubChemIdentityProperties, loadPubChemDepiction } from '../apps/web/owned-workbench/pubchem-lookup.mjs';

// Authored responses only. This test never contacts PubChem.
function png() {
  const bytes = new Uint8Array(33);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, 10); view.setUint32(20, 20);
  return bytes;
}

test('shared PubChem pacing, cancellation and backoff across entrypoints', async () => {
  const starts = [], attempts = [];
  const fetchImpl = async (url, init) => {
    starts.push({ url, time: Date.now() });
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal);
    if (url.includes('/PNG?')) return new Response(png(), { headers: { 'content-type': 'image/png' } });
    if (url.includes('/property/')) return new Response('{"PropertyTable":{"Properties":[{"CID":2}]}}', { headers: { 'content-type': 'application/json' } });
    if (url.includes('record_type=3d')) return new Response(null, { status: 404 });
    if (url.includes('record_type=2d')) return new Response('authored 2D record');
    throw new Error('Unexpected authored request');
  };
  const sdf = await dataViewer.load('1', { fetchImpl, exactText: true, onAttempt: item => attempts.push(item) });
  assert.equal(sdf.metadata.geometryDimension, 2);
  assert.deepEqual(attempts.map(item => item.outcome), ['not-found', 'response-received']);
  const abort = new AbortController();
  const cancelled = loadPubChemIdentityProperties('9', { fetchImpl, signal: abort.signal });
  const rejected = assert.rejects(cancelled, error => error.kind === 'aborted');
  abort.abort();
  await rejected;
  const property = await loadPubChemIdentityProperties('2', { fetchImpl });
  assert.match(property.text, /"CID":2/u);
  const depiction = await loadPubChemDepiction('2', { fetchImpl });
  assert.equal(depiction.width, 10);
  assert.equal(depiction.height, 20);
  assert.equal(starts.length, 4);
  assert.ok(starts.every(start => !start.url.includes('/cid/9/')));
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i].time - starts[i - 1].time >= 340, 'all starts share the pacing gate');

  let throttledCalls = 0;
  const throttled = async () => {
    throttledCalls++;
    return new Response(null, { status: 429, headers: { 'retry-after': '2' } });
  };
  await assert.rejects(loadPubChemIdentitySdf('3', { fetchImpl: throttled }), error => error.kind === 'rate-limit');
  await assert.rejects(dataViewer.loadIdentityProperties('4', { fetchImpl: throttled }), error => error.kind === 'rate-limit' && error.retryAfterMs > 0);
  await assert.rejects(loadPubChemDepiction('4', { fetchImpl: throttled }), error => error.kind === 'rate-limit');
  assert.equal(throttledCalls, 1);
});
