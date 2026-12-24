// Exact-version replay for one live-issued retained CAFES field observation.
// Serialized baselines remain inert and cannot be passed to the replay method.
import { createHash } from 'node:crypto';
import { readFile, lstat } from 'node:fs/promises';
import { canonical, freeze } from '../../imports/src/json.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { inspectNativeCafesCatalogueField } from './cafes-catalogue-derived.mjs';

const root = new URL('../../../', import.meta.url);
const profilePath = 'solver-pipeline/hosted-cafes-retained-cohort/runtime-graph.json';
const modulePath = 'packages/sdk/src/cafes-field-native-replay.mjs';
const cataloguePath = 'electronic-pipeline/fixtures/cafes-qm9/catalogue/catalogue.json';
const reportPath = 'electronic-pipeline/fixtures/cafes-qm9/catalogue/stage-report.json';
const catalogueSHA256 = '26b7860c82a274ba178cccde5063534b14dde1dd4539217c4be0fad28dbedc6d';
const reportSHA256 = '0b12fdd27ba24c6a47d046a487e77c351fbba393d63a8e4b15ea36fad83b3a9e';
const sourcePattern = /^(packages|tests|apps|dataviewer|electronic-pipeline)\/[A-Za-z0-9_./-]+\.(ts|mjs|json|gz)$/;
const fail = code => { throw Object.assign(Error('CAFES exact-version replay unavailable.'), { code }); };
const active = signal => { if (signal?.aborted) fail('CANCELLED'); };
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const hash = value => createHash('sha256').update(canonical(value)).digest('hex');
const hashBytes = value => createHash('sha256').update(value).digest('hex');
const copy = value => JSON.parse(JSON.stringify(value));
const exact = (value, keys) => {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).sort().join(',') !== [...keys].sort().join(',')) fail('VALIDATION_FAILED');
};
const issuedBaselines = new WeakSet();
const issuedResults = new WeakSet();
const baselineKind = 'cafes-field-native-version-baseline@1';
const resultKind = 'cafes-field-native-version-replay@1';

async function runtimeIdentity(signal, selection) {
  active(signal);
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
      process.env.GITHUB_REPOSITORY !== 'wowo515151/crystal-developer' || process.versions.node !== '24.22.3' ||
      process.env.ImageVersion !== '20261129.29.1' || process.env.NODE_OPTIONS || process.env.NODE_PATH ||
      ![[], ['--experimental-strip-types']].some(args => canonical(args) === canonical(process.execArgv))) fail('RUNTIME_MISMATCH');
  try {
    const profileBytes = await readFile(new URL(profilePath, root), { signal });
    if (profileBytes.length > 262144) fail('RUNTIME_MISMATCH');
    const profile = JSON.parse(profileBytes.toString('utf8'));
    if (profile.schema !== 1 || profile.scope !== 'Ten retained CAFES records plus one exact-version native field replay' ||
        (profile.externalRuntimeImports ?? []).length !== 0 || (profile.unparsedImports ?? []).length !== 0 ||
        !profile.files || typeof profile.files !== 'object' || !digest(profile.files[modulePath]) ||
        profile.files[cataloguePath] !== catalogueSHA256 || profile.files[reportPath] !== reportSHA256 ||
        !digest(profile.files['packages/data/src/cafes-derived-field.mjs']) ||
        !digest(profile.files['apps/headless/src/native-cafes-catalogue-derived.mjs'])) fail('RUNTIME_MISMATCH');
    if (selection) {
      const selectedPayload = `electronic-pipeline/fixtures/cafes-qm9/catalogue/payloads/${selection.sampleId.replace(':', '__')}.json.gz`;
      if (!digest(profile.files[selectedPayload])) fail('RUNTIME_MISMATCH');
    }
    const sourceFiles = {};
    for (const [relative, expected] of Object.entries(profile.files)) {
      active(signal);
      if (!sourcePattern.test(relative) || relative.split('/').includes('..') || !digest(expected)) fail('RUNTIME_MISMATCH');
      const url = new URL(relative, root), info = await lstat(url);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 6 * 1024 * 1024) fail('RUNTIME_MISMATCH');
      const actual = hashBytes(await readFile(url, { signal }));
      if (actual !== expected) fail('RUNTIME_MISMATCH');
      sourceFiles[relative] = actual;
    }
    return freeze({ kind: 'cafes-field-native-runtime@1', profileSHA256: hashBytes(profileBytes), sourceFiles,
      node: process.version, platform: process.platform, arch: process.arch, execArgv: [...process.execArgv],
      runnerImage: process.env.ImageVersion,
      scope: 'exact first-party cohort profile and pinned hosted Node version/image; OS libraries and loaded bytes unbound' });
  } catch (error) {
    active(signal);
    if (error?.code === 'RUNTIME_MISMATCH') throw error;
    fail('DEPENDENCY_UNAVAILABLE');
  }
}

function validateSelection(selection) {
  inspectJson(selection, { maxBytes: 2048, maxDepth: 4, maxNodes: 16 });
  if (!selection || Array.isArray(selection) ||
      !['ccsd-density', 'rhf-mo'].includes(selection.field) ||
      Object.keys(selection).sort().join(',') !== (selection.field === 'rhf-mo' ? 'field,index,indices,sampleId' : 'field,indices,sampleId') ||
      !/^qm9_\d{6}:frame-\d{6}$/.test(selection.sampleId || '') || !Array.isArray(selection.indices) ||
      selection.indices.length < 1 || selection.indices.length > 32 ||
      selection.indices.some(i => !Number.isSafeInteger(i) || i < 0 || i >= 35000) || new Set(selection.indices).size !== selection.indices.length ||
      selection.field === 'rhf-mo' && (!Number.isSafeInteger(selection.index) || selection.index < 1 || selection.index > 256)) fail('VALIDATION_FAILED');
}

function validateBaseline(raw) {
  inspectJson(raw, { maxBytes: 262144, maxDepth: 32, maxNodes: 10000 });
  exact(raw, ['kind', 'version', 'trust', 'selection', 'observation', 'runtime', 'sha256']);
  if (raw.kind !== baselineKind || raw.version !== 1 || raw.trust !== 'caller-unverified' || !digest(raw.sha256)) fail('VALIDATION_FAILED');
  validateSelection(raw.selection);
  exact(raw.runtime, ['kind', 'profileSHA256', 'sourceFiles', 'node', 'platform', 'arch', 'execArgv', 'runnerImage', 'scope']);
  if (raw.runtime.kind !== 'cafes-field-native-runtime@1' || !digest(raw.runtime.profileSHA256) || raw.runtime.runnerImage !== '20261129.29.1' ||
      raw.runtime.scope !== 'exact first-party cohort profile and pinned hosted Node version/image; OS libraries and loaded bytes unbound' ||
      typeof raw.runtime.node !== 'string' || typeof raw.runtime.platform !== 'string' || typeof raw.runtime.arch !== 'string' ||
      ![[], ['--experimental-strip-types']].some(args => canonical(args) === canonical(raw.runtime.execArgv)) ||
      !raw.runtime.sourceFiles || Object.values(raw.runtime.sourceFiles).some(value => !digest(value))) fail('VALIDATION_FAILED');
  const { sha256, ...body } = raw;
  if (hash(body) !== sha256) fail('DATA_CORRUPT');
}

/** Create a baseline only from a fresh native evaluator call in this process. */
export async function issueCafesFieldNativeBaseline(selection, { signal } = {}) {
  validateSelection(selection); active(signal);
  const captured = freeze(copy(selection));
  const before = await runtimeIdentity(signal, captured);
  const observation = await inspectNativeCafesCatalogueField(captured, signal);
  active(signal);
  const after = await runtimeIdentity(signal, captured);
  const selectedPayload = `electronic-pipeline/fixtures/cafes-qm9/catalogue/payloads/${captured.sampleId.replace(':', '__')}.json.gz`;
  if (canonical(before) !== canonical(after) || observation.sampleId !== captured.sampleId || observation.field !== captured.field ||
      observation.sourceOrbitalIndex !== (captured.field === 'rhf-mo' ? captured.index : null) || observation.solverRun !== false ||
      observation.scientificAccuracy !== 'not-qualified' || before.sourceFiles[selectedPayload] !== observation.source.compressedPayloadSHA256) fail('RUNTIME_MISMATCH');
  const body = { kind: baselineKind, version: 1, trust: 'caller-unverified', selection: captured, observation, runtime: before };
  const baseline = freeze({ ...body, sha256: hash(body) });
  issuedBaselines.add(baseline);
  return baseline;
}

/** Recompute only a baseline issued by this native process and compare exact output. */
export async function replayCafesFieldNativeBaseline(baseline, { signal } = {}) {
  active(signal);
  if (!issuedBaselines.has(baseline)) fail('VALIDATION_FAILED');
  validateBaseline(baseline);
  const before = await runtimeIdentity(signal, baseline.selection);
  if (canonical(before) !== canonical(baseline.runtime)) fail('RUNTIME_MISMATCH');
  const fresh = await inspectNativeCafesCatalogueField(baseline.selection, signal);
  active(signal);
  const after = await runtimeIdentity(signal, baseline.selection);
  if (canonical(before) !== canonical(after)) fail('RUNTIME_MISMATCH');
  const exactMatch = canonical(fresh) === canonical(baseline.observation);
  const body = { kind: resultKind, version: 1, trust: 'caller-unverified', baselineSHA256: baseline.sha256,
    runtimeSHA256: hash(before), originalObservationSHA256: hash(baseline.observation), freshObservationSHA256: hash(fresh),
    exactMatch, scientificQualification: false, solverRun: false };
  const result = freeze({ ...body, sha256: hash(body) });
  issuedResults.add(result);
  return result;
}

/** Inert inspection of serialized evidence. It never grants replay authority. */
export function inspectCafesFieldNativeBaseline(raw) {
  validateBaseline(raw);
  return freeze({ kind: raw.kind, sha256: raw.sha256, runtimeSHA256: hash(raw.runtime), sampleId: raw.selection.sampleId,
    field: raw.selection.field, index: raw.selection.index ?? null, observationSHA256: hash(raw.observation), executed: false, authority: 'none' });
}

export function isIssuedCafesFieldNativeBaseline(value) { return !!value && typeof value === 'object' && issuedBaselines.has(value); }
export function isIssuedCafesFieldNativeReplay(value) { return !!value && typeof value === 'object' && issuedResults.has(value); }
