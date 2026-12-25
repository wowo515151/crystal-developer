// Read retained metadata only. The expected values are the primitive
// columns of the cited NIST JARVIS pages, rounded by their publisher.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { retainedElectronicCandidates } from '../packages/data/src/retained-electronic-candidates.ts';

const shard = new URL('../apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/structures/structures_000_bb9b5e88b383c3fc.json', import.meta.url);
const bytes = readFileSync(shard);
const sha256 = value => createHash('sha256').update(value).digest('hex');
assert.equal(sha256(bytes), 'bb9b5e88b383c3fc3dbf77713ec12a29ada764d2484dc906c855097cb81c1dd1');
const structures = JSON.parse(bytes);
const byRecord = new Map(structures.map(cell => [cell.provenance.sources[0].originalRecord, cell]));
assert.equal(byRecord.size, structures.length);

// [source ID, elements in retained order, primitive lengths (Å), angles (degrees), SCF gap (eV)]
// https://www.ctcms.nist.gov/~knc6/jsmol/JVASP-1002.html
// https://www.ctcms.nist.gov/~knc6/jsmol/JVASP-48.html
// https://www.ctcms.nist.gov/~knc6/jsmol/JVASP-5.html
const controls = [
  ['JVASP-1002', 'Si Si', [3.885, 3.885, 3.885], [60, 60, 60], '0.731 eV'],
  ['JVASP-48', 'C C C C', [2.465, 2.465, 6.696], [90, 90, 120], '0.008 eV'],
  ['JVASP-5', 'Ti Ti O O O O', [4.632, 4.632, 2.972], [90, 90, 90], '1.769 eV']
];

// Alpha is between b and c, beta between c and a, gamma between a and b.
// Compare rounded metadata only. Site order and electronic basis require separate checks.
function describe(cell) {
  assert.equal(cell.lattice.convention, 'row_vectors');
  assert.equal(cell.lattice.unit, 'angstrom');
  assert.deepEqual(cell.periodic, [true, true, true]);
  const vectors = cell.lattice.vectors;
  const lengths = vectors.map(row => Math.hypot(...row));
  const angles = [[1,2], [2,0], [0,1]].map(([i,j]) => {
    const dot = vectors[i].reduce((sum, x, axis) => sum + x * vectors[j][axis], 0);
    const cosine = dot / (lengths[i] * lengths[j]);
    return Math.acos(Math.max(-1, Math.min(1, cosine))) * 180 / Math.PI;
  });
  const elements = cell.sites.map(site => {
    assert.equal(site.species.length, 1);
    assert.equal(site.species[0].occupancy, 1);
    return site.species[0].element;
  });
  return { elements, lengths, angles };
}

const compared = [];
assert.deepEqual(retainedElectronicCandidates.map(c => c.id).sort(), controls.map(c => c[0]).sort());
for (const [id, species, edges, angles, gap] of controls) {
  const retained = byRecord.get(id);
  const candidate = retainedElectronicCandidates.find(c => c.id === id);
  assert.ok(retained.id.endsWith(':' + id + ':structure'));
  const { elements, lengths, angles: measured } = describe(retained);
  assert.equal(elements.join(' '), species);
  assert.deepEqual(lengths.map(v => Number(v.toFixed(3))), edges);
  assert.deepEqual(measured.map(v => Number(v.toFixed(1))), angles);
  assert.equal(candidate.referenceGap, gap);
  assert.equal(candidate.referenceUrl, 'https://www.ctcms.nist.gov/~knc6/jsmol/' + id + '.html');
  const reference = { structureId: retained.id, periodic: retained.periodic, lattice: retained.lattice,
    sites: retained.sites.map(site => ({ id: site.id, element: site.species[0].element, fractional: site.fractional })) };
  assert.equal(sha256(JSON.stringify(reference)), candidate.referenceSHA256);
  compared.push({ id, lengths, angles: measured, referenceSHA256: candidate.referenceSHA256 });
}
const exclusions = [];
for (const [requested, other, expectedLengths] of [
  ['JVASP-1002', 'JVASP-7577', [20, 20, 20]],
  ['JVASP-5', 'JVASP-104', [3.808, 3.808, 5.518]]
]) {
  const a = describe(byRecord.get(requested)), b = describe(byRecord.get(other));
  const fractions = elements => [...new Set(elements)].sort().map(symbol =>
    [symbol, elements.filter(element => element === symbol).length / elements.length]);
  assert.deepEqual(fractions(a.elements), fractions(b.elements));
  assert.deepEqual(b.lengths.map(x => Number(x.toFixed(3))), expectedLengths);
  assert.notDeepEqual(a.lengths.map(x => Number(x.toFixed(3))), expectedLengths);
  assert.equal(retainedElectronicCandidates.some(c => c.id === other), false);
  exclusions.push({ requested, other, siteCountMatches: a.elements.length === b.elements.length });
}
assert.deepEqual(exclusions.map(row => row.siteCountMatches), [false, true]);
console.log(JSON.stringify({ retainedSHA256: sha256(bytes), compared, exclusions,
  scope: 'Rounded source metadata and retained cell hashes only. External file correspondence and independent band energies remain open.' }, null, 2));
