// Fetch only the exact metadata-pinned nmaJS browser assets on authorized hosted CI.
// This script never executes downloaded files and has no workstation mode.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';

const repository = 'wowo515151/crystal-developer';
const upstream = 'JoaoRodrigues/nmaJS';
const commit = 'cb63218e4b611aec61b421d31e6eb1828567b382';
const tree = 'aa92c20b65ce049e71edea1e73e81b92d4c1ba2e';
const workflowRef = `${repository}/.github/workflows/nmajs-runtime-pilot.yml@refs/heads/main`;
const root = path.resolve('dist/nmajs-runtime');
const MAX_ASSET_BYTES = 250_000;
const MAX_TOTAL_BYTES = 350_000;

const pinManifest = JSON.parse(readFileSync(path.resolve('solver-pipeline/nmajs-runtime/pinned-assets.json'), 'utf8'));
assert.equal(pinManifest.schema, 'crystaldeveloper.nmajs-pinned-assets.v1');
assert.equal(pinManifest.repository, upstream);
assert.equal(pinManifest.commit, commit);
assert.equal(pinManifest.tree, tree);
const pins = pinManifest.assets;
assert.equal(pins.length, 6);

function assertIdentity(env) {
  assertHostedEnvironment(env);
  assert.equal(env.HOSTED_EXECUTION_AUTHORIZED, 'true', 'hosted source acquisition is not authorized');
  assert.equal(env.GITHUB_REPOSITORY, repository);
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(env.GITHUB_REF, 'refs/heads/main', 'only the repository default branch may acquire pinned files');
  assert.equal(env.GITHUB_WORKFLOW_REF, workflowRef, 'only the reviewed nmaJS workflow may acquire pinned assets');
  assert.match(env.GITHUB_SHA || '', /^[a-f0-9]{40}$/u);
  assert.equal(env.EXPECTED_SOURCE_COMMIT, env.GITHUB_SHA);
}

function gitBlobSha1(bytes) {
  return createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes])).digest('hex');
}

async function readPinnedAsset(pin) {
  assert.ok(pin.bytes > 0 && pin.bytes <= MAX_ASSET_BYTES);
  const url = `https://raw.githubusercontent.com/${upstream}/${commit}/${pin.path}`;
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
  assert.equal(response.status, 200, `pinned upstream asset unavailable: ${pin.path}`);
  assert.equal(new URL(response.url).origin, 'https://raw.githubusercontent.com');
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.length;
    assert.ok(total <= pin.bytes && total <= MAX_ASSET_BYTES, 'pinned asset exceeded exact byte cap');
    chunks.push(Buffer.from(chunk));
  }
  const bytes = Buffer.concat(chunks);
  assert.equal(bytes.length, pin.bytes, `pinned asset byte size changed: ${pin.path}`);
  assert.equal(gitBlobSha1(bytes), pin.gitBlob, `pinned Git blob changed: ${pin.path}`);
  return bytes;
}

async function main() {
  assertIdentity(process.env);
  assert.ok(!existsSync(root), 'refusing to overwrite a prior nmaJS pilot stage');
  mkdirSync(path.dirname(root), { recursive: true });
  mkdirSync(root, { recursive: false });
  let totalBytes = 0;
  const staged = [];
  for (const pin of pins) {
    const bytes = await readPinnedAsset(pin);
    totalBytes += bytes.length;
    assert.ok(totalBytes <= MAX_TOTAL_BYTES, 'total pinned source stage limit exceeded');
    const destination = path.resolve(root, ...pin.target.split('/'));
    assert.ok(destination.startsWith(root + path.sep));
    mkdirSync(path.dirname(destination), { recursive: true });
    writeFileSync(destination, bytes, { flag: 'wx' });
    staged.push({ ...pin, sha256: createHash('sha256').update(bytes).digest('hex') });
  }
  const manifest = {
    schema: 'crystaldeveloper.nmajs-runtime-stage.v1',
    sourceCommit: process.env.GITHUB_SHA,
    upstreamRepository: upstream,
    upstreamCommit: commit,
    upstreamTree: tree,
    assets: staged,
    totalBytes,
    privatePilotOnly: true,
    licenseScope: 'Private pilot only; verify exact LAPACK/GCC notices and GCC Runtime Library Exception eligibility before any distribution.',
  };
  writeFileSync(path.join(root, 'runtime-stage.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ state: 'pinned-nmajs-assets-staged', upstreamCommit: commit, fileCount: staged.length, totalBytes }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
