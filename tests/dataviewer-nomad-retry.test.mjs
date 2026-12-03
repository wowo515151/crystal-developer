import test from 'node:test';
import assert from 'node:assert/strict';
import { DataSourceError } from '../dataviewer/clients/http.mjs';
import { initialPointerQueryWithRetry, timeoutForRemainingPhases } from '../dataviewer/clients/nomad-retry.mjs';

const timeoutError = () => new DataSourceError('nomad-electronic', 'request timed out', { kind: 'timeout' });

test('only the initial read-only pointer query retries once after timeout with the same entry and payload', async () => {
  let remaining = 90_000;
  const requests = [];
  const waits = [];
  const payload = JSON.stringify({ entryId: '1EJK0UuAd17kH1qdaTkAR_ISH9nc', required: { metadata: { entry_id: '*' } } });
  const result = await initialPointerQueryWithRetry({
    signal: new AbortController().signal,
    remainingMs: () => remaining,
    wait: async (ms, signal) => { assert.equal(signal.aborted, false); waits.push(ms); remaining -= ms; },
    isRetryableTimeout: error => error instanceof DataSourceError && error.kind === 'timeout' && error.retryAfterMs == null,
    request: async timeoutMs => {
      requests.push({ timeoutMs, payload });
      if (requests.length === 1) { remaining -= timeoutMs; throw timeoutError(); }
      remaining -= timeoutMs;
      return { entryId: '1EJK0UuAd17kH1qdaTkAR_ISH9nc', payload };
    },
  });
  assert.deepEqual(waits, [500]);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests.map(item => item.payload), [payload, payload]);
  assert.equal(requests[0].timeoutMs, 30_000);
  assert.equal(requests[1].timeoutMs, 15_000);
  assert.equal(result.entryId, '1EJK0UuAd17kH1qdaTkAR_ISH9nc');
  assert.equal(result.payload, payload);
  const arraysBudget = timeoutForRemainingPhases(remaining, 2);
  remaining -= arraysBudget;
  const geometryBudget = timeoutForRemainingPhases(remaining, 1);
  remaining -= geometryBudget;
  assert.equal(arraysBudget, 22_250);
  assert.equal(geometryBudget, 22_250);
  assert.equal(remaining, 0, 'the first-query retry and both remaining phases fit the 90-second load ceiling');
});

test('pointer retry has exactly two attempts and preserves the second timeout error', async () => {
  let remaining = 90_000;
  let calls = 0;
  await assert.rejects(initialPointerQueryWithRetry({
    signal: new AbortController().signal, remainingMs: () => remaining, wait: async ms => { remaining -= ms; },
    isRetryableTimeout: error => error.kind === 'timeout',
    request: async timeoutMs => { calls++; remaining -= timeoutMs; throw timeoutError(); },
  }), error => error.kind === 'timeout');
  assert.equal(calls, 2);
});

test('caller cancellation during backoff prevents the retry', async () => {
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(initialPointerQueryWithRetry({
    signal: controller.signal, remainingMs: () => 90_000,
    wait: async () => { controller.abort(new DOMException('user canceled', 'AbortError')); throw controller.signal.reason; },
    isRetryableTimeout: error => error.kind === 'timeout',
    request: async () => { calls++; throw timeoutError(); },
  }), /user canceled/u);
  assert.equal(calls, 1);
});

test('rate limits, Retry-After, authentication, server and invalid-data errors never retry', async t => {
  const cases = [
    new DataSourceError('nomad-electronic', 'rate limited', { kind: 'rate-limit', status: 429, retryAfterMs: 17_000 }),
    new DataSourceError('nomad-electronic', 'retry metadata present', { kind: 'timeout', retryAfterMs: 17_000 }),
    new DataSourceError('nomad-electronic', 'authentication required', { kind: 'authentication', status: 401 }),
    new DataSourceError('nomad-electronic', 'service unavailable', { kind: 'temporarily-unavailable', status: 503 }),
    new DataSourceError('nomad-electronic', 'invalid JSON', { kind: 'invalid-response' }),
    new DataSourceError('nomad-electronic', 'mismatched entry', { kind: 'invalid-data' }),
    new DataSourceError('nomad-electronic', 'network error', { kind: 'network' }),
  ];
  for (const error of cases) await t.test(`${error.kind}${error.retryAfterMs == null ? '' : ' with Retry-After'}`, async () => {
    let calls = 0;
    await assert.rejects(initialPointerQueryWithRetry({
      signal: new AbortController().signal, remainingMs: () => 90_000,
      isRetryableTimeout: candidate => candidate instanceof DataSourceError && candidate.kind === 'timeout' && candidate.retryAfterMs == null,
      request: async () => { calls++; throw error; },
    }), observed => observed === error);
    assert.equal(calls, 1);
  });
});

test('no retry begins if the hard load deadline leaves no bounded retry and downstream reserve', async () => {
  let calls = 0;
  await assert.rejects(initialPointerQueryWithRetry({
    signal: new AbortController().signal, remainingMs: () => 4_500,
    isRetryableTimeout: error => error.kind === 'timeout',
    request: async () => { calls++; throw timeoutError(); },
  }), error => error.kind === 'timeout');
  assert.equal(calls, 1);
});

test('remaining phase timeout allocation never exceeds the remaining total budget', () => {
  assert.equal(timeoutForRemainingPhases(90_000, 2), 30_000);
  assert.equal(timeoutForRemainingPhases(44_500, 2), 22_250);
  assert.equal(timeoutForRemainingPhases(22_250, 1), 22_250);
  assert.equal(timeoutForRemainingPhases(0, 2), 0);
});
