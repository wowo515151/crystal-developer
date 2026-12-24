// Browser-safe inert validation for retained MMFF94 replay records.
import { canonical, freeze } from '../../imports/src/json.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { sha256Text } from './sha256.ts';
import { inspectPubChemMMFF94Study } from './pubchem-mmff94-study.ts';

const kind = 'pubchem-mmff94-version-bound-study@1';
const tolerance = Object.freeze({ energyKcalMol: 1e-4, coordinateAngstrom: 2e-6 });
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
const version2SourcePaths = [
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
const version3SourcePaths = [...version2SourcePaths, 'packages/chains/src/pubchem-mmff94-replay-record.ts'];
const fail = () => { throw Object.assign(new Error('Invalid retained MMFF94 replay record.'), { code: 'VALIDATION_FAILED' }); };
const check = (value: unknown) => { if (!value) fail(); };
const exact = (value: any, keys: string[]) => check(value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
const hash = (value: unknown) => sha256Text(canonical(value));

function sourcePaths(format: string) {
  return format === 'mmff94-native-runtime@1' ? legacySourcePaths
    : format === 'mmff94-native-runtime@2' ? version2SourcePaths
      : format === 'mmff94-native-runtime@3' ? version3SourcePaths : null;
}

/** Inert integrity inspection. No runtime discovery, provider request or worker. */
export async function inspectPubChemMMFF94ReplayBaseline(raw: any) {
  inspectJson(raw, { maxBytes: 2097152, maxDepth: 40, maxNodes: 100000, maxArrayLength: 10000 });
  exact(raw, ['kind','trust','study','runtime','tolerance','sha256']);
  check(raw.kind === kind && raw.trust === 'caller-unverified' && canonical(raw.tolerance) === canonical(tolerance));
  const study = await inspectPubChemMMFF94Study(raw.study);
  exact(raw.runtime, ['format','node','platform','arch','nodeSHA256','execArgv','assets','sources','scope']);
  const expectedPaths = sourcePaths(raw.runtime.format);
  if (!expectedPaths) fail();
  check(expectedPaths && /^[a-f0-9]{64}$/.test(raw.runtime.nodeSHA256) &&
    typeof raw.runtime.node === 'string' && typeof raw.runtime.platform === 'string' && typeof raw.runtime.arch === 'string' &&
    canonical(raw.runtime.execArgv) === '[]' && canonical(raw.runtime.assets) === canonical({
      'openchemlib.js': '2d7fb693bc4ee83dbc8d3a2fd3cd7edcc0195ac2af3b5daac948b4f99cede4b3',
      'resources.json': 'd2741130d5a5546aeebebc43eb3dac937881b04755fefe5925e4b228a56bee14'
    }));
  exact(raw.runtime.sources, expectedPaths);
  check(Object.values(raw.runtime.sources).every(v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)));
  const { sha256, ...body } = raw;
  check(await hash(body) === sha256);
  return freeze({ ...body, study, sha256 });
}

function coordinates(result: any) {
  const lines = result.structure.data.trim().split(/\r?\n/);
  check(/^\d+$/.test(lines[0]) && Number(lines[0]) === lines.length - 2);
  return lines.slice(2).map((line: string) => {
    const [label, ...values] = line.trim().split(/\s+/);
    const xyz = values.map(Number);
    check(/^[A-Z][a-z]?$/.test(label) && xyz.length === 3 && xyz.every(Number.isFinite));
    return { label, xyz };
  });
}
export function comparePubChemMMFF94Studies(study: any, fresh: any) {
  check(study.cid === fresh.cid && study.binding.captureSHA256 === fresh.binding.captureSHA256 &&
    study.binding.inputSHA256 === fresh.binding.inputSHA256 && study.binding.propertiesSHA256 === fresh.binding.propertiesSHA256);
  const energy = (r: any) => r.metrics.find((m: any) => m.label === 'Minimized MMFF94 total energy')?.value;
  const delta = Math.abs(energy(study.result) - energy(fresh.result));
  const a = coordinates(study.result), b = coordinates(fresh.result);
  const labelsMatch = a.length === b.length && a.every((atom: any, i: number) => atom.label === b[i].label);
  const coordinateDelta = labelsMatch ? Math.max(0, ...a.flatMap((atom: any, i: number) =>
    atom.xyz.map((v: number, j: number) => Math.abs(v - b[i].xyz[j])))) : null;
  const method = (r: any) => {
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
export async function inspectPubChemMMFF94ReplayResult(raw: any, original: any) {
  const baseline = await inspectPubChemMMFF94ReplayBaseline(original);
  inspectJson(raw, { maxBytes: 2097152, maxDepth: 40, maxNodes: 100000, maxArrayLength: 10000 });
  exact(raw, ['kind','trust','originalBaselineSHA256','originalStudySHA256','freshStudy','runtime',
    'comparison','scientificQualification','sha256']);
  check(raw.kind === 'pubchem-mmff94-replay-result@1' && raw.trust === 'caller-unverified' &&
    raw.scientificQualification === false && raw.originalBaselineSHA256 === baseline.sha256 &&
    raw.originalStudySHA256 === baseline.study.sha256 && canonical(raw.runtime) === canonical(baseline.runtime));
  const freshStudy = await inspectPubChemMMFF94Study(raw.freshStudy);
  check(canonical(raw.comparison) === canonical(comparePubChemMMFF94Studies(baseline.study, freshStudy)));
  const { sha256, ...body } = raw;
  check(await hash(body) === sha256);
  return freeze({ ...body, freshStudy, sha256 });
}

/** Bounded project-record summary. Invalid caller-authored rows remain visible as invalid. */
export async function inspectPubChemMMFF94ReplayBaselines(records: readonly unknown[]) {
  inspectJson(records, { maxBytes: 8388608, maxDepth: 40, maxNodes: 200000, maxArrayLength: 10000 });
  const rows = records.filter((row: any) => row && typeof row === 'object' && row.kind === kind);
  check(rows.length <= 16);
  const entries = [];
  for (const row of rows) {
    try { entries.push({ status: 'integrity-checked-caller-unverified' as const,
      record: await inspectPubChemMMFF94ReplayBaseline(row) }); }
    catch { entries.push({ status: 'invalid' as const }); }
  }
  return { entries, executed: false as const, authority: 'none' as const };
}

/** Inert replay-result summary; each result must resolve to exactly one retained baseline. */
export async function inspectPubChemMMFF94ReplayResults(records: readonly unknown[]) {
  inspectJson(records, { maxBytes: 8388608, maxDepth: 40, maxNodes: 200000, maxArrayLength: 10000 });
  const rows = records.filter((row: any) => row && typeof row === 'object' && row.kind === 'pubchem-mmff94-replay-result@1');
  const baselineRows = records.filter((row: any) => row && typeof row === 'object' && row.kind === kind);
  check(rows.length <= 16 && baselineRows.length <= 16);
  const entries = [];
  for (const row of rows) {
    try {
      const matches = baselineRows.filter((baseline: any) => baseline.sha256 === row.originalBaselineSHA256);
      check(matches.length === 1);
      entries.push({ status: 'integrity-checked-caller-unverified' as const,
        record: await inspectPubChemMMFF94ReplayResult(row, matches[0]) });
    } catch { entries.push({ status: 'invalid' as const }); }
  }
  return { entries, executed: false as const, authority: 'none' as const };
}
