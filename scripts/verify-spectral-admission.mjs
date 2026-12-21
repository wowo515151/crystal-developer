import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, lstatSync } from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.RUNNER_OS, 'Linux');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
assert.match(process.env.EXPECTED_SHA ?? '', /^[a-f0-9]{40}$/);
assert.equal(process.env.EXPECTED_SHA, process.env.GITHUB_SHA);
assert.equal(process.version, 'v24.22.3');
assert.ok(!process.env.NODE_OPTIONS && !process.env.NODE_PATH);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const root = realpathSync(process.cwd());
const profileBytes = readFileSync('solver-pipeline/spectral-admission-profile.json');
assert.equal(sha(profileBytes), process.env.PROFILE_SHA256);
const profile = JSON.parse(profileBytes), allowed = new Map();
for (const [relative, digest] of Object.entries(profile.files)) {
  assert.match(relative, /^(packages|tests)\/[A-Za-z0-9_./-]+\.(ts|json)$/);
  assert.ok(!relative.split('/').includes('..'));
  const file = path.join(root, relative);
  assert.ok(lstatSync(file).isFile() && realpathSync(file) === file);
  assert.equal(sha(readFileSync(file)), digest);
  allowed.set(file, digest);
}
const hook = registerHooks({
  resolve(specifier, context, next) {
    assert.ok(specifier.startsWith('.') || specifier.startsWith('file:'));
    const result = next(specifier, context);
    assert.ok(result.url.startsWith('file:') && allowed.has(path.resolve(fileURLToPath(result.url))));
    return result;
  },
  load(url, context, next) {
    assert.ok(url.startsWith('file:'));
    const file = path.resolve(fileURLToPath(url));
    assert.ok(allowed.has(file));
    assert.equal(sha(readFileSync(file)), allowed.get(file));
    return next(url, context);
  }
});
let count = 0;
try {
  const { runAdmissionChecks } = await import('../tests/spectra/admission.test.ts');
  const { runBoundaryChecks } = await import('../tests/spectra/boundaries.test.ts');
  const observe = async (_name, work) => { await work(); count++; };
  await runAdmissionChecks(observe);
  assert.equal(count, 4);
  await runBoundaryChecks(observe);
  assert.ok(count > 4);
} finally { hook.deregister(); }
console.log('SPECTRAL_ADMISSION_PASS_' + count);
