import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateManifest, validateLock, assertNoRootExtensions } from './bootstrap-policy.mjs';

export const requiredScripts = Object.freeze({
  validation: ['generate', 'typecheck', 'test:core', 'test:runtime', 'test:examples', 'test:browser', 'build', 'check:bundles'],
  release: ['generate', 'typecheck', 'test:core', 'test:runtime', 'test:examples', 'test:browser', 'build', 'check:bundles', 'release:verify', 'report:autonomy'],
  deployed: ['test:deployed']
});

export function assertImplementedScripts(manifest, profile) {
  assert.ok(Object.hasOwn(requiredScripts, profile), 'unknown workflow profile');
  const missing = requiredScripts[profile].filter(name =>
    typeof manifest.scripts?.[name] !== 'string' || !manifest.scripts[name].trim());
  assert.deepEqual(missing, [], 'Required checks are unimplemented: ' + missing.join(', '));
  // These checks reject obvious scaffolding. Their presence does not establish
  // semantic test coverage; that requires executed acceptance and review.
  for (const name of requiredScripts[profile]) {
    const command = manifest.scripts[name].trim();
    assert.doesNotMatch(command, /^(?:true|:|echo(?:\s|$)|exit\s+0(?:\s|$))/i,
      'placeholder success command is forbidden: ' + name);
    assert.doesNotMatch(command, /--if-present|\|\|\s*(?:true|exit\s+0)/,
      'silently skipped or swallowed checks are forbidden: ' + name);
  }
}

function run(profile) {
  assertNoRootExtensions(process.cwd());
  assert.equal(process.version, 'v24.22.3', 'pinned Node release required');
  const npm = execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['--version'], { encoding: 'utf8' }).trim();
  assert.equal(npm, '11.19.1', 'pinned npm release required');
  const manifest = validateManifest(JSON.parse(readFileSync('package.json', 'utf8')));
  // Acquisition validation is independently useful before npm ci in the staged
  // R0 workflow. It does not assert that the later full-release commands exist.
  if (profile !== 'preinstall') assertImplementedScripts(manifest, profile);
  assert.ok(existsSync('package-lock.json'), 'reviewed package-lock.json must be committed before npm ci');
  validateLock(JSON.parse(readFileSync('package-lock.json', 'utf8')), manifest);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) run(process.argv[2]);
