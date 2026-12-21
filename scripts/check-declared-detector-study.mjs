import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const sha = value => createHash('sha256').update(value).digest('hex');
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.RUNNER_OS, 'Linux');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.match(process.env.EXPECTED_SHA ?? '', /^[a-f0-9]{40}$/);
assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
assert.equal(process.version, 'v24.22.3');
assert.ok(!process.env.NODE_OPTIONS && !process.env.NODE_PATH);
const root = realpathSync(process.cwd());
const bytes = readFileSync('solver-pipeline/hosted-declared-detector-study/runtime-graph.json');
assert.match(process.env.PROFILE_SHA256 ?? '', /^[a-f0-9]{64}$/);
assert.equal(sha(bytes), process.env.PROFILE_SHA256);
const profile = JSON.parse(bytes);
assert.equal(profile.schema, 1);
const allowed = new Map();
for (const [relative, digest] of Object.entries(profile.files)) {
  assert.match(relative, /^(packages|tests)\/[A-Za-z0-9_./-]+\.(ts|mjs)$/);
  assert.ok(!relative.split('/').includes('..'));
  assert.match(digest, /^[a-f0-9]{64}$/);
  const file = path.join(root, relative);
  assert.ok(lstatSync(file).isFile() && realpathSync(file) === file);
  assert.equal(sha(readFileSync(file)), digest);
  allowed.set(file, digest);
}
const hook = registerHooks({
  resolve(specifier, context, next) {
    assert.ok(specifier.startsWith('.') || specifier.startsWith('file:'), 'foreign import held');
    const result = next(specifier, context);
    assert.ok(result.url.startsWith('file:') && allowed.has(path.resolve(fileURLToPath(result.url))));
    return result;
  },
  load(url, context, next) {
    assert.ok(url.startsWith('file:'));
    const file = path.resolve(fileURLToPath(url));
    assert.ok(allowed.has(file));
    assert.equal(sha(readFileSync(file)), allowed.get(file));
    return next(url, context);
  },
});
try {
  const local = file => import(pathToFileURL(path.join(root, file)).href);
  const sdk = await local('packages/sdk/src/detector-study-native.mjs');
  const { dispatchDeclaredDetectorAgent: dispatch } = await local('packages/sdk/src/detector-study-agent.mjs');
  const { normalizeSpectrum } = await local('packages/spectra/src/series.ts');
  const { eqeInput, scenario, measured, point } = await local('tests/detectors/fixtures.ts');
  const spectrum = eqeInput(), device = scenario(normalizeSpectrum(spectrum));
  const request = { schemaVersion: 1, spectrum, scenario: device, point,
    illumination: { kind: 'total-power', value: 1e-6, unit: 'W', coupling: 'incident-on-active-area' }, noise: measured(device) };
  const envelope = (method, args) => JSON.stringify({ protocolVersion: 1, requestId: 'detector-check', method, arguments: args });
  const call = async (method, args, signal) => JSON.parse(await dispatch(envelope(method, args), signal));
  const canonical = value => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']'
    : value && typeof value === 'object' ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}'
    : JSON.stringify(value);
  const cases = [];
  const check = async (name, work) => { await work(); cases.push(name); };
  await check('discovery', async () => {
    const reply = await call('detectors.describe', []);
    assert.equal(reply.ok, true); assert.deepEqual(reply.value, sdk.declaredDetectorStudyProfile);
    assert.equal(reply.value.scientificAdmission, false); assert.equal(reply.value.publicR1Available, false);
  });
  await check('sdk-agent-and-independent-fixture-oracle', async () => {
    const direct = await sdk.evaluateDeclaredDetectorStudy(request), reply = await call('detectors.evaluate', [request]);
    assert.equal(reply.ok, true); assert.deepEqual(reply.value, direct);
    assert.equal(direct.result.response.status, 'known');
    // Existing Decimal oracle: tests/detectors/oracles.json, synthetic 500 nm.
    const expected = 0.3226217574939684656427602892228383779;
    assert.ok(Math.abs(direct.result.response.value - expected) <= expected * 2e-12);
    assert.equal(direct.result.current.status, 'known');
    assert.ok(Math.abs(direct.result.current.value - 3.2262175749396846564e-7) <= 3.2262175749396846564e-7 * 2e-12);
    assert.equal(direct.result.noise.status, 'known'); assert.equal(direct.result.noise.rms.status, 'known');
    assert.equal(direct.result.responseTime.status, 'unknown'); assert.equal(direct.result.scientificAdmission, false);
    assert.equal(direct.result.sourceAssociation, 'caller-declared-not-verified');
    assert.equal(direct.inputSHA256, sha(canonical(direct.input)));
    const { schemaVersion, method, inputSHA256, result, resultSHA256 } = direct;
    assert.equal(resultSHA256, sha(canonical({ schemaVersion, method, inputSHA256, result })));
  });
  await check('missing-input-and-band-abstention', async () => {
    const missing = await sdk.evaluateDeclaredDetectorStudy({ ...request, illumination: null, noise: null });
    assert.equal(missing.result.current.reason, 'ILLUMINATION_UNKNOWN');
    assert.equal(missing.result.noise.reason, 'NOISE_INPUT_UNKNOWN');
    const noBand = await sdk.evaluateDeclaredDetectorStudy({ ...request, scenario: { ...device,
      electrical: { ...device.electrical, enbwHz: null } } });
    assert.equal(noBand.result.noise.status, 'known'); assert.equal(noBand.result.noise.rms.reason, 'ENBW_UNKNOWN');
    assert.notEqual(noBand.inputSHA256, missing.inputSHA256);
  });
  await check('unknown-area-and-outside-coverage', async () => {
    const noArea = scenario(normalizeSpectrum(spectrum), { area: null });
    const reply = await call('detectors.evaluate', [{ ...request, scenario: noArea, noise: measured(noArea),
      illumination: { kind: 'irradiance', value: 0.01, unit: 'W/m2', coupling: 'uniform-over-active-area' } }]);
    assert.equal(reply.ok, true); assert.equal(reply.value.result.current.reason, 'ACTIVE_AREA_UNKNOWN');
    assert.equal(reply.value.result.noise.detectivity.reason, 'ACTIVE_AREA_UNKNOWN');
    const outside = await sdk.evaluateDeclaredDetectorStudy({ ...request, point: { axis: 'nm', x: 900 } });
    assert.equal(outside.result.response.status, 'unknown'); assert.equal(outside.result.noise.status, 'unknown');
  });
  await check('binding-and-closed-input-rejections', async () => {
    for (const change of [
      { scenario: { ...device, biasV: 0 } }, { scenario: { ...device, temperatureK: 301 } },
      { scenario: { ...device, gain: { kind: 'avalanche', value: 2 } } },
      { noise: { ...request.noise, context: { ...request.noise.context, biasV: 0 } } },
      { spectrum: { ...spectrum, quantity: 'absorption', unit: '1/m' } }, { authority: true },
    ]) {
      await assert.rejects(() => sdk.evaluateDeclaredDetectorStudy({ ...request, ...change }));
      assert.equal((await call('detectors.evaluate', [{ ...request, ...change }])).ok, false);
    }
    assert.equal((await call('source.execute', [request])).ok, false);
    assert.equal((await dispatch('{"__proto__":{},"method":"detectors.describe"}')).includes('"ok":false'), true);
    const encode = TextEncoder.prototype.encode;
    let encodings = 0, oversized;
    try {
      TextEncoder.prototype.encode = function (...args) { encodings++; return encode.apply(this, args); };
      oversized = JSON.parse(await dispatch('x'.repeat(35001)));
    } finally { TextEncoder.prototype.encode = encode; }
    assert.equal(encodings, 0); assert.equal(oversized.ok, false); assert.equal(oversized.error.code, 'RESOURCE_LIMIT');
    const multibyte = JSON.parse(await dispatch('é'.repeat(17501)));
    assert.equal(multibyte.error.code, 'RESOURCE_LIMIT');
  });
  await check('snapshot-and-cancellation', async () => {
    const editable = structuredClone(request), pending = sdk.evaluateDeclaredDetectorStudy(editable);
    editable.scenario.biasV = 100; const result = await pending;
    assert.equal(result.input.scenario.biasV, device.biasV); assert.ok(Object.isFrozen(result.input.scenario));
    const stop = new AbortController(); stop.abort();
    await assert.rejects(() => sdk.evaluateDeclaredDetectorStudy(request, stop.signal), { code: 'CANCELLED' });
    assert.equal((await call('detectors.evaluate', [request], stop.signal)).error.code, 'CANCELLED');
    const during = new AbortController(), pendingAbort = sdk.evaluateDeclaredDetectorStudy(request, during.signal);
    during.abort(); await assert.rejects(() => pendingAbort, { code: 'CANCELLED' });
  });
  console.log('DECLARED_DETECTOR_REPORT ' + JSON.stringify({ schema: 1, state: 'succeeded',
    sourceCommit: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID, profileSHA256: process.env.PROFILE_SHA256,
    cases, scope: 'native-declared-inputs-only', scientificAdmission: false, strictTypeCheck: 'not-run' }));
} finally { hook.deregister(); }
