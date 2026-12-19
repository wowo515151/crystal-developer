import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { test, after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const sha = text => createHash('sha256').update(text).digest('hex');
const hash = async text => sha(text);
const graph = new Map();
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('node:')) return next(specifier, context);
    if (!specifier.startsWith('.') && !specifier.startsWith('file:')) throw Error('Foreign import held: ' + specifier);
    const url = new URL(specifier, context.parentURL);
    if (url.protocol !== 'file:') throw Error('Non-file import held');
    const target = path.resolve(fileURLToPath(url));
    if (!target.startsWith(root + path.sep) || target.split(path.sep).includes('node_modules')) throw Error('Outside owned graph');
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.startsWith('node:')) {
      const target = path.resolve(fileURLToPath(url));
      if (!target.startsWith(root + path.sep)) throw Error('Outside owned load');
      graph.set(path.relative(root, target).replaceAll('\\', '/'), sha(readFileSync(target)));
    }
    return next(url, context);
  },
});
after(() => hook.deregister());
const local = p => import(pathToFileURL(path.join(root, p)).href);

test('reviewed Liu response survives project export/import with unknown context and no noise join', async () => {
  const [ref, { DetectorResponseReferenceSession }, { WorkbenchProjectSession }, { createOwnedProjectStore, ownedProjectSchemaPins },
    { MemoryProjectBackend }, { normalizeSpectrum, sampleSpectrum }, { prepareDetector }, { spectralResponsivity }, { canonicalPackJson }] = await Promise.all([
    local('packages/detectors/src/liu-response-reference.ts'), local('apps/headless/src/detector-response-reference-session.ts'),
    local('apps/headless/src/project-session.ts'), local('packages/projects/src/owned-project-contracts.ts'),
    local('packages/projects/src/store.ts'), local('packages/spectra/src/series.ts'), local('packages/detectors/src/context.ts'),
    local('packages/detectors/src/response.ts'), local('packages/data/src/pack.ts'),
  ]);
  const services = { hash, timestamp: () => '2026-12-19T00:00:00.000Z' };
  const backend = new MemoryProjectBackend(), store = createOwnedProjectStore(backend, services);
  const inputs = {}, doc = { source: { documentId: 'doc:detector', revision: 1, source: '', hash: await hash('') },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs, hash: await hash(JSON.stringify(inputs)) }, packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const project = await WorkbenchProjectSession.open(store, 'project:detector', 'Documentary response', doc);
  const session = new DetectorResponseReferenceSession(project, hash);
  const saved = await session.save(project.state.project.revision);
  assert.equal(saved.accepted, 'unsaved-memory');
  assert.equal((await session.save(saved.revision)).revision, saved.revision);
  const record = saved.record, binding = record.bindingSHA256;
  assert.equal(record.source.source.sha256, '387db9f589602ef3a7d2e92a6ff1cd7a7727dbd4d2e7528693913132b4923878');
  assert.deepEqual(record.context, { temperatureK: null, orientation: null, activeAreaM2: null, experimentalUncertainty: null, enbwHz: null });
  assert.equal(record.source.facts.unmatchedNoiseBiasV, -1);
  const before = await project.export();
  for (const wavelength of [620, 970, 800]) {
    const result = await session.read('project:detector', saved.revision, binding, wavelength);
    assert.equal(result.spectralResult.status, 'unknown');
    assert.equal(result.spectralResult.reason, 'ORIENTATION_UNKNOWN');
    assert.equal(result.detectorQualification, 'unknown');
    assert.equal(result.noiseJoin, 'unavailable-bias-mismatch');
    assert.equal(result.reported?.wavelengthNm ?? null, wavelength === 800 ? null : wavelength);
    if (result.reported) result.reported.eqePercent = 0;
  }
  assert.equal((await session.read('project:detector', saved.revision, binding, 620)).reported.eqePercent, 76.6);
  await assert.rejects(session.read('project:other', saved.revision, binding, 620), { code: 'REVISION_CONFLICT' });
  await assert.rejects(session.read('project:detector', saved.revision - 1, binding, 620), { code: 'REVISION_CONFLICT' });
  await assert.rejects(session.read('project:detector', saved.revision, '0'.repeat(64), 620), { code: 'VALIDATION_FAILED' });
  const changed = structuredClone(record); delete changed.bindingSHA256; changed.source.facts.pairs[0].eqePercent = 90;
  changed.bindingSHA256 = await hash(canonicalPackJson(changed));
  assert.equal(await ref.verifyLiuResponseReference(changed, 'project:detector', hash), false);
  assert.equal(await ref.verifyLiuResponseReference(record, 'project:other', hash), false);
  assert.equal((await ref.resolveLiuResponseReferences([record, record], 'project:detector', hash)).references.length, 0);
  assert.equal(await project.export(), before); assert.equal(await backend.get('project:detector'), before);
  const sameBackend = new MemoryProjectBackend();
  const sameStore = createOwnedProjectStore(sameBackend, services);
  await sameStore.import(before, 'project:detector');
  const sameProject = await WorkbenchProjectSession.open(sameStore, 'project:detector', 'Unused', doc);
  const sameSession = new DetectorResponseReferenceSession(sameProject, hash);
  assert.equal(sameProject.state.project.revision, saved.revision);
  assert.deepEqual(sameProject.document.authoredRecords.find(r => r.kind === record.kind), record);
  for (const wavelength of [620, 970]) {
    const restored = await sameSession.read('project:detector', saved.revision, binding, wavelength);
    const original = await session.read('project:detector', saved.revision, binding, wavelength);
    assert.deepEqual(restored, original);
    assert.equal(restored.spectralResult.status, 'unknown');
  }
  assert.equal(await sameProject.export(), before);
  assert.equal(await sameBackend.get('project:detector'), before);
  const target = createOwnedProjectStore(new MemoryProjectBackend(), services);
  await target.import(before, 'project:copy');
  const reopened = await WorkbenchProjectSession.open(target, 'project:copy', 'Unused', doc);
  const original = reopened.document.authoredRecords.find(r => r.kind === record.kind);
  assert.deepEqual(original, record);
  await assert.rejects(new DetectorResponseReferenceSession(reopened, hash).read('project:copy', reopened.state.project.revision, binding, 620), { code: 'VALIDATION_FAILED' });
  // Separate software-only scenario. Its temperature and orientation are declarations,
  // not facts from the paper. The two exact knots are never interpolated.
  const oracle = JSON.parse(readFileSync(path.join(root, 'detector-pipeline/oracles.json'), 'utf8'));
  const source = { id: 'source:liu-conditional', version: '1', sha256: record.source.source.sha256, origin: 'declared-source' };
  const temperatureK = 300, orientation = 'software-only declaration';
  const eqe = normalizeSpectrum({ schemaVersion: 1, id: 'eqe:liu-conditional', quantity: 'eqe', axis: 'nm', wavelength: 'vacuum', unit: '1',
    samples: record.source.facts.pairs.map(p => ({ x: p.wavelengthNm, y: p.eqePercent / 100 })), interpolation: { kind: 'none', maxGap: null },
    context: { temperatureK, orientation, collection: 'external-qe-no-gain', subGap: 'as-sampled-no-extension' }, source });
  const deviceId = 'device:conditional-software-only';
  const scenario = { schemaVersion: 1, id: 'scenario:conditional-software-only', version: '1', deviceId, area: null, thicknessM: null,
    temperatureK, biasV: -2, orientation, gain: { kind: 'none', value: 1 }, responseConvention: 'external-eqe-linear-small-signal',
    opticalPowerRangeW: { min: 0, max: 1 }, electrical: { minHz: 0, maxHz: 1, enbwHz: null, response: 'unverified' },
    eqeBinding: { spectrumId: eqe.id, sourceSHA256: source.sha256, deviceId, biasV: -2, temperatureK, orientation, areaM2: null, thicknessM: null }, source };
  const detector = prepareDetector(scenario, eqe);
  assert.equal(sampleSpectrum(eqe, { axis: 'nm', x: 800 }).status, 'unknown');
  for (const row of oracle.rows) {
    const result = spectralResponsivity(detector, { axis: 'nm', x: Number(row.wavelengthNm) });
    assert.equal(result.status, 'known');
    assert.ok(Math.abs(result.value - Number(row.calculatedResponsivityAW)) <= Number(row.calculatedResponsivityAW) * Number(oracle.arithmeticRelativeTolerance));
    assert.equal(result.experimentalUncertainty, null);
  }
  if (process.env.CRYSTAL_DETECTOR_REFERENCE_EVIDENCE === '1') console.log('NATIVE_DETECTOR_EVIDENCE ' + JSON.stringify({
    binding, sourceRecordSHA256: record.sourceRecordSHA256, graph: Object.fromEntries(graph), checks: 'project roundtrip, tamper, foreign-project, unknown context, conditional SI oracle' }));
});
