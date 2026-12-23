import assert from 'node:assert/strict';

// The public readArtifact contract permits at most 1000 UTF-16 units. The
// store may shorten a nonterminal chunk by one unit to preserve a surrogate pair.
export async function readBoundedArtifactText(read, artifact, maxBytes) {
  assert.ok(Number.isSafeInteger(maxBytes) && maxBytes > 0 && maxBytes <= 2 * 1024 * 1024);
  const limit = 1000, maxPages = Math.ceil(maxBytes / (limit - 1));
  let offset = 0, total, bytes = 0;
  const chunks = [];
  for (let page = 0; page < maxPages; page++) {
    const part = await read({ runId: artifact.runId, artifactId: artifact.id, offset, limit });
    assert.equal(part.runId, artifact.runId); assert.equal(part.artifactId, artifact.id);
    assert.equal(part.offset, offset); assert.equal(part.limit, limit);
    assert.ok(Number.isSafeInteger(part.total) && part.total > 0 && part.total <= maxBytes);
    if (total === undefined) total = part.total;
    assert.equal(part.total, total); assert.equal(part.rows.length, 1);
    const row = part.rows[0]; assert.equal(row.format, 'json-text'); assert.equal(row.encoding, 'utf-16');
    assert.equal(typeof row.text, 'string'); assert.ok(row.text.length > 0 && row.text.length <= limit);
    assert.ok(!/[\uD800-\uDBFF]$/.test(row.text) && !/^[\uDC00-\uDFFF]/.test(row.text));
    assert.equal(row.nextOffset, offset + row.text.length); assert.ok(row.nextOffset <= total);
    assert.equal(part.truncated, row.nextOffset < total);
    if (part.truncated) assert.ok(row.text.length >= limit - 1);
    bytes += Buffer.byteLength(row.text); assert.ok(bytes <= maxBytes); chunks.push(row.text);
    if (!part.truncated) { assert.equal(row.nextOffset, total); return chunks.join(''); }
    offset = row.nextOffset;
  }
  throw Object.assign(new Error(), { code: 'RESOURCE_LIMIT' });
}
