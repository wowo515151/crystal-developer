// Hosted-only qualification of the declared synthetic Chain E/D/F and hub paths.
// The original E workflow filename is retained for its pinned history.
// No package installation, solver acquisition, or external runtime is involved.
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const cohort = process.env.COHORT ?? 'E';
const profiles = {
  ACACHE: { path: 'solver-pipeline/hosted-chain-a-cache/profile.json', scope: 'first-party-chain-a-completed-cache',
    test: 'tests/native-chain-a-cache.test.mjs', files: 13, assets: 0, expectedTests: 3 },
  ASDK: { path: 'solver-pipeline/hosted-chain-a-sdk/profile.json', scope: 'first-party-chain-a-native-sdk-agent',
    test: 'tests/native-chain-a-sdk-agent.test.mjs', files: 294, assets: 1, expectedTests: 1 },
  ESDK: { path: 'solver-pipeline/hosted-chain-e-sdk/profile.json', scope: 'first-party-chain-e-native-sdk-agent',
    test: 'tests/native-chain-e-sdk-agent.test.mjs', files: 278, assets: 1, expectedTests: 1 },
  H4C: { path: 'solver-pipeline/hosted-chain-h4-campaign/profile.json', scope: 'first-party-chain-h4-campaign',
    test: 'tests/chain-campaign-native.test.mjs', tests: ['tests/chain-campaign-native.test.mjs', 'tests/chain-campaign-controller.test.mjs'],
    files: 20, assets: 2, expectedTests: 8 },
  H4P: { path: 'solver-pipeline/hosted-chain-h4-progress-native/profile.json', scope: 'first-party-chain-h4-native-settlement',
    test: 'tests/chain-campaign-native.test.mjs', files: 20, assets: 2, expectedTests: 6 },
  FSDK: { path: 'solver-pipeline/hosted-chain-f-sdk/profile.json', scope: 'first-party-chain-f-native-sdk-agent',
    test: 'tests/native-chain-f-sdk-agent.test.mjs', files: 278, assets: 8, expectedTests: 1 },
  DSDK: { path: 'solver-pipeline/hosted-chain-d-sdk/profile.json', scope: 'first-party-chain-d-native-sdk-agent',
    test: 'tests/native-chain-d-sdk-agent.test.mjs', files: 269, expectedTests: 1 },
  E: { path: 'solver-pipeline/hosted-chain-e/profile.json', scope: 'first-party-chain-e-native-geometry', test: 'tests/chain-e-native.test.mjs', files: 13 },
  D: { path: 'solver-pipeline/hosted-chain-d/profile.json', scope: 'first-party-chain-d-native-gnm', test: 'tests/chain-d-native.test.mjs', files: 12 },
  HUB: { path: 'solver-pipeline/hosted-research-hub/profile.json', scope: 'first-party-research-hub-native-staging', test: 'tests/research-hub.test.mjs', files: 27, assets: 32 },
  F: { path: 'solver-pipeline/hosted-chain-f/profile.json', scope: 'first-party-chain-f-native-conditional-cost', test: 'tests/chain-f-native.test.mjs', files: 38, assets: 8 },
  FUI: { path: 'solver-pipeline/hosted-f-hub/profile.json', scope: 'first-party-chain-f-hub-controller', test: 'tests/chain-f-controller.test.mjs',
    tests: ['tests/chain-f-controller.test.mjs', 'tests/research-hub.test.mjs'], files: 60, assets: 42, expectedTests: 6 },
  ASEL: { path: 'solver-pipeline/hosted-a-selected/profile.json', scope: 'first-party-chain-a-selected-cohort',
    test: 'tests/chain-a-selected-cohort.test.mjs', files: 22, assets: 0 }
};
if (!Object.hasOwn(profiles, cohort)) throw new Error('Unknown hosted cohort');
const selected = profiles[cohort];
const profile = JSON.parse(readFileSync(selected.path, 'utf8'));
const expected = process.env.EXPECTED_SHA ?? '';
const probeId = process.env.PROBE_ID ?? '';
if (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_REPOSITORY !== 'wowo515151/crystal-developer' ||
    !/^[0-9a-f]{40}$/.test(expected) || process.env.GITHUB_SHA !== expected ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probeId) ||
    process.env.GITHUB_RUN_ATTEMPT !== '1' || !/^[0-9]+$/.test(process.env.GITHUB_RUN_ID ?? '') ||
    process.versions.node !== profile.node || profile.version !== 1 ||
    profile.scope !== selected.scope || profile.test !== selected.test) {
  throw new Error('Hosted qualification identity mismatch');
}
if (!Array.isArray(profile.files) || profile.files.length !== selected.files) throw new Error('Unexpected source inventory');
if (selected.tests && JSON.stringify(profile.tests) !== JSON.stringify(selected.tests)) throw new Error('Unexpected test bundle');
const paths = new Set();
if (selected.assets !== undefined && (!Array.isArray(profile.assets) || profile.assets.length !== selected.assets)) {
  throw new Error('Unexpected fixed-route asset inventory');
}
for (const file of [...profile.files, ...(selected.assets === undefined ? [] : profile.assets)]) {
  if (!/^[A-Za-z0-9_./-]+$/.test(file.path) || file.path.startsWith('/') ||
      file.path.split('/').includes('..') || paths.has(file.path) ||
      !/^[0-9a-f]{40}$/.test(file.gitBlob) || !/^[0-9a-f]{64}$/.test(file.sha256) ||
      sha256(readFileSync(file.path)) !== file.sha256) throw new Error('Source inventory mismatch');
  paths.add(file.path);
}
if (!profile.files.some(file => file.path === profile.test)) throw new Error('Test absent from inventory');
const receiptDir = ['DSDK','FSDK','ESDK','ASDK'].includes(cohort) ? mkdtempSync(join(tmpdir(), 'crystal-hosted-dsdk-')) : null;
const receiptPath = receiptDir ? join(receiptDir, 'evidence.json') : null;
const result = spawnSync(process.execPath, ['--experimental-strip-types', '--test', '--test-concurrency=1', '--test-reporter=tap',
  ...(selected.tests ?? [profile.test])], {
  encoding: 'utf8', timeout: 60000, maxBuffer: 1024 * 1024,
  // Do not inherit optional artifact destinations or runtime injection options.
  env: { PATH: process.env.PATH ?? '', ...(receiptPath ? { [cohort === 'ASDK' ? 'CRYSTAL_NATIVE_CHAIN_A_SDK_EVIDENCE_PATH' : cohort === 'ESDK' ? 'CRYSTAL_NATIVE_CHAIN_E_SDK_EVIDENCE_PATH' : cohort === 'FSDK' ? 'CRYSTAL_NATIVE_CHAIN_F_SDK_EVIDENCE_PATH' : 'CRYSTAL_NATIVE_CHAIN_D_SDK_EVIDENCE_PATH']: receiptPath } : {}) }
});
const stdout = result.stdout ?? '';
const count = key => {
  const match = stdout.match(new RegExp('^# ' + key + ' ([0-9]+)\\s*$', 'm'));
  return match ? Number(match[1]) : null;
};
const counts = Object.fromEntries(['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'].map(key => [key, count(key)]));
// Retain only bounded diagnostic fields from the hosted D SDK TAP failure.
// Do not emit source excerpts, assertion operands or arbitrary stderr.
const sdkFailureDiagnostics = () => {
  const lines = stdout.split('\n');
  const clean = line => line.replaceAll(process.cwd(), '<repo>').replaceAll('\\', '/').slice(0, 180);
  return lines.flatMap((line, index) => {
    const frame = line.includes('TestContext.') && clean(line).match(/<repo>\/tests\/native-chain-d-sdk-agent\.test\.mjs:[0-9]+:[0-9]+/);
    if (frame) return [frame[0]];
    if (/^  (?:failureType|code|name|location): /.test(line) || /^not ok /.test(line)) return [clean(line)];
    if (/^  error:/.test(line)) {
      const next = lines[index + 1] ?? '';
      return [clean(/^    [A-Za-z][A-Za-z0-9]*(?:Error|Fault):/.test(next) ? next : line)];
    }
    if (/^    at (?:.*[/(])?(?:<repo>|\/[^ ]*\/)[^ ]*:\d+:\d+/.test(clean(line)) ||
        /^# (?:[A-Za-z][A-Za-z0-9]*(?:Error|Fault):|code:)/.test(line)) return [clean(line)];
    return [];
  }).slice(0, 16);
};
let sdkEvidence, sdkEvidenceFailure, sdkEvidenceValid = !['DSDK','FSDK','ESDK','ASDK'].includes(cohort);
if (['DSDK','FSDK','ESDK','ASDK'].includes(cohort) && result.status === 0) {
  try {
    const evidence = JSON.parse(readFileSync(receiptPath, 'utf8'));
    // F loads the published catalogue index as a JSON module. Its pin is in
    // the separately verified asset inventory alongside the fixed pack shards.
    const pins = new Map([...profile.files, ...(['FSDK','ESDK','ASDK'].includes(cohort) ? profile.assets : [])].map(file => [file.path, file.sha256]));
    const entries = Object.entries(evidence.graph);
    if (entries.length < 68) throw Error('GRAPH_SIZE');
    if (entries.some(([file, hash]) => pins.get(file) !== hash)) throw Error('GRAPH_PINS');
    if (!(cohort === 'ASDK' ? ['packages/chains/src/chain-a.ts','packages/chains/src/chain-a-study.ts','packages/chains/src/chain-a-service.ts','packages/chains/src/chain-a-controller.ts'] : cohort === 'ESDK' ? ['packages/chains/src/chain-e.ts','packages/chains/src/chain-e-service.ts',
      'packages/chains/src/chain-e-controller.ts','dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-core.mjs'] : cohort === 'FSDK' ? ['packages/chains/src/chain-f.ts','packages/chains/src/chain-f-service.ts',
      'packages/core/src/material-flow.ts','packages/economics/src/evaluate.ts'] :
      ['packages/chains/src/chain-d.ts','packages/chains/src/chain-d-service.ts',
      'dataviewer/solvers/adapters/first-party-gnm-core.mjs']).every(file => Object.hasOwn(evidence.graph, file))) throw Error('GRAPH_REQUIRED');
    if (evidence.generatedValidatorSHA256 !== profile.generated.validatorSHA256) throw Error('VALIDATOR_PIN');
    if (evidence.generatedSDKDeclarationSHA256 !== profile.generated.sdkDeclarationSHA256) throw Error('SDK_PIN');
    if (cohort === 'ASDK') {
      const c = evidence.counts;
      if (evidence.sourceCaptureTrust !== 'caller-supplied-unverified' || evidence.scope !== 'finite-supplied-point-distances' ||
        evidence.scientificallyQualified !== 0 || c?.requested !== 3 || c.captured !== 2 || c.completed !== 1 ||
        c.rejected !== 1 || c.unavailable !== 1 || c.scientificallyQualified !== 0 ||
        evidence.selection?.cid !== '11' ||
        ![evidence.captureSHA256,evidence.studySHA256,evidence.projectSHA256,evidence.selection?.artifactSHA256].every(hash => /^[0-9a-f]{64}$/.test(hash)))
        throw Error('Invalid case summary');
    }
    if (cohort === 'FSDK' && evidence.testSubstitution !== 'Global randomUUID fixed for deterministic IDs; production UUID variability and uniqueness are not qualified.')
      throw Error('Invalid case summary');
    if (cohort === 'FSDK' && (!Array.isArray(evidence.cases) || evidence.cases.length !== 3)) throw Error('RESULT_COUNT');
    if (cohort === 'DSDK' && (!Array.isArray(evidence.results) || evidence.results.length !== 2)) throw Error('RESULT_COUNT');
    if (cohort === 'ESDK' && (!Array.isArray(evidence.results) || evidence.results.length !== 2)) throw Error('RESULT_COUNT');
    const cases = (cohort === 'ASDK' ? [] : cohort === 'FSDK' ? evidence.cases : evidence.results).map(row => {
      if (cohort === 'ESDK') {
        const fixture = ['cubic','orthorhombic'][evidence.results.indexOf(row)];
        const spacing = fixture === 'cubic' ? 4 : 6 / Math.sqrt(13);
        if (!fixture || row.fixture !== fixture || row.source?.id !== 'synthetic:' + fixture ||
          row.source.representation !== 'declared-synthetic-optimade-xyz@1' ||
          !Array.isArray(row.artifacts) || row.artifacts.length !== 2 ||
          ![row.source.sha256,row.definitionSHA256,row.inputsSHA256,row.projectSHA256,...row.artifacts].every(hash => /^[0-9a-f]{64}$/.test(hash)) ||
          !Number.isFinite(row.dSpacingAngstrom) || Math.abs(row.dSpacingAngstrom - spacing) > 1e-12)
          throw Error('Invalid case summary');
        return row;
      }
      if (cohort === 'FSDK') {
        const expected = [
          ['synthetic:reference:pellet-a', [], 'known', null],
          ['synthetic:reference:pellet-b', [], 'known', null],
          ['synthetic:reference:pellet-a', ['recovery','acceptance','energy','prices'], 'unknown', false]
        ];
        const item = expected[evidence.cases.indexOf(row)];
        if (!item || row.studyId !== item[0] || JSON.stringify(row.unknowns) !== JSON.stringify(item[1]) ||
          row.costPerKgAccepted?.status !== item[2] || typeof row.financiallyRankable !== 'boolean' ||
          (item[3] !== null && row.financiallyRankable !== item[3]) ||
          ![row.caseSHA256,row.resultSHA256,row.projectSHA256].every(hash => /^[0-9a-f]{64}$/.test(hash)))
          throw Error('Invalid case summary');
        return row;
      }
      if (row.fixture !== 'line' || !Array.isArray(row.siteIds) || row.siteIds.length < 2 || row.siteIds.length > 3 ||
          ![row.definitionSHA256, row.inputsSHA256, row.projectSHA256, ...row.artifacts].every(hash => /^[0-9a-f]{64}$/.test(hash)))
        throw Error('Invalid case summary');
      return { fixture: row.fixture, siteIds: row.siteIds, definitionSHA256: row.definitionSHA256,
        inputsSHA256: row.inputsSHA256, artifacts: row.artifacts, projectSHA256: row.projectSHA256 };
    });
    sdkEvidence = { loadedModules: entries.length,
      loadedGraphSHA256: sha256(JSON.stringify(entries.sort(([a],[b]) => a.localeCompare(b, 'en')))),
      validatorSHA256: evidence.generatedValidatorSHA256, sdkDeclarationSHA256: evidence.generatedSDKDeclarationSHA256,
      ...(cohort === 'FSDK' ? { testSubstitution: evidence.testSubstitution } : {}),
      ...(cohort === 'ASDK' ? { captureSHA256: evidence.captureSHA256, selection: evidence.selection, counts: evidence.counts,
        studySHA256: evidence.studySHA256, projectSHA256: evidence.projectSHA256, sourceCaptureTrust: evidence.sourceCaptureTrust,
        scope: evidence.scope, scientificallyQualified: evidence.scientificallyQualified } : {}), cases };
    sdkEvidenceValid = true;
  } catch (error) {
    sdkEvidenceValid = false;
    sdkEvidenceFailure = ['GRAPH_SIZE','GRAPH_PINS','GRAPH_REQUIRED','VALIDATOR_PIN','SDK_PIN','RESULT_COUNT','Invalid case summary']
      .includes(error.message) ? error.message : 'EVIDENCE_PARSE';
  }
}
if (receiptDir) {
  if (existsSync(receiptPath)) unlinkSync(receiptPath);
  rmdirSync(receiptDir);
}
const report = {
  scope: profile.scope, probeId, sourceCommit: expected, sourceBase: profile.sourceBase,
  runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
  node: process.versions.node, profileSHA256: sha256(readFileSync(selected.path)),
  sourceFiles: profile.files.length, ...(selected.assets === undefined ? {} : { assetFiles: selected.assets }),
  counts, exitCode: result.status, signal: result.signal,
  timedOutOrSpawnFailed: Boolean(result.error),
  ...(['DSDK','FSDK','ESDK','ASDK'].includes(cohort) ? { sdkEvidenceValid, ...(sdkEvidenceFailure ? { sdkEvidenceFailure } : {}), ...(sdkEvidence ? { sdkEvidence } : {}),
    ...(result.status !== 0 ? { failureDiagnostics: sdkFailureDiagnostics() } : {}) } : {}),
  qualification: cohort === 'ACACHE' ? 'Process-local host-owned completed finite-point reuse and scheduler observations only; no imported authority, physical or release qualification' : cohort === 'ESDK' ? 'Declared synthetic Chain E SDK broker and host/agent parity only; no browser, compiler, isolation, physical or full SDK qualification' : cohort === 'FSDK' ? 'Declared synthetic Chain F SDK broker and host/agent parity only; no browser, compiler, isolation, market or full SDK qualification' : cohort === 'H4P' ? 'synthetic native campaign settlement counts and retained resume observations only; legacy executed-only progress preserved; no controller, UI, browser or release qualification' : cohort === 'H4C' ? 'synthetic finite-point campaign and native controller, local-handle restart and fixed loopback routes only; no browser or release qualification' : cohort === 'DSDK' ? 'declared synthetic Chain D SDK broker and host/agent parity only; no browser, compiler, isolation or full SDK qualification' : cohort === 'E'
    ? 'synthetic mathematical native geometry only; no physical or browser qualification'
    : cohort === 'D' ? 'synthetic unweighted GNM relative modes only; no physical dynamics or browser qualification'
    : cohort === 'HUB' ? 'synthetic loopback hub staging and fixed-route module delivery only; no browser or provider qualification'
    : cohort === 'F' ? 'declared synthetic route, flow and conditional cost only; no physical or market qualification'
    : cohort === 'FUI' ? 'synthetic Chain F controller and loopback hub integration only; no browser or market qualification'
    : 'authored synthetic selected-cohort capture and inert evidence only; no live provider or chemical qualification'
};
console.log('HOSTED_CHAIN_' + cohort + '_RESULT=' + JSON.stringify(report));
const expectedTests = selected.expectedTests ?? 4;
if (result.error || result.status !== 0 || !sdkEvidenceValid || counts.tests !== expectedTests || counts.pass !== expectedTests ||
    counts.fail !== 0 || counts.cancelled !== 0 || counts.skipped !== 0 || counts.todo !== 0) process.exitCode = 1;
