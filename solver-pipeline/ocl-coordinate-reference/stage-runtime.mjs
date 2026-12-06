import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { stageSolverPackages } from '../../../scripts/stage-solver-packages.mjs';
import { readProbeIdentity } from './identity.mjs';

const sha256 = value => createHash('sha256').update(value).digest('hex');
const OUT = 'ocl-coordinate-reference-evidence';
const PROTOCOL = 'solver-pipeline/ocl-coordinate-reference/protocol.json';

function writeReport(name, value) {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(path.join(OUT, name), JSON.stringify(value, null, 2) + '\n', { flag: 'w', mode: 0o600 });
}

function safeStageRoot(identity) {
  const runnerTemp = path.resolve(process.env.RUNNER_TEMP);
  const stat = lstatSync(runnerTemp);
  assert.ok(stat.isDirectory() && !stat.isSymbolicLink(), 'RUNNER_TEMP must be an ordinary directory');
  const root = path.resolve(runnerTemp, `ocl-coordinate-reference-${identity.runId}-${identity.attempt}`);
  const relative = path.relative(runnerTemp, root);
  assert.ok(relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
  assert.equal(existsSync(root), false, 'refusing to overwrite a prior private OCL stage');
  return { root, relative };
}

async function main() {
  const identity = readProbeIdentity();
  const protocolBytes = readFileSync(PROTOCOL);
  const sourceManifest = JSON.parse(readFileSync('solver-pipeline/packages.json', 'utf8'));
  assert.equal(sourceManifest.schema, 1);
  const matches = sourceManifest.packages.filter(item => item.name === 'openchemlib');
  assert.equal(matches.length, 1);
  const pin = matches[0];
  assert.equal(pin.version, '9.26.0');
  assert.equal(pin.url, 'https://registry.npmjs.org/openchemlib/-/openchemlib-9.26.0.tgz');
  assert.equal(pin.integrity, 'sha512-pbB641c9ykhZC8eRjqQzaaYhMOWiyp2RTsZo/fvgw7fie6fvMkgzsSvK+6/ERSOTZzyZ4X8ukhJG/MxI7aGFMA==');
  assert.equal(pin.license, 'BSD-3-Clause');
  assert.deepEqual(pin.members, {
    'package/dist/openchemlib.js': 'openchemlib.js',
    'package/dist/resources.json': 'resources.json',
    'package/LICENSE': 'openchemlib-LICENSE.txt',
  });
  const { root, relative } = safeStageRoot(identity);
  mkdirSync(root, { recursive: false, mode: 0o700 });
  const manifestPath = path.join(root, 'ocl-only-manifest.json');
  writeFileSync(manifestPath, JSON.stringify({ schema: 1, packages: [pin] }) + '\n', { flag: 'wx', mode: 0o600 });
  const base = { schema: 1, source: identity, sourceKind: 'first-party OCL 9.26.0 package-pipeline pin',
    protocolSha256: sha256(protocolBytes), stageRootRelativeToRunnerTemp: relative };
  try {
    await stageSolverPackages(root, manifestPath);
    const packageEvidenceBytes = readFileSync(path.join(root, 'assets/solvers/packages.json'));
    const packageEvidence = JSON.parse(packageEvidenceBytes.toString('utf8'));
    assert.equal(packageEvidence.sourceCommit, identity.commit);
    assert.equal(packageEvidence.workflowRunId, identity.runId);
    assert.equal(packageEvidence.packages.length, 1);
    const pkg = packageEvidence.packages[0];
    assert.equal(pkg.name, 'openchemlib');
    assert.equal(pkg.version, '9.26.0');
    assert.equal(pkg.integrity, pin.integrity);
    assert.equal(pkg.files.length, 3);
    const files = pkg.files.map(file => {
      assert.match(file.sha256, /^[a-f0-9]{64}$/u);
      assert.ok(Number.isSafeInteger(file.bytes) && file.bytes > 0);
      const sourcePath = path.join(root, file.publishedPath);
      const stat = lstatSync(sourcePath);
      assert.ok(stat.isFile() && !stat.isSymbolicLink());
      const bytes = readFileSync(sourcePath);
      assert.equal(bytes.length, file.bytes);
      assert.equal(sha256(bytes), file.sha256);
      return { publishedPath: file.publishedPath, bytes: file.bytes, sha256: file.sha256 };
    });
    const stageReport = { ...base, state: 'staged', packageIntegrity: pin.integrity,
      packageEvidenceSha256: sha256(packageEvidenceBytes), files,
      notice: 'Original package LICENSE is retained in RUNNER_TEMP; no package archive or runtime bytes are uploaded.' };
    writeReport('stage.json', stageReport);
    process.stdout.write(JSON.stringify({ state: stageReport.state, runId: identity.runId,
      assetCount: files.length, protocolSha256: stageReport.protocolSha256 }) + '\n');
  } catch {
    writeReport('stage.json', { ...base, state: 'failed', failureCategory: 'pinned-stage-or-integrity-check-failed' });
    throw new Error('pinned OpenChemLib stage failed; see bounded stage evidence');
  }
}

main().catch(error => {
  process.stderr.write((error instanceof Error ? error.message : 'stage identity failed') + '\n');
  process.exitCode = 1;
});
