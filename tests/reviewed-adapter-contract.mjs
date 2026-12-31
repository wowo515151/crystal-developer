import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

// The original reference fixtures were bound to this historical Git blob.
// The current contract adds bounded conformer views, force vectors and pair
// measurements, and paired CAFES evidence. The original numerical reference cases remain unchanged.
export const historicalAdapterContract = Object.freeze({
  commit: '03d4d662a1db6badd9b545ff37770eb4abf774e4',
  blob: '635d7cabaffce9025628a6b193e40985c7dd2a46',
  bytes: 24775, sha256: '5f13c2a972c0cb7fab8379b0af03712617795ece66d50428601285a77af6f963',
});
export function assertReviewedAdapterContract() {
  const text = readFileSync(new URL('../dataviewer/solvers/adapter-contract.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const bytes = Buffer.from(text);
  assert.equal(bytes.length, 48941);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), '1904c2831c73a47d04bf6ab71e36a6908cd5cc20b1a901ec18533c57b31d8b0e');
  assert.match(text, /function validateForceVectors\(/u);
  assert.match(text, /function validateConformerViews\(/u);
  assert.match(text, /function validatePairMeasurement\(/u);
  assert.match(text, /Geometric point-pair measurement; not a chemical bond\./u);
  assert.match(text, /normalized\.forceVectors = forceVectors/u);
  assert.match(text, /normalized\.pairMeasurement = validatePairMeasurement/u);
}
