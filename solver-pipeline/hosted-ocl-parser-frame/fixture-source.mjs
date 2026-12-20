import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const expectedHashes = Object.freeze({
  water: 'cce274f4f39bdb418281d6720a4c087f6c9ab0118bbc6b69babe612f52508f2a',
  methanol: 'bce8e73569d545544b5f99c4a4cfcbba61beef3a275566987c72854a0f030196'
});
export const fixtureHash = text => createHash('sha256').update(text).digest('hex');

export function serializeFixture(fixture) {
  const lines = [fixture.id, '  CrystalDeveloper  3D', '',
    `${String(fixture.atoms.length).padStart(3)}${String(fixture.bonds.length).padStart(3)}  0  0  0  0            999 V2000`];
  for (const atom of fixture.atoms) {
    lines.push(atom.xyz.map(n => n.toFixed(4).padStart(10)).join('') + ' ' + atom.element.padEnd(3) + ' 0  0  0  0  0  0  0  0  0  0  0  0');
  }
  for (const [a, b] of fixture.bonds) lines.push(`${String(a + 1).padStart(3)}${String(b + 1).padStart(3)}  1  0  0  0  0`);
  lines.push('M  END');
  return lines.join('\n') + '\n';
}

// Source-only fixture check. This module imports no solver or staging code.
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  assert.equal(process.argv.length, 3, 'Provide the retained historical result path');
  const historical = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const fixtures = JSON.parse(readFileSync('solver-pipeline/ocl-identity-reference/fixtures.json', 'utf8'));
  assert.deepEqual(fixtures.cases.map(f => f.id), ['water', 'methanol']);
  assert.deepEqual(historical.results.map(r => r.id), ['water', 'methanol']);
  for (let i = 0; i < fixtures.cases.length; i++) {
    const fixture = fixtures.cases[i];
    assert.equal(expectedHashes[fixture.id], historical.results[i].molfileSHA256);
    assert.equal(fixtureHash(serializeFixture(fixture)), historical.results[i].molfileSHA256);
  }
  console.log('Both serialized fixture hashes match retained historical evidence.');
}
