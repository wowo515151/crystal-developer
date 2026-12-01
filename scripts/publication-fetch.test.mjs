import assert from 'node:assert/strict';
import test from 'node:test';
import { publicationFetch } from './publication-fetch.mjs';
const url = 'https://wowo515151.github.io/crystal-developer/docs/methods/models.load.txt';
const response = status => ({ status, url, body: { async cancel() {} } });
test('a transient503 is recorded and retried before requiring200', async () => {
  let calls = 0; const retries = [], waits = [];
  const result = await publicationFetch(url, 'docs/methods/models.load.txt', row => retries.push(row), { fetcher: async () => response(++calls === 1 ? 503 : 200), wait: async ms => waits.push(ms) });
  assert.equal(result.status, 200); assert.equal(calls, 2); assert.deepEqual(waits, [1000]); assert.equal(retries[0].status, 503);
});
test('404 is terminal and persistent503 stops after four attempts', async () => {
  let calls = 0;
  await assert.rejects(publicationFetch(url, 'pinned', () => {}, { fetcher: async () => { calls++; return response(404); }, wait: async () => {} }), error => error.status === 404 && error.attempt === 1);
  assert.equal(calls, 1); calls = 0;
  await assert.rejects(publicationFetch(url, 'pinned', () => {}, { fetcher: async () => { calls++; return response(503); }, wait: async () => {} }), error => error.status === 503 && error.attempt === 4);
  assert.equal(calls, 4);
});
test('an unexpected origin cannot become a successful resource', async () => {
  await assert.rejects(publicationFetch(url, 'pinned', () => {}, { fetcher: async () => ({ ...response(200), url: 'https://example.org/other' }) }));
});
