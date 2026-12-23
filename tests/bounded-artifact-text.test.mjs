import test from 'node:test';
import assert from 'node:assert/strict';
import { readBoundedArtifactText } from '../scripts/bounded-artifact-text.mjs';

const artifact = { runId: 'run:fixture', id: 'artifact:fixture' };
function reader(text, alter = page => page) {
  return async ({ runId, artifactId, offset, limit }) => {
    let end = Math.min(text.length, offset + limit);
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    return alter({ runId, artifactId, offset, limit, total: text.length, truncated: end < text.length,
      rows: [{ format: 'json-text', encoding: 'utf-16', text: text.slice(offset, end), nextOffset: end }] });
  };
}
test('reads beyond 256 pages with surrogate-safe progress', async () => {
  const text = 'x'.repeat(999) + '😀' + 'y'.repeat(326435);
  assert.equal(await readBoundedArtifactText(reader(text), artifact, 2 * 1024 * 1024), text);
});
test('rejects altered identity, stalled progress, and byte overflow', async () => {
  const text = 'x'.repeat(3000);
  await assert.rejects(readBoundedArtifactText(reader(text, p => ({ ...p, runId: 'run:other' })), artifact, 4000));
  await assert.rejects(readBoundedArtifactText(reader(text, p => ({ ...p, rows: [{ ...p.rows[0], nextOffset: p.offset }] })), artifact, 4000));
  await assert.rejects(readBoundedArtifactText(reader('é'.repeat(1500)), artifact, 2000));
});
