import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildOwnedWorkbench } from '../scripts/build-owned-workbench.mjs';
import { verifyIndexedSourceProfile } from '../scripts/verify-indexed-source-profile.mjs';
import { verifyOwnedWorkbenchBuild } from '../scripts/verify-owned-workbench-build.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const profile = 'solver-pipeline/hosted-gpujs-chain/profile.json';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

// Only materialize reviewed local blobs. A complete checkout can mask missing fixed builder inputs.
function sparseInputs(directory) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith('GIT_')));
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '', GIT_TERMINAL_PROMPT: '0' });
  const git = (args, options = {}) => execFileSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], {
    cwd: root, timeout: 15000, env, ...options
  });
  const commit = git(['rev-parse', 'HEAD']).toString().trim();
  const proof = verifyIndexedSourceProfile(root, profile, { commit, workbench: true,
    workflow: '.github/workflows/gpujs-chain.yml', fixture: 'apps/web/owned-workbench/hosted-gpujs-chain.mjs' });
  const entries = proof.entries;
  const batch = git(['cat-file', '--batch'], {
    input: entries.map(entry => entry.gitBlob + '\n').join(''),
    maxBuffer: proof.bytes + entries.length * 100 + 1024
  });
  let offset = 0;
  for (const entry of entries) {
    const header = entry.gitBlob + ' blob ' + entry.bytes + '\n';
    assert.equal(batch.toString('ascii', offset, offset + header.length), header);
    offset += header.length;
    const body = batch.subarray(offset, offset + entry.bytes);
    assert.equal(createHash('sha1').update('blob ' + body.length + '\0').update(body).digest('hex'), entry.gitBlob);
    assert.equal(batch[offset + entry.bytes], 10);
    offset += entry.bytes + 1;
    const target = resolve(directory, entry.path);
    assert.ok(target.startsWith(directory + sep));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, body, { flag: 'wx' });
  }
  assert.equal(offset, batch.length);
  const builder = 'scripts/build-owned-workbench.mjs';
  const loaded = readFileSync(join(root, builder), 'utf8').replaceAll('\r\n', '\n');
  assert.equal(sha(loaded), sha(readFileSync(join(directory, builder))), 'Builder differs from pinned commit');
}

test('GPU chain sparse profile supplies every required static workbench input', t => {
  const parent = realpathSync(tmpdir());
  const scratch = mkdtempSync(join(parent, 'gpujs-static-profile-'));
  t.after(() => {
    assert.equal(dirname(scratch), parent);
    assert.equal(realpathSync(scratch), scratch);
    assert.equal(lstatSync(scratch).isSymbolicLink(), false);
    rmSync(scratch, { recursive: true, force: true });
  });
  const source = join(scratch, 'profile');
  sparseInputs(source);
  const built = buildOwnedWorkbench(join(scratch, 'output'), source);
  const verified = verifyOwnedWorkbenchBuild(built.output, built.manifestSHA256);
  assert.equal(verified.files + 1, built.files);
  for (const member of ['library.json', 'data/materials-cloud-al-neutral/neutral-density.cube.gz']) {
    const input = join(source, 'electronic-pipeline/fixtures/baseline-728871', member);
    const route = verified.routes.get('/orbital-source-assets/' + member);
    assert.ok(route, member);
    assert.equal(sha(route.body), sha(readFileSync(input)));
  }
});
