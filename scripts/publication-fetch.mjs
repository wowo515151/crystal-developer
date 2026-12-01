import assert from 'node:assert/strict';
export class PublicationFetchError extends Error {
  constructor(resource, status, attempt) { super('Pinned publication resource did not return HTTP200.'); this.name = 'PublicationFetchError'; this.code = 'PUBLICATION_HTTP_STATUS'; this.resource = resource; this.status = status; this.attempt = attempt; }
}
/** Retry only transient transport statuses, never content, hash, MIME or identity failures. */
export async function publicationFetch(url, resource, recordRetry, { fetcher = fetch, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const expected = new URL(url); assert.equal(expected.protocol, 'https:');
  for (let attempt = 1; attempt <= 4; attempt++) {
    const response = await fetcher(url, { signal: AbortSignal.timeout(30000), cache: 'no-store', redirect: 'error' });
    assert.equal(new URL(response.url).origin, expected.origin, 'Publication origin changed');
    if (response.status === 200) return response;
    const retry = [429, 502, 503, 504].includes(response.status) && attempt < 4;
    await response.body?.cancel();
    if (!retry) throw new PublicationFetchError(resource, response.status, attempt);
    const delayMs = 1000 * 2 ** (attempt - 1);
    recordRetry({ resource, status: response.status, attempt, delayMs });
    await wait(delayMs);
  }
  throw new Error('Unreachable publication retry state');
}
