import { createHash } from 'node:crypto';
const textMetadata = value => ({ sha256: createHash('sha256').update(value).digest('hex'), bytes: Buffer.byteLength(value) });
/** Retain comparisons in process memory; serialized evidence carries identities and outcomes only. */
export function releaseEvidenceProjection(key, value) {
  if (key === 'emitted' && value && typeof value.javascript === 'string') return {
    javascriptHash: textMetadata(value.javascript).sha256, javascriptBytes: Buffer.byteLength(value.javascript),
    ...(typeof value.sourceMap === 'string' ? { sourceMapHash: textMetadata(value.sourceMap).sha256, sourceMapBytes: Buffer.byteLength(value.sourceMap) } : {}),
  };
  if (value && typeof value === 'object' && typeof value.source === 'string'
    && typeof value.documentId === 'string' && typeof value.hash === 'string' && Number.isSafeInteger(value.revision)) {
    return { documentId: value.documentId, revision: value.revision, hash: value.hash, sourceBytes: Buffer.byteLength(value.source) };
  }
  if (['source', 'editor', 'rawStack', 'javascript', 'emittedJavaScript', 'sourceMap'].includes(key) && typeof value === 'string') return textMetadata(value);
  if (key === 'diagnostics' && Array.isArray(value)) return value.map(row => ({ code: row.code, severity: row.severity,
    ...(typeof row.category === 'string' ? { category: row.category } : {}),
    ...(Number.isSafeInteger(row.line) ? { line: row.line } : {}), ...(Number.isSafeInteger(row.column) ? { column: row.column } : {}) }));
  if (['pageErrors', 'consoleErrors', 'requestFailures', 'externalRequests'].includes(key) && Array.isArray(value)) return value.map(row =>
    typeof row === 'string' ? { withheld: 'non-metadata failure body', ...textMetadata(row) } : row);
  return value;
}
