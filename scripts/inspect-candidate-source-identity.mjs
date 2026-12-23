// Inert source identity check. Never imports the candidate service or generates a candidate.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const canonical = v => Array.isArray(v) ? '[' + v.map(canonical).join(',') + ']' : v && typeof v === 'object'
  ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}' : JSON.stringify(v);
const hash = v => createHash('sha256').update(canonical(v)).digest('hex');
const service = read('packages/chains/src/candidate-proposal-service.ts');
const parents = ['jvasp-8555', 'jvasp-5'].map(id => JSON.parse(read('packages/candidates/reference/' + id + '.json')));
const ids = ['JVASP-8555', 'JVASP-5'];
const collection = { schema: 1, id: 'reference:reviewed-source-parents', version: 'v1', snapshotDate: '2026-12-01',
  sourceIds: ['jarvis-dft-6815699-v11'], searchScope: 'Only the two retained source-computed JARVIS parent structures JVASP-8555 and JVASP-5; no external catalogue or experimental phase search.',
  entries: parents.map((p, i) => ({ id: 'reference:' + ids[i], composition: p.prototype.composition,
    phase: p.prototype.phase, structure: p.prototype.structure })) };
const pin = /referenceSHA256: '([a-f0-9]{64})',\s*referenceKind: 'reviewed-reference-snapshot'/.exec(service)?.[1];
assert.equal(hash(collection), pin);
const identities = parents.map((p, i) => {
  const prototypeSHA256 = hash(p.prototype), policySHA256 = hash(p.policy);
  assert.ok(service.includes(prototypeSHA256) && service.includes(policySHA256));
  assert.equal(p.prototype.phase.compositionId, p.prototype.composition.id);
  assert.equal(p.prototype.structure.phaseId, p.prototype.phase.id);
  assert.equal(p.attribution.source.originalRecord, ids[i]);
  return { id: ids[i], prototypeSHA256, policySHA256, sites: p.prototype.structure.sites.length };
});
console.log(JSON.stringify({ referenceSHA256: pin, identities,
  scope: 'Canonical JSON identity and source links only; no native admission, generation or novelty result.' }));
