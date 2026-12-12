import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertDataViewerPublisherIdentity } from './solver-publisher-identity.mjs';
import { publishNmaJsRuntime } from './publish-nmajs-runtime.mjs';
import { publishOpenMMRuntime } from './publish-openmm-runtime.mjs';
import { stageWebgpuQPublicRuntime } from './stage-webgpu-q-public-runtime.mjs';
import { publishLammpsRuntime } from './publish-lammps-runtime.mjs';

const identity = assertDataViewerPublisherIdentity();
const runnerTempValue = process.env.RUNNER_TEMP;
assert.ok(typeof runnerTempValue === 'string' && runnerTempValue.trim().length > 0 && path.isAbsolute(runnerTempValue), 'RUNNER_TEMP must be a nonempty absolute hosted-runner path');
const runnerTemp = path.resolve(runnerTempValue);
const stageRoot = path.resolve(runnerTemp, `public-solver-runtimes-${identity.runId}-${identity.attempt}`);
const relative = path.relative(runnerTemp, stageRoot);
assert.ok(relative && !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
assert.equal(existsSync(stageRoot), false, 'refusing to overwrite a prior solver source stage');
mkdirSync(path.join(stageRoot, 'assets/solvers'), { recursive: true, mode: 0o700 });

const engines = {
  nmajs: await publishNmaJsRuntime(stageRoot),
  openmm: await publishOpenMMRuntime(stageRoot),
  webgpuQ: await stageWebgpuQPublicRuntime(stageRoot),
  lammps: await publishLammpsRuntime(stageRoot),
};
const molstarOutput = execFileSync('/usr/bin/python3',
  ['-I', '-B', 'scripts/stage-molstar-tmalign-runtime.py', stageRoot],
  { cwd: process.cwd(), encoding: 'utf8', env: process.env, stdio: ['ignore', 'pipe', 'inherit'] });
engines.molstar = JSON.parse(molstarOutput);
assert.equal(engines.molstar.directory, 'assets/solvers/molstar-5.13.0');
assert.equal(engines.molstar.upstreamVersion, '5.13.0');
assert.equal(engines.molstar.moduleCount, 12);
assert.equal(engines.molstar.licenseIncluded, true);
const manifest = { schema: 'crystaldeveloper.public-solver-runtime-stage.v1', source: identity,
  stagingRoot: stageRoot, stagingRootRelativeToRunnerTemp: relative,
  acquisition: 'Exact source commits, Git blob hashes, official runtime file lengths/SHA-256 pins, and original notices are checked on the standard hosted release runner. Upstream source is not executed locally; webgpu-q CPU source is bundled in this hosted build.',
  engines };
const bytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
assert.ok(bytes.length <= 256 * 1024, 'public solver stage manifest exceeds bound');
writeFileSync(path.join(stageRoot, 'stage-manifest.json'), bytes, { flag: 'wx', mode: 0o600 });
const evidenceDir = path.resolve('dataviewer-evidence');
mkdirSync(evidenceDir, { recursive: true });
writeFileSync(path.join(evidenceDir, 'solver-runtime-stage.json'), JSON.stringify({ ...manifest,
  stagingRoot: 'redacted-runner-temp-path', stageManifestSha256: createHash('sha256').update(bytes).digest('hex') }, null, 2) + '\n');
console.log(JSON.stringify({ state: 'public-solver-runtimes-staged', sourceCommit: identity.commit,
  nmajsFiles: engines.nmajs.files.length, openmmFiles: engines.openmm.files.length,
  webgpuQSourceFiles: engines.webgpuQ.sourceFileCount, webgpuQBundleSha256: engines.webgpuQ.bundle?.sha256,
  lammpsFiles: engines.lammps.files.length, lammpsSourceArchiveSha256: engines.lammps.retainedSourcePacket.archiveSha256,
  molstarFiles: engines.molstar.files.length, molstarModuleCount: engines.molstar.moduleCount,
  molstarRuntimeManifestSha256: engines.molstar.runtimeManifestSha256 }));
