import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CatalogueRegistry, catalogueSnapshot } from '../../packages/data/src/catalogue.ts';
import { searchMaterials, pageMaterials, selectPropertyObservations } from '../../packages/data/src/query.ts';
import { canonicalPackJson } from '../../packages/data/src/pack.ts';
import { deriveZT } from '../../packages/core/src/derive.ts';
import { derivationFixture } from '../derivation/cases.ts';

const copy = value => JSON.parse(JSON.stringify(value));
const sha = value => createHash('sha256').update(value).digest('hex');
const encode = value => new TextEncoder().encode(canonicalPackJson(value));
export function createDataQueryFixture(validators, createArithmetic, modify = () => {}) {
    const a = derivationFixture();
    const b = copy(a); b.specimen.id = 'fixture:pellet:b'; b.outputId = 'fixture:zt:b';
    b.records.forEach((record, index) => { record.id = 'fixture:transport:b:' + index; record.subject.id = b.specimen.id; });
    b.records[0].value.value.value = 180;
    const pa = deriveZT(...a.records, validators, { phase: a.phase, specimen: a.specimen, outputId: a.outputId });
    const pb = deriveZT(...b.records, validators, { phase: b.phase, specimen: b.specimen, outputId: b.outputId });
    assert.equal(pa.status, 'known'); assert.equal(pb.status, 'known');
    const composition = { id: a.phase.compositionId, kind: 'composition', formulaLabel: 'Deliberately misleading SiO2 label', basis: 'declared synthetic formula unit', basisStatus: 'exact',
      elements: [{ element: 'Al', amount: '2' }, { element: 'O', amount: '3' }], provenance: copy(a.phase.provenance) };
    const structure = { id: 'fixture:structure', kind: 'structure', phaseId: a.phase.id, lattice: { vectors: [[2, 0, 0], [0, 2, 0], [0, 0, 2]], unit: 'angstrom', convention: 'row_vectors' },
      periodic: [true, true, true], symmetry: {}, sites: ['Al', 'Al', 'O', 'O', 'O'].map((element, i) => ({ id: 'fixture:site:' + i,
        fractional: [i / 5, 0, 0], species: [{ element, occupancy: 1 }] })), provenance: copy(a.phase.provenance) };
    a.phase.structureIds = [structure.id];
    const records = copy({ compositions: [composition], phases: [a.phase], structures: [structure], specimens: [a.specimen, b.specimen], properties: [pa.record, pb.record] });
    modify(records);
    const origin = 'https://catalogue.invalid', version = 'v1-' + 'a'.repeat(64), baseURL = origin + '/crystal-developer/data-packs/packs/synthetic_' + version + '/';
    const requests = new Map(), shards = [];
    const sources = [...new Map([a.phase, a.specimen, b.specimen, ...a.records].flatMap(record => record.provenance.sources).map(source => [source.id, source])).values()]
      .map(source => ({ id: source.id, version: source.snapshotVersion, sha256: source.snapshotHash, url: source.url,
        license: source.license, licenseURL: 'https://creativecommons.org/publicdomain/zero/1.0/', attribution: 'Explicitly synthetic hand-authored query conformance fixture' }));
    for (const [kind, values] of Object.entries(records)) {
      const bytes = encode(values), relative = kind + '.json'; requests.set(baseURL + relative, bytes);
      shards.push({ id: 'shard:' + kind, path: relative, sha256: sha(bytes), bytes: bytes.length, compressedBytes: null, records: values.length,
        kind, elements: ['Al', 'O'], propertyIds: kind === 'properties' ? [...new Set(values.map(record => record.propertyId))] : [], sourceIds: sources.map(source => source.id) });
    }
    const manifest = { schema: 1, id: 'crystal:synthetic:curated-v1', version, label: 'Synthetic query conformance', content: 'synthetic', recordSchema: 'crystal-native-pack-v1',
      sources, chemicalSystems: ['Al-O'], coverage: ['two explicit synthetic specimens'], limitations: ['Not measured performance; no global exhaustiveness'], planningDomains: [], shards };
    const manifestBytes = encode(manifest); requests.set(baseURL + 'manifest.json', manifestBytes);
    const pointer = { baseURL, manifestPath: 'manifest.json', manifestSHA256: sha(manifestBytes), id: manifest.id, version };
    let ticks = 0; const calls = [];
    const services = { sha256: async bytes => sha(bytes), hashText: async value => sha(value), now: () => ticks++, yieldControl: async () => {}, createArithmetic,
      fetch: async (url, maxBytes) => { calls.push(url); const bytes = requests.get(url); if (!bytes) return { status: 404, url, bytes: new Uint8Array() }; assert.ok(bytes.length <= maxBytes); return { status: 200, url, bytes }; } };
    const registry = new CatalogueRegistry(origin, { 'tutorial-solid-state@1': pointer }, services, validators);
    const queryServices = { ...services, validateProvenance: validators.validateProvenance, validateMaterialRow: validators.validateMaterialRow };
    return { registry, requests, pointer, services, queryServices, records, calls };
}
export async function runDataQueryCases(validators, createArithmetic, observe) {
  const checks = [];
  const check = async (name, fn) => { const observation = await fn(); const row = { name, state: 'passed', ...(observation === undefined ? {} : { observation }) }; checks.push(row); observe(row); };
  const make = modify => createDataQueryFixture(validators, createArithmetic, modify);
  const request = extra => ({ properties: [{ id: 'zt', at: { temperatureK: 500 }, minimum: 0.5 }], evidencePolicy: 'tutorial-records', unknown: 'separate', limit: 100, ...extra });
  await check('actual-loader-generated-native-two-specimen-reference', async () => {
    const fixture = make(), catalogue = await fixture.registry.open('tutorial-solid-state@1');
    const result = await searchMaterials(catalogue, request(), fixture.queryServices);
    assert.equal(result.matches.length, 2); assert.equal(result.unknown.length, 2); // phase and structure have no transferred specimen ZT
    assert.deepEqual(result.matches.map(row => row.subject.kind), ['specimen', 'specimen']);
    assert.equal(result.coverage.state, 'complete-needed-kinds'); assert.equal(result.coverage.query.truncated, false);
    assert.ok(result.matches.every(row => validators.validateMaterialRow(row)));
    return { knownSpecimens: result.matches.map(row => row.id), unknownSubjectKinds: result.unknown.map(row => row.subject.kind), visitedShards: result.coverage.visitedShards.length };
  });
  await check('threshold-excludes-b-without-rounding-or-transferring-a', async () => {
    const f = make(), catalogue = await f.registry.open('tutorial-solid-state@1');
    const result = await searchMaterials(catalogue, request({ properties: [{ id: 'zt', at: { temperatureK: 500 }, minimum: 0.9 }], subjectKinds: ['specimen'] }), f.queryServices);
    assert.deepEqual(result.matches.map(row => row.id), ['fixture:pellet']); assert.equal(result.coverage.query.excluded, 1);
  });
  await check('element-and-integer-composition-use-explicit-counts-not-label', async () => {
    const f = make(), catalogue = await f.registry.open('tutorial-solid-state@1');
    const good = await searchMaterials(catalogue, request({ elements: ['Al', 'O'], composition: { Al: 4, O: 6 }, subjectKinds: ['specimen'] }), f.queryServices);
    assert.equal(good.matches.length, 2); assert.equal(good.matches[0].formulaLabel, 'Deliberately misleading SiO2 label');
    const bad = await searchMaterials(catalogue, request({ composition: { Si: 1, O: 2 } }), f.queryServices); assert.equal(bad.matches.length + bad.unknown.length, 0);
  });
  await check('phase-subjects-do-not-inherit-specimen-properties', async () => {
    const f = make(), catalogue = await f.registry.open('tutorial-solid-state@1');
    const result = await searchMaterials(catalogue, request({ subjectKinds: ['phase'] }), f.queryServices);
    assert.equal(result.matches.length, 0); assert.equal(result.unknown.length, 1); assert.equal(result.unknown[0].properties.zt.status, 'unknown');
  });
  await check('wrong-temperature-and-source-policy-keep-unknown', async () => {
    const f = make(), catalogue = await f.registry.open('tutorial-solid-state@1');
    const cold = await searchMaterials(catalogue, request({ properties: [{ id: 'zt', at: { temperatureK: 300 }, minimum: 0.5 }], subjectKinds: ['specimen'] }), f.queryServices);
    assert.equal(cold.matches.length, 0); assert.equal(cold.unknown.length, 2);
    const real = await searchMaterials(catalogue, request({ evidencePolicy: 'reviewed-source', subjectKinds: ['specimen'] }), f.queryServices);
    assert.equal(real.matches.length, 0); assert.equal(real.unknown.length, 2);
  });
  await check('unresolved-declared-condition-cannot-become-a-query-match', async () => {
    const f = make(records => { records.properties[0].conditions.direction = ' UNKNOWN '; });
    const catalogue = await f.registry.open('tutorial-solid-state@1');
    const result = await searchMaterials(catalogue, request({ subjectKinds: ['specimen'] }), f.queryServices);
    assert.deepEqual(result.matches.map(row => row.id), ['fixture:pellet:b']);
    assert.equal(result.unknown[0].id, 'fixture:pellet');
    assert.ok(result.details.find(row => row.id === 'fixture:pellet').reasons.some(reason => reason.includes('conditions.direction:CONTEXT_UNRESOLVED')));
    assert.equal(result.observations.find(record => record.id === f.records.properties[0].id).conditions.direction, ' UNKNOWN ');
  });
  await check('duplicate-conflicting-observations-are-retained-never-preferred', async () => {
    const f = make(records => { const duplicate = copy(records.properties[0]); duplicate.id = 'fixture:zt:conflict'; duplicate.value.value.value = 0.2; records.properties.push(duplicate); });
    const catalogue = await f.registry.open('tutorial-solid-state@1'), result = await searchMaterials(catalogue, request({ subjectKinds: ['specimen'] }), f.queryServices);
    assert.deepEqual(result.matches.map(row => row.id), ['fixture:pellet:b']);
    assert.equal(result.unknown[0].properties.observationIds.length, 2); assert.ok(result.details.find(row => row.id === 'fixture:pellet').reasons.some(reason => reason.includes('MULTIPLE_COMPATIBLE')));
  });
  await check('curves-do-not-become-scalars-at-matching-sample', async () => {
    const f = make(records => { records.properties[0].value = { kind: 'curve', axis: { id: 'temperature', unit: 'K' }, samples: [{ x: 400, y: { status: 'known', value: 0.5 } }, { x: 500, y: { status: 'known', value: 1 } }], interpolation: 'none' }; });
    const catalogue = await f.registry.open('tutorial-solid-state@1'), result = await searchMaterials(catalogue, request({ subjectKinds: ['specimen'] }), f.queryServices);
    assert.equal(result.unknown.length, 1); assert.equal(result.unknown[0].properties.zt.status, 'unknown');
  });
  await check('missing-and-corrupt-shards-produce-partial-coverage', async () => {
    for (const corrupt of [false, true]) {
      const f = make(), url = f.pointer.baseURL + 'properties.json';
      if (corrupt) f.requests.set(url, encode([{ id: 'wrong' }])); else f.requests.delete(url);
      const catalogue = await f.registry.open('tutorial-solid-state@1'), result = await searchMaterials(catalogue, request({ subjectKinds: ['specimen'] }), f.queryServices);
      assert.equal(result.coverage.state, 'partial'); assert.equal(result.matches.length, 0); assert.equal(result.unknown.length, 2); assert.equal(result.coverage.missingShards.length, 1);
    }
  });
  await check('partial-property-partitions-withhold-only-affected-aggregate-decisions', async () => {
    const split = (partition, actual = partition || 'zt') => {
      const f = make(), manifestURL = f.pointer.baseURL + 'manifest.json';
      const manifest = JSON.parse(new TextDecoder().decode(f.requests.get(manifestURL)));
      const original = manifest.shards.find(shard => shard.kind === 'properties');
      const conflict = copy(f.records.properties[0]); conflict.id = 'fixture:zt:unseen'; conflict.value.value.value = 0.2;
      if (actual === 'density') { conflict.propertyId = 'density'; conflict.unit = 'kg/m3'; }
      const bytes = encode([conflict]), path = 'extra-properties.json';
      manifest.shards.push({ ...original, id: 'shard:extra-properties', path, sha256: sha(bytes), bytes: bytes.length, records: 1, propertyIds: partition ? [partition] : [] });
      const manifestBytes = encode(manifest); f.requests.set(manifestURL, manifestBytes);
      const pointer = { ...f.pointer, manifestSHA256: sha(manifestBytes) };
      const registry = new CatalogueRegistry('https://catalogue.invalid', { 'tutorial-solid-state@1': pointer }, f.services, validators);
      return { ...f, registry, extraURL: f.pointer.baseURL + path, bytes };
    };
    const relevant = split('zt');
    const partial = await relevant.registry.open('tutorial-solid-state@1');
    const result = await searchMaterials(partial, request({ subjectKinds: ['specimen'] }), relevant.queryServices);
    assert.equal(result.coverage.state, 'partial'); assert.equal(result.matches.length, 0); assert.equal(result.unknown.length, 2);
    assert.ok(result.details.every(row => row.decisions[0].reasons.includes('PROPERTY_SHARD_COVERAGE_INCOMPLETE')));
    assert.equal(result.observations.length, 2); assert.ok(result.observations.every(record => record.value.value.status === 'known'));
    relevant.requests.set(relevant.extraURL, relevant.bytes);
    const complete = await relevant.registry.open('tutorial-solid-state@1');
    const resolved = await searchMaterials(complete, request({ subjectKinds: ['specimen'] }), relevant.queryServices);
    assert.deepEqual(resolved.matches.map(row => row.id), ['fixture:pellet:b']);
    assert.ok(resolved.details.find(row => row.id === 'fixture:pellet').reasons.some(reason => reason.includes('MULTIPLE_COMPATIBLE')));
    const unrelated = split('density');
    const scoped = await unrelated.registry.open('tutorial-solid-state@1');
    const unaffected = await searchMaterials(scoped, request({ subjectKinds: ['specimen'] }), unrelated.queryServices);
    assert.equal(unaffected.coverage.state, 'partial'); assert.equal(unaffected.matches.length, 2);
    const wildcard = split('');
    const unknownPartition = await wildcard.registry.open('tutorial-solid-state@1');
    const conservative = await searchMaterials(unknownPartition, request({ subjectKinds: ['specimen'] }), wildcard.queryServices);
    assert.equal(conservative.matches.length, 0); assert.equal(conservative.unknown.length, 2);
    const contradicted = split('density', 'zt'); contradicted.requests.set(contradicted.extraURL, contradicted.bytes);
    await assert.rejects(() => contradicted.registry.open('tutorial-solid-state@1'), error => error.code === 'DATA_CORRUPT');
    return { relevantMissing: result.unknown.length, loadedObservations: result.observations.length,
      completeMatches: resolved.matches.length, unrelatedMissingMatches: unaffected.matches.length };
  });
  await check('invalid-later-record-rolls-back-entire-shard', async () => {
    const f = make(records => { records.properties[1].value.value.value = -1; }), catalogue = await f.registry.open('tutorial-solid-state@1');
    assert.equal(catalogueSnapshot(catalogue).tables.properties.size, 0); assert.equal(catalogue.describe().coverage.state, 'partial');
  });
  await check('record-source-hash-and-rights-must-match-verified-manifest', async () => {
    const f = make(records => { records.properties[0].provenance.sources[0].snapshotHash = 'f'.repeat(64); });
    const catalogue = await f.registry.open('tutorial-solid-state@1');
    assert.equal(catalogueSnapshot(catalogue).tables.properties.size, 0); assert.equal(catalogue.describe().coverage.state, 'partial');
  });
  await check('bounded-load-and-query-limits-remain-visible', async () => {
    const f = make(), limited = await f.registry.open('tutorial-solid-state@1', { budget: { maxRecords: 5000, maxShards: 1, maxBytes: 16 * 1024 * 1024, maxMilliseconds: 5000 } });
    assert.equal(limited.describe().coverage.state, 'limited');
    const catalogue = await f.registry.open('tutorial-solid-state@1'), result = await searchMaterials(catalogue, request({ subjectKinds: ['specimen'], limit: 1 }), f.queryServices);
    assert.equal(result.matches.length, 1); assert.equal(result.coverage.query.truncated, true); assert.equal(result.coverage.query.stop, 'limit');
  });
  await check('cancelled-and-unsupported-queries-are-not-empty-success', async () => {
    const f = make(), catalogue = await f.registry.open('tutorial-solid-state@1'), controller = new AbortController(); controller.abort();
    const cancelled = await searchMaterials(catalogue, request(), f.queryServices, { signal: controller.signal }); assert.equal(cancelled.coverage.query.stop, 'cancelled');
    const unsupported = await searchMaterials(catalogue, request({ properties: [{ id: 'unreviewed-property' }] }), f.queryServices); assert.equal(unsupported.coverage.query.stop, 'unsupported');
  });
  await check('immutable-get-paging-and-explicit-projection', async () => {
    const f = make(), catalogue = await f.registry.open('tutorial-solid-state@1'), result = await searchMaterials(catalogue, request({ subjectKinds: ['specimen'] }), f.queryServices);
    assert.ok(Object.isFrozen(catalogue.get('specimens', 'fixture:pellet'))); assert.equal('set' in catalogueSnapshot(catalogue).tables.specimens, false);
    assert.deepEqual(pageMaterials(result, 'matches', { offset: 1, limit: 1, fields: ['id', 'specimenId'] }), [{ id: 'fixture:pellet:b', specimenId: 'fixture:pellet:b' }]);
    assert.throws(() => pageMaterials(copy(result), 'matches', { offset: 0, limit: 1 })); assert.throws(() => pageMaterials(result, 'matches', { offset: 0, limit: 1, fields: ['__proto__'] }));
    assert.throws(() => catalogue.get('structures', 'guessed:id'), error => error.code === 'NOT_FOUND');
  });
  await check('wrong-alias-user-url-getter-and-forged-catalogue-denied', async () => {
    const f = make(), catalogue = await f.registry.open('tutorial-solid-state@1');
    await assert.rejects(() => f.registry.open('https://evil.invalid'), error => error.code === 'COVERAGE_UNAVAILABLE');
    let reads = 0; const input = request(); Object.defineProperty(input, 'limit', { enumerable: true, get() { reads++; return 100; } });
    await assert.rejects(() => searchMaterials(catalogue, input, f.queryServices)); assert.equal(reads, 0);
    await assert.rejects(() => searchMaterials({}, request(), f.queryServices));
    assert.throws(() => selectPropertyObservations([], { id: 'zt', minimum: NaN }, 'tutorial-records', validators));
  });
  await check('recipe-and-index-native-inputs-discard-oracle-fields', async () => {
    const planner = await import('../planner/fixtures.ts');
    const catalogueInput = planner.alternatives(), context = planner.context(catalogueInput);
    const f = make(records => {
      records.compositions.push(...catalogueInput.species.map(species => species.composition));
      records.phases.push(...catalogueInput.species.map(species => ({ id: species.phaseId, kind: 'phase', compositionId: species.composition.id,
        formulaLabel: species.composition.formulaLabel, label: 'Synthetic standalone planner fixture phase', structureIds: [], provenance: species.composition.provenance })));
      records.recipes = [{ id: 'fixture:planning', kind: 'synthetic-planning-fixture', content: 'synthetic', catalogue: catalogueInput, request: planner.request(),
        context: { ...context, reactionRecords: [...context.reactionRecords.entries()] }, expected: { mustNeverReachSolver: 'SECRET_ORACLE' }, observedProducerSets: [['SECRET_ORACLE']], limitations: ['Synthetic fixture'] }];
      records.index = [{ id: 'fixture:index', kind: 'synthetic-coverage', content: 'synthetic', schema: 1, cases: [{ expected: 'SECRET_ORACLE' }], limitations: ['Synthetic fixture'] }];
    });
    const catalogue = await f.registry.open('tutorial-solid-state@1'), data = catalogueSnapshot(catalogue);
    assert.equal(data.tables.recipes.size, 1); assert.equal(data.tables.index.size, 1);
    assert.equal(JSON.stringify([...data.tables.recipes.values()]).includes('SECRET_ORACLE'), false);
    assert.equal(JSON.stringify(catalogue.indexes()).includes('SECRET_ORACLE'), false);
    assert.deepEqual(catalogue.studies(), []); assert.deepEqual(catalogue.sourceRecipes(), []);
  });
  return checks;
}
