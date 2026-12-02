import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJSON } from '../packages/imports/src/json.ts';
import { normalizeSpectrum } from '../packages/spectra/src/series.ts';
import { calculateSLME } from '../packages/solar/src/slme.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PROFILE_PATH = resolve(ROOT, 'solar-pipeline/paired-am0-profile.json');
const PINS_PATH = resolve(ROOT, 'solar-pipeline/paired-am0-pins.json');
const BUNDLE_PATH = resolve(ROOT, 'solar-reference/lasp-am0-v2.bundle.json');
const OUTPUT_PATH = resolve(ROOT, 'paired-am0-evidence/native.json');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function fail(code) { const error = new Error('Paired AM0 native runner rejected input'); error.code = code; throw error; }
function object(value, keys) { if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length || keys.some(k => !Object.hasOwn(value, k))) fail('OBJECT_SHAPE'); return value; }
function finite(value) { return typeof value === 'number' && Number.isFinite(value); }
function appendFloat64(hash, value) { const bytes = new Uint8Array(8); new DataView(bytes.buffer).setFloat64(0, value, false); hash.update(bytes); }

export function pairArraysDigest(absorption, wavelengths, irradiances) {
  if (absorption.length !== 4000 || wavelengths.length !== 2366 || irradiances.length !== wavelengths.length) fail('ARRAY_LENGTH');
  const hash = createHash('sha256'); hash.update('CD058-PAIRED-ARRAYS-v1\0');
  hash.update(String(absorption.length)); hash.update('\0');
  for (const row of absorption) { appendFloat64(hash, row.x); appendFloat64(hash, row.y); }
  hash.update(String(wavelengths.length)); hash.update('\0');
  for (let i = 0; i < wavelengths.length; i++) { appendFloat64(hash, wavelengths[i]); appendFloat64(hash, irradiances[i]); }
  return hash.digest('hex');
}

export function loadPairedInput(pins, profileRaw, bundleRaw) {
  object(pins, ['schema', 'id', 'state', 'profile', 'bundle', 'sharedInputDigest', 'output', 'runtime', 'scopedObserver', 'workflowDispatch']);
  if (pins.schema !== 1 || pins.state !== 'frozen-scoped-hosted-diagnostic-awaiting-parent-review') fail('PIN_PROFILE');
  if (profileRaw.length !== pins.profile.bytes || sha(profileRaw) !== pins.profile.sha256 || bundleRaw.length !== pins.bundle.bytes || sha(bundleRaw) !== pins.bundle.sha256) fail('PIN_HASH');
  const profile = parseJSON(profileRaw.toString('utf8'));
  const bundle = parseJSON(bundleRaw.toString('utf8'));
  object(profile, ['schema', 'id', 'status', 'scopedRuntime', 'upstream', 'referenceSource', 'sharedInputs', 'predeclaredComparison']);
  object(bundle, ['schema', 'kind', 'scope', 'source', 'rights', 'policySHA256', 'fullReference', 'active', 'rounding', 'scientificAdmission', 'slmeValidated']);
  if (profile.id !== 'cd058-paired-native-pymatgen-am0-four-cases-v1' || profile.status !== 'frozen-finite-band-diagnostic-awaiting-parent-review') fail('PROFILE_ID');
  if (profile.referenceSource.bundleSHA256 !== pins.bundle.sha256 || profile.referenceSource.sourceSHA256 !== pins.bundle.sourceSha256
      || bundle.kind !== 'lasp-am0-linear-centre-active-v1' || bundle.scope !== 'source-reference'
      || bundle.source.sha256 !== pins.bundle.sourceSha256 || bundle.rights.sha256 !== profile.referenceSource.rightsSHA256
      || bundle.policySHA256 !== profile.referenceSource.policySHA256 || bundle.active.samples.length !== 2366
      || bundle.scientificAdmission !== false || bundle.slmeValidated !== false) fail('SOURCE_BINDING');
  if (profile.sharedInputs.absorption.count !== 4000 || profile.sharedInputs.absorption.interpolationMaxGapEV !== 0.00500000000001
      || profile.sharedInputs.illumination.count !== bundle.active.samples.length
      || profile.sharedInputs.thermalIntegrationUpperEV !== 6 || profile.predeclaredComparison.passDiagnosticOnly.maximumAbsoluteFractionDifference !== 0.002
      || profile.predeclaredComparison.passDiagnosticOnly.maximumRelativeDifference !== 0.01) fail('PROFILE_VALUES');
  const inputHash = createHash('sha256').update('CD058-PAIRED-INPUT-v1\0').update(profileRaw).update(bundleRaw).digest('hex');
  const absorption = Array.from({ length: 4000 }, (_, i) => ({ x: (i + 1) / 200, y: 1e6 }));
  const wavelengths = bundle.active.samples.map(row => row.x), irradiances = bundle.active.samples.map(row => row.y);
  if (wavelengths.some((x, i) => !finite(x) || !finite(irradiances[i]) || (i > 0 && x <= wavelengths[i - 1]))) fail('SOURCE_AXIS');
  return Object.freeze({ profile, bundle, inputHash, arraysHash: pairArraysDigest(absorption, wavelengths, irradiances), absorption, wavelengths, irradiances });
}

export function calculateNativeCases(inputs) {
  const { profile, bundle, absorption, wavelengths, irradiances } = inputs;
  const sourceHash = profile.referenceSource.sourceSHA256;
  const reference = normalizeSpectrum({ schemaVersion: 1, id: profile.referenceSource.sourceId, quantity: 'irradiance', axis: 'nm', wavelength: 'vacuum', unit: 'W/(m2*nm)',
    samples: wavelengths.map((x, i) => ({ x, y: irradiances[i] })), interpolation: { kind: 'linear', maxGap: 1 },
    context: { orientation: 'extraterrestrial-AM0-reference-plane', temperatureK: 'not-applicable', collection: 'not-applicable', subGap: 'not-applicable' },
    source: { id: profile.referenceSource.sourceId, version: 'c2022-11-30-active-v2', sha256: sourceHash, origin: 'declared-source' } });
  const absorptionSpectrum = normalizeSpectrum({ schemaVersion: 1, id: 'absorption:paired-synthetic-constant-v1', quantity: 'absorption', axis: 'eV', wavelength: 'vacuum', unit: '1/m',
    samples: absorption, interpolation: { kind: 'linear', maxGap: profile.sharedInputs.absorption.interpolationMaxGapEV },
    context: { orientation: 'synthetic scalar average', temperatureK: 300, collection: 'not-applicable', subGap: 'as-sampled-no-extension' },
    source: { id: 'source:paired-synthetic-alpha', version: profile.id, sha256: inputs.inputHash, origin: 'synthetic-fixture' } });
  const results = [];
  for (const [thicknessIndex, thicknessM] of profile.sharedInputs.thicknessM.entries()) for (const [gapIndex, directAllowedGapEV] of profile.sharedInputs.directAllowedGapEV.entries()) {
    const scenario = { schemaVersion: 1, id: `paired-case-${thicknessIndex}-${gapIndex}`, version: profile.id,
      fundamentalGapEV: profile.sharedInputs.fundamentalGapEV, directAllowedGapEV, thicknessM, temperatureK: profile.sharedInputs.temperatureK,
      absorptionOrientation: 'synthetic scalar average', referenceOrientation: 'extraterrestrial-AM0-reference-plane',
      opticalModel: 'ideal-double-pass-screening', subGapPolicy: 'cutoff-below-direct-allowed',
      thermalBandEV: { min: directAllowedGapEV, max: profile.sharedInputs.thermalIntegrationUpperEV } };
    const result = calculateSLME(absorptionSpectrum, reference, scenario);
    results.push({ caseId: scenario.id, thicknessM, fundamentalGapEV: scenario.fundamentalGapEV, directAllowedGapEV, temperatureK: scenario.temperatureK,
      absorptionUnit: '1/m', irradianceUnit: 'W/(m2*nm)', referenceAxis: 'vacuum-nm', sourceSHA256: sourceHash,
      nativeStatus: result.status, efficiencyFraction: result.efficiencyFraction,
      ...(result.status === 'unknown' ? { reason: result.reason, component: result.component, unsupportedPointEV: result.unsupportedPointEV,
        coverage: result.coverage, work: result.work, workLimits: { maxEvaluations: result.numericalPolicy.maxEvaluations,
          maxIntervals: result.numericalPolicy.maxIntervals, maxDepth: result.numericalPolicy.maxDepth } } : {}),
      ...(result.status === 'calculated-finite-band' ? { incidentPowerWPerM2: result.incidentPowerWPerM2,
        shortCircuitAPerM2: result.shortCircuitAPerM2, openCircuitV: result.openCircuitV,
        maximumPowerWPerM2: result.maximumPower.powerWPerM2 } : {}),
      nativeMethod: result.method, nativeScope: result.scope, coverage: result.coverage,
      thermalBandEV: result.thermalBandEV ?? scenario.thermalBandEV, finiteBandOnly: true });
  }
  const complete = results.every(row => row.nativeStatus === 'calculated-finite-band' && Number.isFinite(row.efficiencyFraction));
  return { schema: 1, status: complete ? 'native-cases-complete-awaiting-pinned-upstream-pair' : 'native-cases-produced-with-abstentions', profileId: profile.id,
    profileSHA256: sha(Buffer.from(JSON.stringify(profile))), inputSHA256: inputs.inputHash, sharedArraysSHA256: inputs.arraysHash,
    sourceBundleSHA256: profile.referenceSource.bundleSHA256, sourceSHA256: sourceHash,
    sharedInputCounts: { absorptionKnots: absorption.length, sourceKnots: wavelengths.length },
    results, nativeCaseCount: results.length, nativeCompletedCount: results.filter(row => row.nativeStatus === 'calculated-finite-band').length,
    nativeAbstentionCount: results.filter(row => row.nativeStatus === 'unknown').length,
    scientificAdmission: false, publishedMaterialValidation: false, achievedEfficiency: false,
    interpretation: 'Synthetic constant-absorption finite active-band implementation diagnostic only; native denominator integrates only the shared active source support.' };
}

async function main() {
  let stage = 'read-frozen-inputs', maxBytes = 65536;
  try {
    const [pinsRaw, profileRaw, bundleRaw] = await Promise.all([readFile(PINS_PATH), readFile(PROFILE_PATH), readFile(BUNDLE_PATH)]);
    const pins = parseJSON(pinsRaw.toString('utf8')); maxBytes = pins.output.maxBytes;
    stage = 'validate-frozen-inputs';
    const inputs = loadPairedInput(pins, profileRaw, bundleRaw), report = calculateNativeCases(inputs);
    report.profileSHA256 = pins.profile.sha256;
    report.generatedAtUTC = new Date().toISOString();
    const text = JSON.stringify(report, null, 2) + '\n';
    if (Buffer.byteLength(text) > maxBytes) fail('REPORT_BOUND');
    await mkdir(dirname(OUTPUT_PATH), { recursive: true }); await writeFile(OUTPUT_PATH, text, { encoding: 'utf8', flag: 'w' });
  } catch (error) {
    const report = { schema: 1, task: 'CD-058-native-finite-band-input-diagnostic', status: 'native-runner-failed',
      stage, failureCode: /^[A-Z0-9_]{1,64}$/.test(error?.code ?? '') ? error.code : 'NATIVE_RUNNER_FAILURE',
      runIdentity: Object.fromEntries(['GITHUB_REPOSITORY', 'GITHUB_SHA', 'GITHUB_REF', 'GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT']
        .map(key => [key, process.env[key] ?? null])), scientificAdmission: false };
    const text = JSON.stringify(report, null, 2) + '\n';
    if (Buffer.byteLength(text) <= maxBytes) { await mkdir(dirname(OUTPUT_PATH), { recursive: true }); await writeFile(OUTPUT_PATH, text, { encoding: 'utf8', flag: 'w' }); }
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { process.stderr.write(JSON.stringify({ code: error.code ?? 'NATIVE_PAIRED_FAILURE' }) + '\n'); process.exitCode = 1; });
}
