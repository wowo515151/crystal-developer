import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const INDEX_SHA = '8ee3baa7c040df5a0172d1334f080372a64ca7e5f92751f2c0325726dcda7fbe';
const APPROVED = Object.freeze({
  'v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955': {
    manifest: '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3',
    sources: ['jarvis-dft-6815699-v11', 'solid-state-recipes-9722159-v3', 'source:solid-state:r117',
      'source:solid-state:r151', 'source:solid-state:r251', 'source:solid-state:r457', 'source:solid-state:r4',
      'source:solid-state:r15', 'literature:mg-al-spinel:ma14247674', 'reference:alumina-melting:jres071A038'],
  },
  'v1-1220224a2421b2b5497d5d02812d8cdd4f235893a213514749d78d51ecff180b': {
    manifest: '64dc0a10df82b2471a6eb12a56d08e7b1e8dca402094294ae7ed312d5dc1d1ec',
    sources: ['firstparty:synthetic-studies', 'firstparty:synthetic-pellet-values'],
  },
});

function readOrdinary(root, relative) {
  assert.match(relative, /^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/u);
  const file = path.join(root, ...relative.split('/'));
  const stat = lstatSync(file);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size <= 8 * 1024 * 1024);
  return readFileSync(file);
}

// Copy only the exact currently indexed versions. Historical unindexed packs
// remain in the source tree and are never copied into the public profile.
export function projectPublicWorkbenchPacks(sourceRoot, destinationRoot) {
  const indexBytes = readOrdinary(sourceRoot, 'index.json');
  assert.equal(sha(indexBytes), INDEX_SHA, 'changed pack index requires a new rights review');
  const index = JSON.parse(indexBytes);
  assert.equal(index.packs.length, Object.keys(APPROVED).length);
  const output = [{ path: 'index.json', bytes: indexBytes.length, sha256: INDEX_SHA, content: indexBytes }];
  const seen = new Set();
  for (const pack of index.packs) {
    const approved = APPROVED[pack.version];
    assert.ok(approved && !seen.has(pack.version)); seen.add(pack.version);
    const prefix = `packs/${pack.content}_${pack.version}`;
    assert.equal(pack.basePath, `${prefix}/`);
    assert.equal(pack.manifestPath, 'manifest.json');
    assert.equal(pack.manifestSHA256, approved.manifest);
    const bytes = readOrdinary(sourceRoot, `${prefix}/manifest.json`);
    assert.equal(sha(bytes), approved.manifest);
    const manifest = JSON.parse(bytes);
    assert.equal(manifest.version, pack.version); assert.equal(manifest.id, pack.id);
    assert.equal(manifest.content, pack.content);
    assert.deepEqual(manifest.sources.map(source => source.id).sort(), [...approved.sources].sort());
    for (const source of manifest.sources) {
      const license = source.id.startsWith('firstparty:') ? 'MIT'
        : source.id === 'reference:alumina-melting:jres071A038'
          ? 'US-government-employee-work-and-NIST-technical-series-reprint-grant' : 'CC BY 4.0';
      assert.equal(source.license, license);
      assert.ok(source.attribution && source.licenseURL && source.sha256);
    }
    output.push({ path: `${prefix}/manifest.json`, bytes: bytes.length, sha256: approved.manifest, content: bytes });
    const paths = new Set();
    for (const shard of manifest.shards) {
      assert.ok(!paths.has(shard.path)); paths.add(shard.path);
      assert.ok(shard.sourceIds.every(id => approved.sources.includes(id)));
      const content = readOrdinary(sourceRoot, `${prefix}/${shard.path}`);
      assert.equal(content.length, shard.bytes); assert.equal(sha(content), shard.sha256);
      output.push({ path: `${prefix}/${shard.path}`, bytes: content.length, sha256: shard.sha256, content });
    }
  }
  assert.equal(seen.size, Object.keys(APPROVED).length);
  if (destinationRoot) for (const item of output) {
    const target = path.join(destinationRoot, ...item.path.split('/'));
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, item.content, { flag: 'wx' });
  }
  return output.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 }));
}
