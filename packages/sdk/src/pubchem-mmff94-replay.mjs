// Native SDK. Inspection is inert. Only the two explicit execution exports run a worker.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { canonical, freeze } from '../../imports/src/json.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { createPubChemMMFF94Study, inspectPubChemMMFF94Study } from '../../chains/src/pubchem-mmff94-study.ts';
import { runPubChemMMFF94Selection } from './pubchem-mmff94-native.mjs';
import { inspectPubChemIdentityCapture } from './pubchem-identity.mjs';
import { preparePubChemMMFF94Selection } from './pubchem-solver-selection.mjs';

const hash = value => createHash('sha256').update(canonical(value)).digest('hex');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = code => Object.assign(new Error(code), { code });
const check = value => { if (!value) throw fail('VALIDATION_FAILED'); };
const exact = (value, keys) => check(value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
const pinnedAssets = Object.freeze({
  'openchemlib.js': '2d7fb693bc4ee83dbc8d3a2fd3cd7edcc0195ac2af3b5daac948b4f99cede4b3',
  'resources.json': 'd2741130d5a5546aeebebc43eb3dac937881b04755fefe5925e4b228a56bee14'
});
// Bind the maintained calculation and request/validation code. OS shared libraries
// are outside this identity. Paths are fixed, never supplied by a study.
const legacySourcePaths = [
  'apps/headless/src/native-pubchem-mmff94-worker.mjs',
  'dataviewer/solvers/adapters/openchemlib-input.mjs',
  'dataviewer/solvers/adapters/openchemlib-single.mjs',
  'dataviewer/solvers/adapters/openchemlib-ensemble-core.mjs',
  'dataviewer/solvers/adapter-contract.mjs',
  'dataviewer/solvers/adapters/molstar-view-contract.mjs',
  'packages/sdk/src/pubchem-mmff94-native.mjs',
  'packages/sdk/src/pubchem-mmff94-replay.mjs',
  'packages/sdk/src/pubchem-solver-selection.mjs',
  'packages/sdk/src/pubchem-identity.mjs',
  'packages/chains/src/pubchem-mmff94-study.ts',
  'packages/chains/src/pubchem-mmff94-selection.ts',
  'packages/chains/src/pubchem-identity.ts',
  'packages/chains/src/sha256.ts',
  'packages/imports/src/json.ts',
  'packages/contracts/src/json.ts',
  'dataviewer/solvers/registry.mjs',
  'dataviewer/solvers/pubchem-profiles.mjs'
];
// Fixed first-party graph for the native entry and its explicitly launched worker.
// The previous list is retained only to inspect old records without upgrading them.
const sourcePaths = [
  'apps/headless/src/native-pubchem-mmff94-worker.mjs',
  'dataviewer/solvers/adapter-contract.mjs',
  'dataviewer/solvers/adapters/molstar-view-contract.mjs',
  'dataviewer/solvers/adapters/openchemlib-ensemble-core.mjs',
  'dataviewer/solvers/adapters/openchemlib-input.mjs',
  'dataviewer/solvers/adapters/openchemlib-single.mjs',
  'dataviewer/solvers/pubchem-profiles.mjs',
  'dataviewer/solvers/public-runtime-availability.mjs',
  'packages/chains/src/pubchem-identity.ts',
  'packages/chains/src/pubchem-mmff94-selection.ts',
  'packages/chains/src/pubchem-mmff94-study.ts',
  'packages/chains/src/sha256.ts',
  'packages/contracts/src/json.ts',
  'packages/imports/src/json.ts',
  'packages/sdk/src/pubchem-identity.mjs',
  'packages/sdk/src/pubchem-mmff94-native.mjs',
  'packages/sdk/src/pubchem-mmff94-replay.mjs',
  'packages/sdk/src/pubchem-solver-selection.mjs'
];
const root = new URL('../../../', import.meta.url);
const tolerance = Object.freeze({ energyKcalMol: 1e-4, coordinateAngstrom: 2e-6 });
const kind = 'pubchem-mmff94-version-bound-study@1';
function cancelled(signal) { if (signal?.aborted) throw fail('CANCELLED'); }
async function executableHash() {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(process.execPath)) h.update(chunk);
  return h.digest('hex');
}
/** Verify installed pinned resources. Missing resources never trigger acquisition. */
export async function inspectMMFF94ReplayRuntime({ signal } = {}) {
  cancelled(signal);
  if (process.execArgv.length !== 0) throw fail('RUNTIME_MISMATCH');
  let assets, sources, nodeSHA256;
  try {
    assets = {};
    for (const [name, expected] of Object.entries(pinnedAssets)) {
      const url = new URL('assets/solvers/' + name, root);
      const expectedSize = name === 'openchemlib.js' ? 1101184 : 1351963;
      if ((await stat(url)).size !== expectedSize) throw Error();
      const bytes = await readFile(url);
      if (digest(bytes) !== expected) throw Error();
      assets[name] = expected;
    }
    sources = {};
    for (const path of sourcePaths) {
      const url = new URL(path, root);
      if ((await stat(url)).size > 4 * 1024 * 1024) throw Error();
      sources[path] = digest(await readFile(url));
    }
    nodeSHA256 = await executableHash();
  } catch { throw fail('DEPENDENCY_UNAVAILABLE'); }
  cancelled(signal);
  return freeze({ format: 'mmff94-native-runtime@2', node: process.version, platform: process.platform,
    arch: process.arch, nodeSHA256, execArgv: [], assets, sources,
    scope: 'pinned OCL assets, Node executable and fixed native first-party source graph; OS libraries unbound' });
}
/** Explicitly create a new native baseline. Legacy studies cannot acquire a runtime claim retroactively. */
export async function retainPubChemMMFF94VersionedStudy(capture, cid, { signal } = {}) {
  cancelled(signal);
  const snapshot = (await inspectPubChemIdentityCapture(capture)).capture;
  const selection = await preparePubChemMMFF94Selection(snapshot, cid);
  if (selection.status !== 'input-ready') throw fail('INPUT_INELIGIBLE');
  const runtime = await inspectMMFF94ReplayRuntime({ signal });
  const run = await runPubChemMMFF94Selection(snapshot, cid, { signal });
  cancelled(signal);
  const after = await inspectMMFF94ReplayRuntime({ signal });
  if (canonical(runtime) !== canonical(after)) throw fail('RUNTIME_MISMATCH');
  const study = await createPubChemMMFF94Study(snapshot, cid, selection.input, run.result);
  check(run.binding.captureSHA256 === study.binding.captureSHA256 &&
    run.binding.inputSHA256 === study.binding.inputSHA256 && run.binding.propertiesSHA256 === study.binding.propertiesSHA256);
  const body = { kind, trust: 'caller-unverified', study, runtime, tolerance };
  return freeze({ ...body, sha256: hash(body) });
}
/** Inert integrity inspection. No runtime discovery, provider request or worker. */
export async function inspectPubChemMMFF94ReplayBaseline(raw) {
  inspectJson(raw, { maxBytes: 2097152, maxDepth: 40, maxNodes: 100000, maxArrayLength: 10000 });
  exact(raw, ['kind','trust','study','runtime','tolerance','sha256']);
  check(raw.kind === kind && raw.trust === 'caller-unverified' && canonical(raw.tolerance) === canonical(tolerance));
  const study = await inspectPubChemMMFF94Study(raw.study);
  exact(raw.runtime, ['format','node','platform','arch','nodeSHA256','execArgv','assets','sources','scope']);
  check(['mmff94-native-runtime@1','mmff94-native-runtime@2'].includes(raw.runtime.format) && /^[a-f0-9]{64}$/.test(raw.runtime.nodeSHA256) &&
    typeof raw.runtime.node === 'string' && typeof raw.runtime.platform === 'string' && typeof raw.runtime.arch === 'string' &&
    canonical(raw.runtime.execArgv) === '[]' && canonical(raw.runtime.assets) === canonical(pinnedAssets));
  exact(raw.runtime.sources, raw.runtime.format === 'mmff94-native-runtime@1' ? legacySourcePaths : sourcePaths);
  check(Object.values(raw.runtime.sources).every(v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)));
  const { sha256, ...body } = raw;
  check(hash(body) === sha256);
  return freeze({ ...body, study, sha256 });
}
function coordinates(result) {
  const lines = result.structure.data.trim().split(/\r?\n/);
  check(/^\d+$/.test(lines[0]) && Number(lines[0]) === lines.length - 2);
  return lines.slice(2).map(line => {
    const [label, ...values] = line.trim().split(/\s+/);
    const xyz = values.map(Number);
    check(/^[A-Z][a-z]?$/.test(label) && xyz.length === 3 && xyz.every(Number.isFinite));
    return { label, xyz };
  });
}
function compareStudies(study, fresh) {
  check(study.cid === fresh.cid && study.binding.captureSHA256 === fresh.binding.captureSHA256 &&
    study.binding.inputSHA256 === fresh.binding.inputSHA256 && study.binding.propertiesSHA256 === fresh.binding.propertiesSHA256);
  const energy = r => r.metrics.find(m => m.label === 'Minimized MMFF94 total energy')?.value;
  const delta = Math.abs(energy(study.result) - energy(fresh.result));
  const a = coordinates(study.result), b = coordinates(fresh.result);
  const labelsMatch = a.length === b.length && a.every((atom, i) => atom.label === b[i].label);
  const coordinateDelta = labelsMatch ? Math.max(0, ...a.flatMap((atom, i) =>
    atom.xyz.map((v, j) => Math.abs(v - b[i].xyz[j])))) : null;
  const method = r => {
    const { engine, version, method, forceFieldTable, conformerSeed, maxIterations, funcTol, gradTol,
      initialGeometry, energyUnits, coordinateUnits } = r.provenance;
    return { engine, version, method, forceFieldTable, conformerSeed, maxIterations, funcTol, gradTol,
      initialGeometry, energyUnits, coordinateUnits };
  };
  const methodMatches = canonical(method(study.result)) === canonical(method(fresh.result));
  const withinTolerance = methodMatches && labelsMatch && Number.isFinite(delta) && delta <= tolerance.energyKcalMol &&
    coordinateDelta !== null && coordinateDelta <= tolerance.coordinateAngstrom;
  return { grade: !withinTolerance ? 'outside-tolerance' :
      study.binding.resultSHA256 === fresh.binding.resultSHA256 ? 'exact-result-identity' : 'engineering-tolerance',
      methodMatches, labelsMatch, energyDeltaKcalMol: delta, coordinateDeltaAngstrom: coordinateDelta,
      tolerance, originalResultSHA256: study.binding.resultSHA256, freshResultSHA256: fresh.binding.resultSHA256 };
}
/** Inert receipt inspection against the selected original baseline. */
export async function inspectPubChemMMFF94ReplayResult(raw, original) {
  const baseline = await inspectPubChemMMFF94ReplayBaseline(original);
  inspectJson(raw, { maxBytes: 2097152, maxDepth: 40, maxNodes: 100000, maxArrayLength: 10000 });
  exact(raw, ['kind','trust','originalBaselineSHA256','originalStudySHA256','freshStudy','runtime',
    'comparison','scientificQualification','sha256']);
  check(raw.kind === 'pubchem-mmff94-replay-result@1' && raw.trust === 'caller-unverified' &&
    raw.scientificQualification === false && raw.originalBaselineSHA256 === baseline.sha256 &&
    raw.originalStudySHA256 === baseline.study.sha256 && canonical(raw.runtime) === canonical(baseline.runtime));
  const freshStudy = await inspectPubChemMMFF94Study(raw.freshStudy);
  check(canonical(raw.comparison) === canonical(compareStudies(baseline.study, freshStudy)));
  const { sha256, ...body } = raw;
  check(hash(body) === sha256);
  return freeze({ ...body, freshStudy, sha256 });
}
/** Explicit fresh execution from the retained capture. The original remains unchanged. */
export async function replayPubChemMMFF94VersionedStudy(raw, { signal } = {}) {
  cancelled(signal);
  const baseline = await inspectPubChemMMFF94ReplayBaseline(raw);
  // Legacy records remain inspectable, but cannot acquire the new closure claim.
  if (baseline.runtime.format !== 'mmff94-native-runtime@2') throw fail('RUNTIME_MISMATCH');
  const runtime = await inspectMMFF94ReplayRuntime({ signal });
  if (canonical(runtime) !== canonical(baseline.runtime)) throw fail('RUNTIME_MISMATCH');
  cancelled(signal);
  const { study } = baseline;
  const run = await runPubChemMMFF94Selection(study.capture, study.cid, { signal });
  cancelled(signal);
  const after = await inspectMMFF94ReplayRuntime({ signal });
  if (canonical(runtime) !== canonical(after)) throw fail('RUNTIME_MISMATCH');
  check(run.binding.captureSHA256 === study.binding.captureSHA256 &&
    run.binding.inputSHA256 === study.binding.inputSHA256 && run.binding.propertiesSHA256 === study.binding.propertiesSHA256);
  const fresh = await createPubChemMMFF94Study(study.capture, study.cid, study.input, run.result);
  const body = { kind: 'pubchem-mmff94-replay-result@1', trust: 'caller-unverified',
    originalBaselineSHA256: baseline.sha256, originalStudySHA256: study.sha256,
    freshStudy: fresh, runtime, comparison: compareStudies(study, fresh), scientificQualification: false };
  cancelled(signal);
  return freeze({ ...body, sha256: hash(body) });
}
