import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from '../../../scripts/acquisition.mjs';
import { assertNoRootExtensions } from '../../../scripts/bootstrap-policy.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ISOLATED = path.join(ROOT, 'solver-pipeline/occ-runtime');
const DESCRIPTOR = JSON.parse(readFileSync(path.join(ROOT, 'solver-pipeline/occ-runtime-lock-proposal.json'), 'utf8'));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const bytesOf = (filename, max) => {
  const stat = lstatSync(filename);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size > 0 && stat.size <= max, `bounded regular file required: ${filename}`);
  return readFileSync(filename);
};

export function assertOccRuntimePolicy({ expectedCwd }) {
  assertHostedEnvironment();
  assert.equal(path.resolve(process.cwd()), path.resolve(expectedCwd), 'OCC runtime command must run from its reviewed working directory');
  assertNoRootExtensions(ROOT);
  assertNoRootExtensions(ISOLATED);
  assert.equal(process.version, 'v24.22.3');
  assert.equal(execFileSync('npm', ['--version'], { encoding: 'utf8' }).trim(), '11.19.1');
  assert.equal(process.env.NPM_CONFIG_IGNORE_SCRIPTS, 'true');
  assert.equal(process.env.NPM_CONFIG_AUDIT, 'false');
  assert.equal(process.env.NPM_CONFIG_FUND, 'false');
  const rootManifest = bytesOf(path.join(ROOT, 'package.json'), 256 * 1024);
  const rootLock = bytesOf(path.join(ROOT, 'package-lock.json'), 32 * 1024 * 1024);
  assert.equal(sha256(rootManifest), DESCRIPTOR.unchangedRootPins.manifestSha256, 'root package manifest was changed for OCC');
  assert.equal(sha256(rootLock), DESCRIPTOR.unchangedRootPins.lockSha256, 'root package lock was changed for OCC');
  const manifestBytes = bytesOf(path.join(ISOLATED, 'package.json'), 16 * 1024);
  const lockBytes = bytesOf(path.join(ISOLATED, 'package-lock.json'), 256 * 1024);
  assert.equal(sha256(manifestBytes), DESCRIPTOR.approvedLock.manifestSha256, 'isolated package manifest differs from the reviewed manifest');
  assert.equal(sha256(lockBytes), DESCRIPTOR.approvedLock.sha256, 'isolated lock differs from the reviewed lock');
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const lock = JSON.parse(lockBytes.toString('utf8'));
  assert.equal(manifest.private, true);
  assert.equal(manifest.engines.node, '24.22.3');
  assert.equal(manifest.engines.npm, '11.19.1');
  assert.deepEqual(lock.packages[''].dependencies, manifest.dependencies);
  assert.deepEqual(lock.packages[''].devDependencies, manifest.devDependencies);
  return { root: ROOT, isolated: ISOLATED, descriptor: DESCRIPTOR, manifestBytes, manifestSha256: sha256(manifestBytes), lockBytes, manifest, lock };
}
