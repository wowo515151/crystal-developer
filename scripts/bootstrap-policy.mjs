import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const exact = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const safeRelative = value => typeof value === 'string' && value.length > 0 &&
  !value.includes('\\') && !path.posix.isAbsolute(value) &&
  value.split('/').every(part => part && part !== '.' && part !== '..' && !part.startsWith('.'));

export function assertNoRootExtensions(root, env = process.env) {
  for (const name of ['.npm-extension.mjs', '.npm-extension.cjs', '.npm-extension.js']) {
    let stat;
    try { stat = lstatSync(path.join(root, name)); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    assert.ok(!stat, 'npm root extension files are forbidden: ' + name);
  }
  for (const key of Object.keys(env)) {
    assert.notEqual(key.toLowerCase().replaceAll('-', '_'), 'npm_config_extension_file',
      'npm extension-file environment settings are forbidden');
  }
  const npmrc = path.join(root, '.npmrc');
  let stat;
  try { stat = lstatSync(npmrc); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (!stat) return;
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 1024 * 1024,
    '.npmrc must be a bounded ordinary file');
  for (const line of readFileSync(npmrc, 'utf8').split(/\r?\n/)) {
    const text = line.trim();
    if (!text || text.startsWith('#') || text.startsWith(';')) continue;
    const key = text.split('=', 1)[0].replace(/['"\[\]\s]/g, '').toLowerCase().replaceAll('_', '-');
    assert.notEqual(key, 'extension-file', 'npm extension-file project settings are forbidden');
  }
}

export function validateManifest(manifest) {
  assert.equal(manifest.license, 'MIT', 'first-party license must be MIT');
  if (manifest.overrides !== undefined) {
    assert.deepEqual(manifest.overrides, { 'monaco-editor': { dompurify: '3.5.1' } },
      'only the exact reviewed Monaco DOMPurify security override is allowed');
  }
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    for (const [name, version] of Object.entries(manifest[field] ?? {})) {
      assert.match(name, /^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i, 'invalid package identity');
      assert.equal(typeof version, 'string');
      assert.match(version, exact, 'direct dependencies must use exact registry versions');
    }
  }
  assert.equal(manifest.packageManager, 'npm@11.19.1', 'package manager must match pinned bundled npm');
  return manifest;
}

export function validateLock(lock, manifest) {
  assert.equal(lock.lockfileVersion, 3, 'lockfile v3 required');
  assert.ok(lock.packages && typeof lock.packages === 'object');
  const root = lock.packages[''];
  assert.ok(root, 'lock root missing');
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    assert.deepEqual(root[field] ?? {}, manifest[field] ?? {}, 'lock root differs from package manifest');
    for (const [name, version] of Object.entries(manifest[field] ?? {})) {
      const installed = lock.packages[`node_modules/${name}`];
      assert.ok(installed && !installed.link, 'direct registry dependency missing or replaced by a local link');
      assert.equal(installed.version, version, 'locked direct version differs from manifest');
    }
  }
  const inventory = [];
  for (const [location, entry] of Object.entries(lock.packages)) {
    if (!location) continue;
    assert.ok(safeRelative(location), 'unsafe package path');
    if (entry.link) {
      assert.ok(safeRelative(entry.resolved), 'unsafe workspace link');
      assert.ok(lock.packages[entry.resolved], 'workspace link has no local package record');
      continue;
    }
    if (!location.includes('node_modules/')) {
      assert.equal(entry.license, 'MIT', 'first-party workspace license must be MIT');
      continue;
    }
    assert.ok(exact.test(entry.version), 'locked dependency version required');
    const resolved = new URL(entry.resolved);
    assert.equal(resolved.protocol, 'https:');
    assert.equal(resolved.hostname, 'registry.npmjs.org', 'non-official registry source');
    assert.equal(resolved.username + resolved.password + resolved.port + resolved.search + resolved.hash, '', 'unexpected source authority or suffix');
    assert.match(entry.integrity, /^sha512-[A-Za-z0-9+/]+={0,2}$/, 'SHA-512 package integrity required');
    const digest = entry.integrity.slice(7);
    const digestBytes = Buffer.from(digest, 'base64');
    assert.ok(digestBytes.length === 64 && digestBytes.toString('base64') === digest,
      'SHA-512 integrity must encode a canonical 64-byte digest');
    inventory.push({
      location, version: entry.version, resolved: entry.resolved, integrity: entry.integrity,
      license: entry.license ?? 'UNKNOWN_REQUIRES_REVIEW', hasInstallScript: entry.hasInstallScript === true,
      dev: entry.dev === true, optional: entry.optional === true
    });
  }
  return inventory;
}

export function snapshotManifests(root) {
  const result = {};
  const inspect = relative => {
    const filename = path.join(root, relative);
    const stat = lstatSync(filename);
    assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 1024 * 1024, 'manifest must be a bounded ordinary file');
    result[relative.replaceAll(path.sep, '/')] = hash(readFileSync(filename));
  };
  inspect('package.json');
  for (const top of ['apps', 'packages']) {
    const directory = path.join(root, top);
    if (!existsSync(directory)) continue;
    const walk = (folder, depth = 0) => {
      assert.ok(depth <= 8, 'workspace nesting limit');
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        assert.ok(!entry.isSymbolicLink(), 'symlink in workspace source');
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        const filename = path.join(folder, entry.name);
        if (entry.isDirectory()) walk(filename, depth + 1);
        else if (entry.name === 'package.json') inspect(path.relative(root, filename));
      }
    };
    walk(directory);
  }
  return result;
}

function run(command) {
  const root = process.cwd();
  assertNoRootExtensions(root);
  if (command === 'guard') return;
  const manifest = validateManifest(JSON.parse(readFileSync('package.json', 'utf8')));
  mkdirSync('.bootstrap', { recursive: true });
  if (command === 'preflight') {
    assert.equal(process.version, 'v24.22.3', 'exact Node release required');
    const npm = execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['--version'], { encoding: 'utf8' }).trim();
    assert.equal(npm, '11.19.1', 'exact bundled npm required');
    assert.ok(!existsSync('package-lock.json'), 'bootstrap is only for the initial lock; use the reviewed update path later');
    writeFileSync('.bootstrap/manifest-snapshot.json', JSON.stringify(snapshotManifests(root), null, 2) + '\n');
    return;
  }
  assert.equal(command, 'inventory', 'usage: preflight|inventory');
  const snapshots = JSON.parse(readFileSync('.bootstrap/manifest-snapshot.json', 'utf8'));
  assert.deepEqual(snapshotManifests(root), snapshots, 'manifest changed during lock resolution');
  const lockBytes = readFileSync('package-lock.json');
  assert.ok(lockBytes.length <= 16 * 1024 * 1024, 'lock proposal exceeds text size budget');
  const inventory = validateLock(JSON.parse(lockBytes), manifest);
  const proposal = {
    schema: 1, kind: 'initial-lock-proposal', sourceRepository: process.env.GITHUB_REPOSITORY,
    sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
    workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
    runner: { osLabel: 'ubuntu-24.04', imageOS: process.env.ImageOS, imageVersion: process.env.ImageVersion, architecture: process.arch },
    toolchain: { node: process.version, npm: '11.19.1' },
    acquisitionPolicy: { scripts: 'disabled', rootExtensions: 'first-party-file-config-env-absence-guard', registry: 'https://registry.npmjs.org', execution: 'lock-only-no-import-build' },
    sourceManifestHashes: snapshots, lockSHA256: hash(lockBytes), inventory
  };
  writeFileSync('.bootstrap/proposal.json', JSON.stringify(proposal, null, 2) + '\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) run(process.argv[2]);
