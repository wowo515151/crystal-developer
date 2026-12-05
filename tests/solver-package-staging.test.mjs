import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { readPackageArchive, stageSolverPackages } from '../scripts/stage-solver-packages.mjs';

function fixture(name, content = 'verified fixture', type = '0') {
  const header = Buffer.alloc(512);
  header.write(name, 0, 100);
  header.write('0000644\0', 100); header.write('0000000\0', 108); header.write('0000000\0', 116);
  header.write(Buffer.byteLength(content).toString(8).padStart(11, '0') + '\0', 124);
  header.fill(32, 148, 156); header.write(type, 156);
  const checksum = header.reduce((sum, value) => sum + value, 0);
  header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148);
  const padding = Buffer.alloc(Math.ceil(Buffer.byteLength(content) / 512) * 512);
  padding.write(content);
  const bytes = gzipSync(Buffer.concat([header, padding, Buffer.alloc(1024)]));
  return [bytes, 'sha512-' + createHash('sha512').update(bytes).digest('base64')];
}

test('reads only integrity-verified ordinary package files as inert bytes', () => {
  const [bytes, integrity] = fixture('package/dist/example.js');
  assert.equal(readPackageArchive(bytes, integrity).get('package/dist/example.js').toString(), 'verified fixture');
  const altered = Buffer.from(bytes); altered[15] ^= 1;
  assert.throws(() => readPackageArchive(altered, integrity), /integrity mismatch/u);
});

test('refuses traversal, backslashes, links and unreviewed extended records', () => {
  for (const [name, type] of [['package/../escape', '0'], ['package/a\\b', '0'], ['/absolute', '0'], ['package/link', '1'], ['package/link', '2'], ['package/pax', 'x']]) {
    const [bytes, integrity] = fixture(name, 'untrusted', type);
    assert.throws(() => readPackageArchive(bytes, integrity), undefined, `${name} ${type}`);
  }
});

test('refuses malformed and oversized compressed input before materialization', () => {
  assert.throws(() => readPackageArchive(Buffer.alloc(0), ''));
  assert.throws(() => readPackageArchive(Buffer.alloc(8 * 1024 * 1024 + 1), ''));
  assert.throws(() => readPackageArchive(Buffer.from('not gzip'), 'sha512-' + createHash('sha512').update('not gzip').digest('base64')));
});

test('workstation acquisition fails before filesystem or network work', async () => {
  // This test is deliberately only for a source-only workstation environment.
  if (process.env.GITHUB_ACTIONS !== 'true') await assert.rejects(stageSolverPackages('not-created'), /restricted to GitHub Actions/u);
});
