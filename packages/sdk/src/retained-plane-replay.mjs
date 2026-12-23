// Native-only exact-version replay. Inspection never opens a catalogue or runs an operator.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { canonical, freeze } from '../../imports/src/json.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { inspectRetainedPlaneObservation, runRetainedPlaneStudy } from '../../../apps/headless/src/retained-plane-project.ts';
import { openRetainedCatalogue } from '../../../apps/headless/src/retained-structure-host.ts';
import { projectVerifiedRetainedGeometry } from '../../chains/src/retained-geometry-projection.ts';

const root = new URL('../../../', import.meta.url);
const packDirectory = 'apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/';
const manifestSHA256 = '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3';
const tolerance = Object.freeze({ relative: 1e-9, scaleFloor: 1, scope: 'finite-plane-numeric-fields' });
// Fixed first-party runtime import graph, including the verifier and its source provider.
// Type-only imports and platform libraries are outside this inventory.
const sourcePaths = [
  'apps/headless/src/project-import-compat.ts',
  'apps/headless/src/project-research-package.ts',
  'apps/headless/src/retained-plane-project.ts',
  'apps/headless/src/retained-structure-host.ts',
  'dataviewer/crystal/lattice.mjs',
  'dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-contract.mjs',
  'dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-core.mjs',
  'literature-pipeline/adopted-pin.json',
  'literature-pipeline/facts.json',
  'literature-pipeline/sources.json',
  'packages/chains/src/chain-executor.ts',
  'packages/chains/src/retained-geometry-projection.ts',
  'packages/chains/src/retained-reciprocal-plane.ts',
  'packages/chains/src/sha256.ts',
  'packages/contracts/src/json.ts',
  'packages/core/src/composition.ts',
  'packages/core/src/formula.ts',
  'packages/core/src/material-flow.ts',
  'packages/core/src/process.ts',
  'packages/core/src/properties.ts',
  'packages/core/src/rational.ts',
  'packages/core/src/reaction-matrix.ts',
  'packages/core/src/reaction.ts',
  'packages/core/src/species.ts',
  'packages/core/src/structures.ts',
  'packages/data/src/catalogue.ts',
  'packages/data/src/literature-reference.ts',
  'packages/data/src/pack.ts',
  'packages/data/src/planning-reference-audit.ts',
  'packages/data/src/property-reference.ts',
  'packages/data/src/reference-extension.ts',
  'packages/data/src/retained-structure.ts',
  'packages/data/src/shared-material-study.ts',
  'packages/economics/src/decimal.ts',
  'packages/economics/src/evaluate.ts',
  'packages/economics/src/replan.ts',
  'packages/economics/src/scenario.ts',
  'packages/imports/src/json.ts',
  'packages/planner/src/index.ts',
  'packages/planner/src/search.ts',
  'packages/projects/src/owned-project-contracts.ts',
  'packages/projects/src/research-native-synthetic-pack.ts',
  'packages/projects/src/research-package-dependencies.ts',
  'packages/projects/src/research-package.ts',
  'packages/projects/src/store.ts',
  'packages/runner/src/scheduler.ts',
  'packages/sdk/src/retained-plane-replay.mjs',
  'recipe-pipeline/semantic-review.ts',
  'reference-pipeline/adopted-pins.json',
  'reference-pipeline/facts.json',
  'reference-pipeline/planning-assumptions.json'
];
const fail = code => Object.assign(Error('Retained plane replay unavailable.'), { code });
const check = value => { if (!value) throw fail('VALIDATION_FAILED'); };
const exact = (v, keys) => check(v && typeof v === 'object' && !Array.isArray(v) &&
  Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k)));
const digest = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const hash = v => createHash('sha256').update(canonical(v)).digest('hex');
const bytesHash = v => createHash('sha256').update(v).digest('hex');
const active = signal => { if (signal?.aborted) throw fail('CANCELLED'); };
const bound = v => inspectJson(v, { maxBytes: 2097152, maxDepth: 40, maxNodes: 100000 });
const baselineKind = 'retained-jarvis-plane-version-bound@1';
const resultKind = 'retained-jarvis-plane-replay@1';
const issuedBaselines = new WeakSet(), issuedResults = new WeakSet();
export const isIssuedRetainedPlaneBaseline = value => !!value && typeof value === 'object' && issuedBaselines.has(value);
export const isIssuedRetainedPlaneReplay = value => !!value && typeof value === 'object' && issuedResults.has(value);

/** Read only the fixed first-party graph, pinned data pack and Node executable. */
export async function inspectRetainedPlaneRuntime({ signal } = {}) {
  active(signal);
  if (process.env.NODE_OPTIONS || ![[], ['--experimental-strip-types']].some(a => canonical(a) === canonical(process.execArgv)))
    throw fail('RUNTIME_MISMATCH');
  try {
    const sources = {};
    for (const path of sourcePaths) {
      active(signal);
      const url = new URL(path, root), info = await stat(url);
      if (!info.isFile() || info.size > 4194304) throw Error();
      sources[path] = bytesHash(await readFile(url, { signal }));
    }
    const manifestBytes = await readFile(new URL(packDirectory + 'manifest.json', root), { signal });
    if (manifestBytes.length > 262144 || bytesHash(manifestBytes) !== manifestSHA256) throw Error();
    const manifest = JSON.parse(manifestBytes.toString('utf8')), shards = {};
    if (manifest.shards.length !== 15) throw Error();
    for (const shard of manifest.shards) {
      active(signal);
      if (!/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.json$/.test(shard.path) ||
          !digest(shard.sha256) || !Number.isSafeInteger(shard.bytes) || shard.bytes > 1048576 || Object.hasOwn(shards, shard.path)) throw Error();
      const url = new URL(packDirectory + shard.path, root), info = await stat(url);
      if (!info.isFile() || info.size !== shard.bytes) throw Error();
      const actual = bytesHash(await readFile(url, { signal }));
      if (actual !== shard.sha256) throw Error();
      shards[shard.path] = actual;
    }
    const executable = createHash('sha256');
    for await (const chunk of createReadStream(process.execPath)) { active(signal); executable.update(chunk); }
    active(signal);
    return freeze({ format: 'retained-jarvis-plane-native-runtime@1', node: process.version, platform: process.platform,
      arch: process.arch, nodeSHA256: executable.digest('hex'), execArgv: [...process.execArgv],
      sources, pack: { manifestSHA256, shards }, scope: 'fixed first-party sources, pack and Node executable; OS libraries and loaded-byte attestation unbound' });
  } catch (error) {
    active(signal);
    throw fail('DEPENDENCY_UNAVAILABLE');
  }
}

function runtimeShape(runtime) {
  exact(runtime, ['format','node','platform','arch','nodeSHA256','execArgv','sources','pack','scope']);
  check(runtime.format === 'retained-jarvis-plane-native-runtime@1' && typeof runtime.node === 'string' &&
    typeof runtime.platform === 'string' && typeof runtime.arch === 'string' && digest(runtime.nodeSHA256) &&
    [[], ['--experimental-strip-types']].some(a => canonical(a) === canonical(runtime.execArgv)) &&
    runtime.scope === 'fixed first-party sources, pack and Node executable; OS libraries and loaded-byte attestation unbound');
  exact(runtime.sources, sourcePaths);
  check(Object.values(runtime.sources).every(digest));
  exact(runtime.pack, ['manifestSHA256','shards']);
  check(runtime.pack.manifestSHA256 === manifestSHA256 && runtime.pack.shards &&
    Object.keys(runtime.pack.shards).length === 15 &&
    Object.entries(runtime.pack.shards).every(([p, h]) => /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.json$/.test(p) && digest(h)));
}

/** Inert validation only. A self-consistent baseline remains caller-unverified. */
export async function inspectRetainedPlaneBaseline(raw) {
  bound(raw);
  exact(raw, ['kind','trust','selection','observation','runtime','tolerance','sha256']);
  check(raw.kind === baselineKind && raw.trust === 'caller-unverified' && canonical(raw.tolerance) === canonical(tolerance));
  runtimeShape(raw.runtime);
  await inspectRetainedPlaneObservation(raw.selection, raw.observation);
  const { sha256, ...body } = raw;
  check(digest(sha256) && hash(body) === sha256);
  return freeze(JSON.parse(JSON.stringify(raw)));
}

/** Create a fresh native baseline. Existing project records cannot be upgraded. */
export async function retainRetainedPlaneVersionedStudy(selection, { signal } = {}) {
  active(signal);
  inspectJson(selection, { maxBytes: 2048, maxDepth: 4, maxNodes: 12 });
  const captured = freeze(JSON.parse(JSON.stringify(selection)));
  const runtime = await inspectRetainedPlaneRuntime({ signal });
  const catalogue = await openRetainedCatalogue(signal);
  const observation = await runRetainedPlaneStudy(catalogue, captured, signal);
  const after = await inspectRetainedPlaneRuntime({ signal });
  if (canonical(runtime) !== canonical(after)) throw fail('RUNTIME_MISMATCH');
  const body = { kind: baselineKind, trust: 'caller-unverified', selection: captured, observation, runtime, tolerance };
  active(signal);
  const baseline = await inspectRetainedPlaneBaseline({ ...body, sha256: hash(body) });
  active(signal);
  issuedBaselines.add(baseline);
  return baseline;
}

/** Preflight checks actual installed resources and source projection before execution. */
async function prepareReplay(raw, signal) {
  active(signal);
  const baseline = await inspectRetainedPlaneBaseline(raw);
  const runtime = await inspectRetainedPlaneRuntime({ signal });
  if (canonical(runtime) !== canonical(baseline.runtime)) throw fail('RUNTIME_MISMATCH');
  const catalogue = await openRetainedCatalogue(signal);
  const projection = await projectVerifiedRetainedGeometry(catalogue, {
    structureIds: [baseline.selection.structureId], millerIndices: baseline.selection.millerIndices }, signal);
  if (projection.entries[0]?.status !== 'projected' ||
      canonical(projection.entries[0]) !== canonical(baseline.observation.result.inputs.projection)) throw fail('INPUT_MISMATCH');
  active(signal);
  return { baseline, runtime, catalogue };
}
export async function preflightRetainedPlaneReplay(raw, { signal } = {}) {
  const { baseline } = await prepareReplay(raw, signal);
  return freeze({ state: 'input-and-runtime-matched', baselineSHA256: baseline.sha256,
    projectionSHA256: baseline.observation.result.inputs.projection.bindingSHA256, executed: false });
}

function compare(original, fresh) {
  const a = original.result, b = fresh.result;
  check(a.inputsSHA256 === b.inputsSHA256 && a.definitionSHA256 === b.definitionSHA256);
  const left = a.outputs[0].artifact, right = b.outputs[0].artifact;
  let maxScaledDelta = 0, within = true;
  function visit(x, y) {
    if (typeof x === 'number' && typeof y === 'number') {
      const delta = Math.abs(x - y) / Math.max(tolerance.scaleFloor, Math.abs(x), Math.abs(y));
      if (!Number.isFinite(delta)) { within = false; return; }
      maxScaledDelta = Math.max(maxScaledDelta, delta);
      if (delta > tolerance.relative) within = false;
    } else if (Array.isArray(x) && Array.isArray(y) && x.length === y.length) x.forEach((v, i) => visit(v, y[i]));
    else if (x && y && typeof x === 'object' && typeof y === 'object' && !Array.isArray(x) && !Array.isArray(y) &&
      canonical(Object.keys(x).sort()) === canonical(Object.keys(y).sort())) Object.keys(x).forEach(k => visit(x[k], y[k]));
    else if (x !== y) within = false;
  }
  visit(left.value, right.value);
  return { grade: !within ? 'outside-tolerance' : left.sha256 === right.sha256 ? 'exact-result-identity' : 'engineering-tolerance',
    originalArtifactSHA256: left.sha256, freshArtifactSHA256: right.sha256, maxScaledDelta, tolerance };
}

/** Explicit execution only. A successful preflight never executes by itself. */
export async function replayRetainedPlaneVersionedStudy(raw, { signal } = {}) {
  const { baseline, runtime, catalogue } = await prepareReplay(raw, signal);
  active(signal);
  const fresh = await runRetainedPlaneStudy(catalogue, baseline.selection, signal);
  await inspectRetainedPlaneObservation(baseline.selection, fresh);
  const after = await inspectRetainedPlaneRuntime({ signal });
  if (canonical(runtime) !== canonical(after)) throw fail('RUNTIME_MISMATCH');
  const body = { kind: resultKind, trust: 'caller-unverified', baselineSHA256: baseline.sha256,
    fresh, runtime, comparison: compare(baseline.observation, fresh), scientificQualification: false };
  active(signal);
  const result = await inspectRetainedPlaneReplayResult({ ...body, sha256: hash(body) }, baseline);
  active(signal);
  issuedResults.add(result);
  return result;
}

/** Validate separate replay evidence without execution or runtime discovery. */
export async function inspectRetainedPlaneReplayResult(raw, original) {
  const baseline = await inspectRetainedPlaneBaseline(original);
  bound(raw);
  exact(raw, ['kind','trust','baselineSHA256','fresh','runtime','comparison','scientificQualification','sha256']);
  check(raw.kind === resultKind && raw.trust === 'caller-unverified' && raw.baselineSHA256 === baseline.sha256 &&
    raw.scientificQualification === false && canonical(raw.runtime) === canonical(baseline.runtime));
  await inspectRetainedPlaneObservation(baseline.selection, raw.fresh);
  check(canonical(raw.fresh.result.inputs) === canonical(baseline.observation.result.inputs) &&
    canonical(raw.comparison) === canonical(compare(baseline.observation, raw.fresh)));
  const { sha256, ...body } = raw;
  check(digest(sha256) && hash(body) === sha256);
  return freeze(JSON.parse(JSON.stringify(raw)));
}
