import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

// The original reference fixtures were bound to this historical Git blob.
// The current contract adds bounded conformer views, force vectors and pair
// measurements. The original numerical reference cases remain unchanged.
export const historicalAdapterContract = Object.freeze({
  commit: '03d4d662a1db6badd9b545ff37770eb4abf774e4',
  blob: '635d7cabaffce9025628a6b193e40985c7dd2a46',
  bytes: 24775, sha256: '5f13c2a972c0cb7fab8379b0af03712617795ece66d50428601285a77af6f963',
});
export function assertReviewedAdapterContract() {
  const text = readFileSync(new URL('../dataviewer/solvers/adapter-contract.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const bytes = Buffer.from(text);
  assert.equal(bytes.length, 44950);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), 'a4a2ea6d0e8c869ea5b44aeb85bd084edb8724363012c4daf62d97b801648640');
  assert.match(text, /function validateForceVectors\(/u);
  assert.match(text, /function validateConformerViews\(/u);
  assert.match(text, /function validatePairMeasurement\(/u);
  assert.match(text, /Geometric point-pair measurement; not a chemical bond\./u);
  assert.match(text, /normalized\.forceVectors = forceVectors/u);
  assert.match(text, /normalized\.pairMeasurement = validatePairMeasurement/u);
}
