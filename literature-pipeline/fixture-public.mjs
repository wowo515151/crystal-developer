import assert from 'node:assert/strict';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { assertHostedEnvironment } from '../scripts/acquisition.mjs';
import { assertNoRootExtensions } from '../scripts/bootstrap-policy.mjs';
const sha = value => createHash('sha256').update(value).digest('hex');
/** Scratch public resources and build-time pointer alias; checked-in files stay unchanged. */
export function prepareLiteratureFixturePublic(built) {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  const root = path.resolve('.literature-reference-public'); assert.equal(path.dirname(root), process.cwd());
  assert.equal(path.basename(root), '.literature-reference-public'); assert.equal(existsSync(root), false);
  function checkTree(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      assert.ok(!entry.isSymbolicLink()); const filename = path.join(directory, entry.name), stat = lstatSync(filename);
      if (entry.isDirectory()) checkTree(filename); else assert.ok(stat.isFile() && stat.nlink === 1 && stat.size <= 16 * 1024 * 1024);
    }
  }
  // cpSync creates the fresh destination itself. Precreating it conflicts with
  // errorOnExist on current Node; keep existing-path refusal enabled.
  checkTree('apps/web/public'); cpSync('apps/web/public', root, { recursive: true, errorOnExist: true, force: false });
  for (const item of built.dataFiles) {
    if (item.path === 'published-packs.json') continue;
    const source = path.resolve('literature-pack-proposal', item.path), target = path.resolve(root, 'data-packs', item.path);
    assert.ok(source.startsWith(path.resolve('literature-pack-proposal') + path.sep)); assert.ok(target.startsWith(root + path.sep));
    const bytes = readFileSync(source); assert.equal(sha(bytes), item.sha256); assert.equal(bytes.length, item.bytes);
    // Only this newly-created scratch index is replaced; all immutable pack
    // directories remain byte-identical, including the original active pack.
    mkdirSync(path.dirname(target), { recursive: true });
    if (existsSync(target)) { assert.equal(item.path, 'index.json'); assert.ok(lstatSync(target).isFile() && !lstatSync(target).isSymbolicLink()); }
    writeFileSync(target, bytes);
  }
  return { candidateIndexSHA256: sha(readFileSync(path.join(root, 'data-packs/index.json'))), root: '.literature-reference-public', originalPublicUnchanged: true };
}
