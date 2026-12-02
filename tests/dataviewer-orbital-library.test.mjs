import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { loadOrbitalLibrary, loadOrbitalField } from '../dataviewer/orbitals/library.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const cube = 'Original test field\nScalar amplitude\n1 0 0 0\n2 1 0 0\n2 0 1 0\n2 0 0 1\n1 1 0 0 0\n-1 1 -2 2 -3 3 -4 4\n';
const bytes = Buffer.from(cube);
const compressed = gzipSync(bytes);
const geometry = '1\nOriginal test atom\nH 0 0 0\n';
function reference(id) {
  const field = { id: 'mo1', quantity: 'orbital', file: 'data/test/mo1.cube.gz', compression: 'gzip',
    bytes: compressed.length, sha256: digest(compressed), textBytes: bytes.length, textSHA256: digest(bytes),
    units: 'bohr^(-3/2)', grid: { size: [2, 2, 2], originBohr: [0, 0, 0], axesBohr: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] } };
  const dataset = { id, geometry: { format: 'xyz', data: geometry, units: 'angstrom', sha256: digest(geometry) }, fields: [field] };
  return { dataset, field };
}
const fetchVolume = async () => new Response(compressed);

test('gzip orbital fields preserve signed values and verify compressed and decoded identities', async () => {
  const { dataset, field } = reference('verified-reference');
  const manifest = await loadOrbitalLibrary({ fetchImpl: async () => new Response(JSON.stringify({ schema: 1, datasets: [dataset] })) });
  assert.equal(manifest.datasets[0].id, dataset.id);
  const loaded = await loadOrbitalField(dataset, field, { fetchImpl: fetchVolume });
  assert.deepEqual(Array.from(loaded.grid.values), [-1, 1, -2, 2, -3, 3, -4, 4]);
  assert.equal(loaded.grid.atoms[0].atomicNumber, 1);
  assert.ok(Math.abs(loaded.grid.axes[0][0] - 0.529177210903) < 1e-12);
});

test('corrupted compressed files and incorrect decoded identities are rejected', async () => {
  for (const property of ['sha256', 'textSHA256']) {
    const { dataset, field } = reference('bad-' + property.toLowerCase());
    field[property] = '0'.repeat(64);
    await assert.rejects(loadOrbitalField(dataset, field, { fetchImpl: fetchVolume }), /integrity check failed/i);
  }
});

test('scalar grids cannot silently change their declared frame or dimensions', async () => {
  for (const [name, change] of [['size', f => { f.grid.size[0] = 3; }], ['origin', f => { f.grid.originBohr[0] = 1; }], ['axes', f => { f.grid.axesBohr[1][1] = 2; }]]) {
    const { dataset, field } = reference('wrong-' + name);
    change(field);
    await assert.rejects(loadOrbitalField(dataset, field, { fetchImpl: fetchVolume }), /does not match|do not match/i);
  }
});

test('manifest streaming stops at its byte cap and rejects paths escaping the field library', async () => {
  let cancelled = false;
  const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(1_000_001)); }, cancel() { cancelled = true; } });
  await assert.rejects(loadOrbitalLibrary({ fetchImpl: async () => new Response(stream) }), /limit|exceed/i);
  assert.equal(cancelled, true);
  const { dataset, field } = reference('unsafe-path'); field.file = '../outside.cube.gz';
  await assert.rejects(loadOrbitalLibrary({ fetchImpl: async () => new Response(JSON.stringify({ schema: 1, datasets: [dataset] })) }), /path/i);
});
