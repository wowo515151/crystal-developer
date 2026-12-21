import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readResultTransfer } from '../../apps/web/src/result-transfer.ts';

// Authored transport envelopes only. No renderer, native issuer or scientific execution.
const summary = { id: 'artifact:a', runId: 'run:a' };
const digest = text => createHash('sha256').update(text, 'utf8').digest('hex');
function envelope(text) {
  return { format: 'crystal-result-text', version: 1, encoding: 'utf-8', filename: 'result.json',
    mediaType: 'application/json', text, bytes: Buffer.byteLength(text), sha256: digest(text) };
}
function transport(value, alter = page => page) {
  const body = JSON.stringify(value), calls = [], boundaries = [0];
  const api = { async readArtifact(request) {
    calls.push(request);
    assert.equal(request.runId, summary.runId);
    assert.equal(request.artifactId, summary.id);
    assert.equal(request.limit, 1000);
    const offset = request.offset;
    let end = Math.min(body.length, offset + request.limit);
    if (end < body.length && /[\uD800-\uDBFF]/.test(body[end - 1])) end--;
    assert.equal(offset, boundaries.at(-1));
    boundaries.push(end);
    const page = { artifactId: summary.id, runId: summary.runId, offset, limit: request.limit,
      total: body.length, truncated: end < body.length,
      rows: [{ format: 'json-text', encoding: 'utf-16', text: body.slice(offset, end), nextOffset: end }] };
    return alter(page, calls.length);
  } };
  return { api, calls, body, boundaries };
}
const single = envelope('{"value":"α"}');
const one = transport(single);
assert.deepEqual(await readResultTransfer(one.api, summary), single);
assert.equal(one.calls.length, 1);
const multi = envelope(JSON.stringify({ label: 'α🙂'.repeat(800) }));
const many = transport(multi);
assert.deepEqual(await readResultTransfer(many.api, summary), multi);
assert.ok(many.calls.length > 1);
assert.deepEqual(many.calls.map(x => x.offset), many.boundaries.slice(0, -1));
for (const field of ['artifactId', 'runId']) {
  const bad = transport(multi, (page, n) => n === 2 ? { ...page, [field]: 'other' } : page);
  await assert.rejects(readResultTransfer(bad.api, summary), /chunk identity or count changed/);
}
for (const mutate of [
  page => ({ ...page, total: page.total - 1, truncated: false }),
  page => ({ ...page, rows: [...page.rows, page.rows[0]] }),
  page => ({ ...page, rows: [] }),
  page => ({ ...page, limit: 999 }),
  page => ({ ...page, offset: 1 }),
  page => ({ ...page, total: Infinity }),
  page => ({ ...page, rows: [{ ...page.rows[0], nextOffset: page.total + 1 }] }),
  page => ({ ...page, rows: [{ ...page.rows[0], text: 'x'.repeat(1001), nextOffset: 1001 }] }),
  page => ({ ...page, rows: [{ ...page.rows[0], text: '', nextOffset: 0 }] })
]) {
  const bad = transport(single, mutate);
  await assert.rejects(readResultTransfer(bad.api, summary), /chunk identity or count changed/);
}
for (const patch of [{ format: 'other' }, { version: 2 }, { encoding: 'utf-16' }, { sha256: '0'.repeat(64) },
  { bytes: 1 }, { mediaType: 'application/octet-stream' }, { filename: 'x'.repeat(161) }]) {
  const bad = transport({ ...single, ...patch });
  await assert.rejects(readResultTransfer(bad.api, summary), /exact text hash or byte check/);
}
console.log('RESULT_TRANSFER_PASS');
