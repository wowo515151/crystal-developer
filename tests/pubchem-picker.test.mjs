import test from 'node:test';
import assert from 'node:assert/strict';
import { PickerController, validateCids } from '../apps/web/pubchem-picker/controller.mjs';
import { acquireSelectedChainACohort } from '../packages/chains/src/chain-a-data.ts';
import { createPickerServer } from '../scripts/serve-pubchem-picker.mjs';

const fake = cid => ({ sourceUrl: 'https://pubchem.ncbi.nlm.nih.gov/compound/' + cid,
  metadata: { retrievalUrl: 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/' + cid + '/SDF?record_type=3d',
    retrievedAt: '2026-12-19T00:00:00Z', geometryDimension: 3 },
  license: 'Synthetic fixture only', identityCheck: 'Embedded CID matches the requested CID.', data: 'Synthetic text ' + cid });

test('ordered unique bounded CID selection', () => {
  assert.deepEqual(validateCids(['2','1']), ['2','1']);
  for (const ids of [[], ['1','1'], ['0'], ['https://example.test'], Array.from({length:17}, (_, i) => String(i+1))])
    assert.throws(() => validateCids(ids));
});
test('data cohort retains denominator after backoff and cancellation', async () => {
  const calls = [];
  const cohort = await acquireSelectedChainACohort(['1','2','3'], undefined, async cid => {
    calls.push(cid);
    if (cid === '2') throw Object.assign(new Error('Rate limited'), { kind: 'rate-limit' });
    return fake(cid);
  });
  assert.deepEqual(calls, ['1','2']);
  assert.equal(cohort.records[0].sha256.length, 64);
  assert.equal(cohort.records[1].unavailable.code, 'rate-limit');
  assert.equal(cohort.records[2].unavailable.code, 'UNATTEMPTED');
  const abort = new AbortController(); abort.abort();
  const cancelled = await acquireSelectedChainACohort(['1','2'], abort.signal, () => { throw new Error('Unexpected call'); });
  assert.deepEqual(cancelled.records.map(r => r.unavailable.code), ['CANCELLED','CANCELLED']);
});
test('timeouts stop subsequent requests and missing records do not', async () => {
  const calls = [];
  const cohort = await acquireSelectedChainACohort(['1','2','3','4'], undefined, async cid => {
    calls.push(cid);
    if (cid === '1') throw Object.assign(new Error('Missing'), { kind: 'not-found' });
    if (cid === '3') throw Object.assign(new Error('Timeout'), { kind: 'timeout' });
    return fake(cid);
  });
  assert.deepEqual(calls, ['1','2','3']);
  assert.equal(cohort.records[3].unavailable.code, 'UNATTEMPTED');
});
test('late publication is suppressed even if operation ignores abort', async () => {
  const controller = new PickerController(), published = [];
  let release;
  const old = controller.run(() => new Promise(resolve => { release = resolve; }), x => published.push(x));
  await controller.run(async () => 'new', x => published.push(x));
  release('old'); await old;
  assert.deepEqual(published, [{ result: 'new' }]);
});
test('fixed local routes reject foreign origin and malformed selections', async () => {
  const server = createPickerServer({ search: async () => [], acquire: async cids => ({ cids }) });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const post = (route, data, from = origin) => fetch(origin + route, { method:'POST',
    headers: { origin:from, 'content-type':'application/json' }, body:JSON.stringify(data) });
  try {
    assert.deepEqual(await (await fetch(origin + '/picker-capabilities')).json(), {stageChainA:false});
    assert.equal((await fetch(origin + '/unknown')).status, 404);
    assert.equal((await post('/capture', {cids:['1']}, 'https://example.test')).status, 403);
    assert.equal((await post('/capture', {cids:['1','1']})).status, 400);
    assert.deepEqual(await (await post('/capture', {cids:['2','1']})).json(), {cids:['2','1']});
  } finally { await new Promise(resolve => server.close(resolve)); }
});
