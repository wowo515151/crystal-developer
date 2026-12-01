import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from '../scripts/acquisition.mjs';
import { assertNoRootExtensions } from '../scripts/bootstrap-policy.mjs';
import { validateNormalizedRecord } from './validate-records.mjs';

export const sha = value => createHash('sha256').update(value).digest('hex');
const clone = value => JSON.parse(JSON.stringify(value));
const gcd = (a, b) => b ? gcd(b, a % b) : a;
const exactKeys = (value, keys) => { assert.ok(value && typeof value === 'object' && !Array.isArray(value)); assert.deepEqual(Object.keys(value).sort(), [...keys].sort()); };
export function validatePackIndex(record, content) {
  assert.equal(record.content, content); assert.equal(record.schema, 1);
  if (content === 'real') {
    exactKeys(record, ['id', 'kind', 'content', 'schema', 'selection', 'records', 'recipeLinks', 'limitations']);
    assert.equal(record.kind, 'curated-coverage'); assert.equal(record.selection.length, 14); assert.ok(record.records.length <= 28);
    assert.ok(Array.isArray(record.recipeLinks) && record.recipeLinks.length <= 28);
    for (const link of record.recipeLinks) {
      exactKeys(link, ['recipeId', 'targetLabel', 'compositionIds', 'match', 'phaseMatch', 'plannerEligible']);
      assert.equal(link.match, 'composition_only'); assert.equal(link.phaseMatch, 'unresolved'); assert.equal(link.plannerEligible, false); assert.ok(link.compositionIds.length <= 2);
    }
    for (const row of record.selection) {
      exactKeys(row, ['label', 'key', 'eligible', 'selected', 'status']); assert.ok(Number.isSafeInteger(row.eligible) && row.eligible >= 0 && row.eligible <= 100000);
      assert.ok(row.selected.length <= 2); row.selected.forEach(id => assert.match(id, /^JVASP-[1-9][0-9]{0,9}$/));
      assert.equal(row.status, row.selected.length ? 'covered-computed-only' : 'missing-in-curation-bounds');
    }
    for (const row of record.records) { exactKeys(row, ['sourceRecord', 'targetLabel', 'reducedCountKey', 'compositionId', 'phaseId', 'structureId', 'externalPhaseMatch', 'recipeMatch']); assert.equal(row.externalPhaseMatch, 'unresolved'); assert.ok(['not-established', 'composition-only-unresolved'].includes(row.recipeMatch)); }
  } else if (record.kind === 'synthetic-coverage') {
    exactKeys(record, ['id', 'kind', 'content', 'schema', 'cases', 'limitations']); assert.ok(record.cases.length <= 2);
  } else {
    exactKeys(record, ['id', 'schema', 'kind', 'content', 'publicCatalogueAlias', 'costScenarioAlias', 'observations', 'expectedParetoSpecimenIds', 'nativeSpecimenRanking', 'limitations']);
    assert.equal(record.kind, 'synthetic-reference-coverage'); assert.equal(record.publicCatalogueAlias, 'tutorial-solid-state@1'); assert.equal(record.costScenarioAlias, 'baseline'); assert.equal(record.observations.length, 2);
  }
}

export function orderedCounts(structure) {
  assert.ok(Array.isArray(structure.sites) && structure.sites.length > 0);
  const counts = {};
  for (const site of structure.sites) {
    assert.equal(site.species.length, 1); const species = site.species[0]; assert.equal(species.occupancy, 1);
    assert.match(species.element, /^[A-Z][a-z]?$/);
    counts[species.element] = (counts[species.element] ?? 0) + 1;
  }
  return counts;
}
export function chemicalSystemsFor(compositions) {
  assert.ok(Array.isArray(compositions) && compositions.length > 0);
  return [...new Set(compositions.map(composition => {
    assert.ok(Array.isArray(composition.elements) && composition.elements.length > 0);
    const symbols = composition.elements.map(entry => entry.element);
    assert.ok(symbols.every(symbol => typeof symbol === 'string' && /^[A-Z][a-z]?$/.test(symbol)));
    return [...new Set(symbols)].sort().join('-');
  }))].sort();
}
export function reducedKey(counts) {
  const entries = Object.entries(counts).sort(([a], [b]) => a.localeCompare(b, 'en'));
  assert.ok(entries.length > 0);
  for (const [, count] of entries) assert.ok(Number.isSafeInteger(count) && count > 0 && count <= 10000);
  const divisor = entries.map(([, count]) => count).reduce(gcd);
  return entries.map(([element, count]) => element + ':' + count / divisor).join('|');
}
export function makeSelection(policy) {
  assert.equal(policy.schema, 1); assert.equal(policy.maximumPerComposition, 2);
  assert.equal(policy.maximumStructures, 28); assert.equal(policy.maximumSitesPerStructure, 64); assert.equal(policy.maximumTotalSites, 1792);
  assert.ok(policy.targets.length === 14);
  const targets = new Map(policy.targets.map(target => [reducedKey(target.elements), { target, candidates: [], eligible: 0 }]));
  assert.equal(targets.size, policy.targets.length);
  const offer = record => {
    if (record.structure.sites.length > policy.maximumSitesPerStructure) return;
    const key = reducedKey(orderedCounts(record.structure)); const slot = targets.get(key); if (!slot) return;
    assert.match(record.sourceRecord, /^JVASP-[1-9][0-9]{0,9}$/); slot.eligible++;
    slot.candidates.push(record);
    slot.candidates.sort((a, b) => Number(a.sourceRecord.slice(6)) - Number(b.sourceRecord.slice(6)));
    slot.candidates.length = Math.min(slot.candidates.length, policy.maximumPerComposition);
  };
  const finish = () => ({ records: [...targets.values()].flatMap(slot => slot.candidates.map(record => ({ record, target: slot.target }))),
    coverage: [...targets.values()].map(slot => ({ label: slot.target.label, key: reducedKey(slot.target.elements), eligible: slot.eligible,
      selected: slot.candidates.map(record => record.sourceRecord), status: slot.candidates.length ? 'covered-computed-only' : 'missing-in-curation-bounds' })) });
  return { offer, finish };
}

export async function selectStream(filename, expected, policy) {
  const selection = makeSelection(policy), digest = createHash('sha256');
  let bytes = 0, count = 0, pendingBytes = 0, pending = [];
  const consume = line => { assert.ok(line.length > 0 && line.length <= 16 * 1024 * 1024); const record = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(line)); selection.offer(record); count++; assert.ok(count <= 100000); };
  for await (const chunk of createReadStream(filename, { highWaterMark: 65536 })) {
    bytes += chunk.length; assert.ok(bytes <= 2 * 1024 * 1024 * 1024); digest.update(chunk);
    let start = 0;
    for (;;) {
      const end = chunk.indexOf(10, start); if (end < 0) break;
      const tail = chunk.subarray(start, end); assert.ok(pendingBytes + tail.length <= 16 * 1024 * 1024);
      consume(pending.length ? Buffer.concat([...pending, tail], pendingBytes + tail.length) : tail);
      pending = []; pendingBytes = 0; start = end + 1;
    }
    if (start < chunk.length) { pending.push(chunk.subarray(start)); pendingBytes += chunk.length - start; assert.ok(pendingBytes <= 16 * 1024 * 1024); }
  }
  assert.equal(pendingBytes, 0); assert.equal(count, expected.records); assert.equal(digest.digest('hex'), expected.sha256);
  return { ...selection.finish(), inputRecords: count, inputBytes: bytes, inputSHA256: expected.sha256 };
}

export function splitRecords(records, canonical) {
  const chunks = []; let current = [];
  for (const record of [...records].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) {
    const next = [...current, record]; let size;
    try { size = Buffer.byteLength(canonical(next)); } catch { size = Infinity; }
    if (next.length > 2000 || size > 2 * 1024 * 1024) { assert.ok(current.length > 0, 'single record exceeds shard limit'); chunks.push(current); current = [record]; }
    else current = next;
    assert.ok(Buffer.byteLength(canonical(current)) <= 2 * 1024 * 1024);
  }
  if (current.length) chunks.push(current);
  return chunks;
}

export function emitPack(pack, directory, api) {
  const { canonicalPackJson, validatePackManifest } = api;
  const shards = [], inventory = []; let total = 0;
  const allIds = new Set();
  for (const [kind, records] of Object.entries(pack.records)) {
    for (const record of records) { assert.ok(!allIds.has(record.id), 'duplicate cross-shard record ID'); allIds.add(record.id); pack.validate(kind, record); }
    let part = 0;
    for (const batch of splitRecords(records, canonicalPackJson)) {
      const text = canonicalPackJson(batch), bytes = Buffer.byteLength(text), digest = sha(text);
      const relative = `${kind}/${kind}_${String(part++).padStart(3, '0')}_${digest.slice(0, 16)}.json`;
      mkdirSync(path.dirname(path.join(directory, relative)), { recursive: true }); writeFileSync(path.join(directory, relative), text, { flag: 'wx' });
      total += bytes; assert.ok(total <= 64 * 1024 * 1024);
      const elements = [...new Set(batch.flatMap(record => pack.elements(kind, record)))].sort();
      const propertyIds = [...new Set(batch.flatMap(record => kind === 'properties' ? [record.propertyId] : []))].sort();
      const sourceIds = [...new Set(batch.flatMap(record => pack.sourceIds(kind, record)))].sort();
      shards.push({ id: `${pack.id}:${kind}:${part}`, path: relative, sha256: digest, bytes, compressedBytes: null,
        records: batch.length, kind, elements, propertyIds, sourceIds });
      inventory.push({ path: relative, bytes, sha256: digest, records: batch.length });
    }
  }
  const manifest = validatePackManifest({ schema: 1, id: pack.id, version: pack.version, label: pack.label,
    content: pack.content, recordSchema: 'crystal-native-pack-v1', sources: pack.sources, chemicalSystems: pack.chemicalSystems,
    coverage: pack.coverage, limitations: pack.limitations, planningDomains: pack.planningDomains, shards });
  const text = canonicalPackJson(manifest); assert.ok(Buffer.byteLength(text) <= 256 * 1024);
  writeFileSync(path.join(directory, 'manifest.json'), text, { flag: 'wx' });
  return { id: pack.id, version: pack.version, content: pack.content, manifestSHA256: sha(text), bytes: total,
    records: Object.fromEntries(Object.entries(pack.records).map(([kind, records]) => [kind, records.length])),
    files: [...inventory, { path: 'manifest.json', bytes: Buffer.byteLength(text), sha256: sha(text) }], manifest };
}

export async function loadNative() {
  const validators = await import('../packages/contracts/generated/validators.mjs');
  const geometry = await import('../packages/core/src/structures.ts');
  const properties = await import('../packages/core/src/properties.ts');
  const composition = await import('../packages/core/src/composition.ts');
  const { RationalArithmetic } = await import('../packages/core/src/rational.ts');
  const { default: Fraction } = await import('fraction.js');
  const { inspectJson } = await import('../packages/contracts/src/json.ts');
  const pack = await import('../packages/data/src/pack.ts');
  const elements = JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum;
  return { validators: { ...validators, elements }, ...geometry, ...properties, ...composition, inspectJson, digest: sha,
    arithmetic: () => new RationalArithmetic(Fraction), ...pack };
}

export function realRecords(selection, pins, api) {
  const compositions = [], phases = [], structures = [], properties = [], lookups = [];
  let sites = 0;
  for (const { record, target } of selection.records) {
    validateNormalizedRecord(record, pins, api.validators, api);
    const structure = record.structure; sites += structure.sites.length; assert.ok(sites <= 1792);
    api.validateStructure(structure, api.validators);
    assert.equal(structure.provenance.origin, 'first_principles'); assert.equal(structure.provenance.phaseMatch, 'unresolved');
    assert.equal(record.sourceSnapshot, pins.source.id); assert.equal(structure.provenance.sources[0].snapshotHash, pins.source.sha256);
    const counts = orderedCounts(structure);
    const compositionID = structure.id.replace(/:structure$/, ':composition'); assert.notEqual(compositionID, structure.id);
    const provenance = (method, inputs) => ({ ...clone(structure.provenance), extraction: 'derived', methodId: method,
      methodVersion: '1', inputIds: inputs, limitations: [...structure.provenance.limitations,
        'Exact nominal ordered unit-cell counts; reduced formula is a label, not a measured composition or global phase identity.'] });
    const composition = api.normalizeComposition({ id: compositionID, kind: 'composition', formulaLabel: target.label,
      basis: 'ordered source unit cell', basisStatus: 'exact', elements: Object.entries(counts).map(([element, amount]) => ({ element, amount: String(amount) })),
      provenance: provenance('curation:ordered-site-count', [structure.id]) }, api.validators, api.arithmetic());
    const phase = { id: structure.phaseId, kind: 'phase', compositionId: composition.id, formulaLabel: target.label,
      label: 'Source-computed ' + target.label + ' (' + record.sourceRecord + ')',
      structureIds: [structure.id], provenance: provenance('curation:source-owned-phase', [structure.id, composition.id]) };
    api.validatePhase(phase, api.validators);
    for (const observation of record.properties) { api.validatePropertyRecord(observation, api.validators); assert.equal(observation.subject.id, structure.id); properties.push(observation); }
    compositions.push(composition); phases.push(phase); structures.push(structure);
    lookups.push({ sourceRecord: record.sourceRecord, targetLabel: target.label, reducedCountKey: reducedKey(counts),
      compositionId: composition.id, phaseId: phase.id, structureId: structure.id, externalPhaseMatch: 'unresolved', recipeMatch: 'not-established' });
  }
  api.validateIdentityRecords({ compositionIds: compositions.map(value => value.id), phases, structures, specimens: [] }, api.validators);
  return { compositions, phases, structures, properties,
    index: [{ id: 'index:real:curated-coverage', kind: 'curated-coverage', content: 'real', schema: 1,
      selection: selection.coverage, records: lookups, recipeLinks: [], limitations: ['No formula-global phase joins or scientific planner eligibility.'] }] };
}

async function syntheticRecords(policy, api) {
  const fixtures = await import('../tests/planner/fixtures.ts');
  const { buildProducerIndex } = await import('../packages/planner/src/index.ts');
  const { planRoutes } = await import('../packages/planner/src/search.ts');
  const recipes = [], byComposition = new Map(), byPhase = new Map();
  for (const expected of policy.syntheticCases) {
    const catalogue = fixtures[expected.name](), request = fixtures.request(), context = fixtures.context(catalogue);
    const index = buildProducerIndex(catalogue, api.validators, api.arithmetic, context);
    let tick = 0;
    const result = await planRoutes(index, request, { context, createArithmetic: api.arithmetic, digest: async text => sha(text),
      now: () => tick++, yieldControl: async () => {} });
    const outcome = result.outcomes[0]; assert.equal(outcome.state, 'found');
    const producerSets = outcome.routes.map(route => [...route.producerIds].sort()).sort();
    assert.deepEqual(producerSets, expected.expectedProducerSets);
    if (expected.sharedIntermediateExtent) {
      const operation = outcome.routes[0].scenario.operations.find(operation => operation.recipe.id === 'recipe:make-i');
      assert.equal(operation.extent.value, expected.sharedIntermediateExtent);
    }
    for (const species of catalogue.species) {
      assert.equal(species.composition.provenance.origin, 'synthetic_fixture');
      api.normalizeComposition(species.composition, api.validators, api.arithmetic());
      byComposition.set(species.composition.id, species.composition);
      byPhase.set(species.phaseId, { id: species.phaseId, kind: 'phase', compositionId: species.composition.id,
        formulaLabel: species.composition.formulaLabel, label: 'Synthetic algebra phase ' + species.phaseId,
        structureIds: [], provenance: clone(species.composition.provenance) });
    }
    const contextData = { ...context, reactionRecords: [...context.reactionRecords.entries()] };
    recipes.push({ id: 'synthetic:planner:' + expected.name, kind: 'synthetic-planning-fixture', content: 'synthetic',
      catalogue, request, context: contextData, expected: clone(expected), observedProducerSets: producerSets,
      limitations: ['Hand-authored nominal algebra; no real recipe, measured property, price or synthesis-feasibility assertion.'] });
  }
  const compositions = [...byComposition.values()], phases = [...byPhase.values()];
  api.validateIdentityRecords({ compositionIds: compositions.map(value => value.id), phases, structures: [], specimens: [] }, api.validators);
  return { compositions, phases, recipes, index: [{ id: 'index:synthetic:planning', kind: 'synthetic-coverage', content: 'synthetic',
    schema: 1, cases: policy.syntheticCases, limitations: ['Synthetic fixtures only; all route answers scoped to their finite catalogues.'] }] };
}

export async function verifyEmittedPack(output, directory, api) {
  const { buildProducerIndex } = await import('../packages/planner/src/index.ts');
  const { reviewSolidStateRecipe } = await import('../recipe-pipeline/semantic-review.ts');
  const records = new Map();
  const sources = new Set(output.manifest.sources.map(source => source.id));
  const validate = (kind, record, content, sourceIds) => {
    assert.equal(content, output.content); assert.ok(sourceIds.every(source => sources.has(source)));
    if (kind === 'compositions') api.normalizeComposition(record, api.validators, api.arithmetic());
    else if (kind === 'phases') api.validatePhase(record, api.validators);
    else if (kind === 'specimens') api.validateSpecimen(record, api.validators);
    else if (kind === 'structures') api.validateStructure(record, api.validators);
    else if (kind === 'properties') api.validatePropertyRecord(record, api.validators);
    else {
      api.inspectJson(record, { maxBytes: 2 * 1024 * 1024, maxNodes: 200000, maxDepth: 64, maxArrayLength: 20000 });
      assert.equal(record.content, content); assert.equal(record.schema ?? 1, 1);
      if (kind === 'index') validatePackIndex(record, content);
      if (kind === 'recipes') {
        if (content === 'synthetic') {
          assert.ok(['synthetic-planning-fixture', 'synthetic-reference-study'].includes(record.kind));
          const context = { ...record.context, reactionRecords: new Map(record.context.reactionRecords) };
          buildProducerIndex(record.catalogue, api.validators, api.arithmetic, context);
        } else {
          exactKeys(record, ['id', 'schema', 'kind', 'content', 'projection', 'review', 'provenance', 'links', 'limitations']);
          assert.equal(record.kind, 'source-recipe-metadata'); assert.equal(record.id, record.projection.id);
          const reviewed = reviewSolidStateRecipe(record.projection, api.validators, api.arithmetic, { sha256: '4be37c9ab9aa23d7ceaaec692e6900f391e628b175d56b89995fa501a5130ab0' });
          assert.deepEqual(record.review, reviewed); assert.deepEqual(record.provenance, reviewed.provenance);
          assert.equal(reviewed.planning, 'quarantined'); assert.equal(reviewed.phaseMatch, 'unresolved'); assert.equal(reviewed.elementBalance, 'nominal-conserved');
          assert.equal(record.links.match, 'composition_only'); assert.equal(record.links.phaseMatch, 'unresolved'); assert.equal(record.links.plannerEligible, false);
        }
      }
    }
    if (record.provenance) {
      assert.equal(record.provenance.origin === 'synthetic_fixture', content === 'synthetic');
      if (content === 'real') for (const source of record.provenance.sources) assert.ok(sources.has(source.id));
    }
    const rows = records.get(kind) ?? []; rows.push(record); records.set(kind, rows);
  };
  const root = realpathSync(directory), baseURL = 'https://pack-verification.invalid/crystal-developer/data-packs/';
  const loader = new api.PackLoader({ sha256: async bytes => sha(bytes), validateRecord: validate,
    fetch: async (url, maximumBytes) => {
      assert.ok(url.startsWith(baseURL)); const relative = url.slice(baseURL.length);
      assert.match(relative, /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.json$/);
      const file = path.join(root, relative), resolved = realpathSync(file), stat = lstatSync(file);
      assert.ok(resolved.startsWith(root + path.sep) && stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size <= maximumBytes);
      return { status: 200, url, bytes: new Uint8Array(readFileSync(file)) };
    } });
  const manifest = await loader.manifest({ baseURL, manifestPath: 'manifest.json', manifestSHA256: output.manifestSHA256,
    id: output.id, version: output.version });
  for (const shard of manifest.value.shards) await loader.shard(manifest.value, shard.id);
  const compositions = records.get('compositions') ?? [], phases = records.get('phases') ?? [], structures = records.get('structures') ?? [], specimens = records.get('specimens') ?? [];
  api.validateIdentityRecords({ compositionIds: compositions.map(record => record.id), phases, structures, specimens }, api.validators);
  const compositionByID = new Map(compositions.map(record => [record.id, record]));
  for (const structure of structures) {
    const phase = phases.find(record => record.id === structure.phaseId); assert.ok(phase);
    const composition = compositionByID.get(phase.compositionId); assert.ok(composition);
    assert.deepEqual(Object.fromEntries(composition.elements.map(item => [item.element, Number(item.amount)])), orderedCounts(structure));
    assert.equal(composition.basis, 'ordered source unit cell');
  }
  for (const property of records.get('properties') ?? []) {
    const subjects = property.subject.kind === 'specimen' ? specimens : property.subject.kind === 'phase' ? phases : structures;
    assert.ok(subjects.some(subject => subject.id === property.subject.id), 'property subject must be present in immutable pack');
  }
  const recipes = records.get('recipes') ?? [];
  const recipeIDs = new Set(recipes.flatMap(record => record.catalogue?.producers?.map(producer => producer.recipe.id) ?? []));
  for (const specimen of specimens) for (const history of specimen.processingHistoryIds) assert.ok(recipeIDs.has(history), 'specimen history must resolve to a validated native recipe');
  for (const record of recipes.filter(record => record.kind === 'synthetic-reference-study')) {
    const specimen = specimens.find(specimen => specimen.id === record.specimenId); assert.ok(specimen);
    assert.deepEqual(specimen.processingHistoryIds, record.binding.processingHistoryIds);
    assert.deepEqual(record.catalogue.scope.allowedProducerIds, record.binding.allowedProducerIds);
    assert.equal(record.binding.outputSpecimenId, specimen.id); assert.deepEqual(record.binding.allowedProducerIds, [record.recipeId.replace(/^recipe:/, '')]);
    assert.equal(record.request.targets[0].spec.grade.value, specimen.conditions.grade);
    assert.equal(record.request.targets[0].spec.form.value, specimen.form);
  }
  for (const recipe of recipes.filter(record => record.kind === 'source-recipe-metadata')) for (const id of recipe.links.compositionIds) assert.ok(compositionByID.has(id));
  return { state: 'passed', actualPackLoader: true, shards: manifest.value.shards.length,
    records: Object.fromEntries([...records].map(([kind, values]) => [kind, values.length])),
    completeIdentityGraph: true, structureCompositionCounts: true, propertySubjects: true };
}

function packDefinition(records, pins, policy, policyHash, api, synthetic = false, additionalSources = []) {
  const kind = synthetic ? 'synthetic' : 'real';
  const fixtureFiles = ['tests/planner/fixtures.ts', 'tests/reactions/fixtures.ts', 'tests/composition/fixtures.ts', 'tests/process/fixtures.ts',
    'tests/material-flow/fixtures.ts', 'tests/economics/fixtures.ts', 'data-pipeline/synthetic-study.mjs'];
  const source = synthetic ? { id: 'firstparty:synthetic-studies', version: process.env.GITHUB_SHA,
    sha256: sha(api.canonicalPackJson(Object.fromEntries(fixtureFiles.map(file => [file, sha(readFileSync(file))])))),
    url: `https://github.com/wowo515151/crystal-developer/tree/${process.env.GITHUB_SHA}`,
    license: 'MIT', licenseURL: 'https://opensource.org/license/mit', attribution: 'Crystal Developer hand-authored synthetic studies; SHA256 of canonical first-party fixture file-hash inventory, not measured scientific data' }
    : { id: pins.source.id, version: 'figshare-v11', sha256: pins.source.sha256, url: pins.source.metadataURL,
      license: pins.source.license, licenseURL: pins.source.licenseURL, attribution: 'JARVIS-DFT, NIST; Figshare DOI10.6084/m9.figshare.6815699.v11; source JIDs and methods retained per record' };
  const sources = synthetic ? [source, { id: 'firstparty:synthetic-pellet-values', version: process.env.GITHUB_SHA,
    sha256: sha(readFileSync('data-pipeline/synthetic-study.mjs')),
    url: `https://github.com/wowo515151/crystal-developer/blob/${process.env.GITHUB_SHA}/data-pipeline/synthetic-study.mjs`,
    license: 'MIT', licenseURL: 'https://opensource.org/license/mit', attribution: 'First-party explicitly synthetic hand-declared 500K transport and pellet accounting fixture values' }] : [source, ...additionalSources];
  assert.equal(new Set(sources.map(source => source.id)).size, sources.length);
  const structureElements = new Map((records.structures ?? []).map(value => [value.id, Object.keys(orderedCounts(value))]));
  const compositionElements = new Map((records.compositions ?? []).map(value => [value.id, value.elements.map(item => item.element)]));
  const phaseElements = new Map((records.phases ?? []).map(value => [value.id, compositionElements.get(value.compositionId) ?? []]));
  const specimenElements = new Map((records.specimens ?? []).map(value => [value.id, phaseElements.get(value.phaseId) ?? []]));
  const definition = { id: `crystal:${kind}:curated-v1`,
    label: synthetic ? 'Synthetic finite planning examples' : 'Curated JARVIS computed structures and method-specific gaps', content: kind, sources, records,
    chemicalSystems: chemicalSystemsFor(records.compositions),
    coverage: synthetic ? [...policy.syntheticCases.map(value => 'synthetic:' + value.name), 'synthetic:Al2O3-pellet-500K', 'synthetic:baseline-cost'] : policy.targets.map(value => 'curation-target:' + value.label),
    limitations: synthetic ? ['All records and expected route answers are synthetic; no real-world evidence or prices.'] : policy.realLimitations,
    planningDomains: synthetic ? ['synthetic-finite-planning'] : [],
    validate(recordKind, record) {
      if (recordKind === 'compositions') api.normalizeComposition(record, api.validators, api.arithmetic());
      else if (recordKind === 'phases') api.validatePhase(record, api.validators);
      else if (recordKind === 'specimens') api.validateSpecimen(record, api.validators);
      else if (recordKind === 'structures') api.validateStructure(record, api.validators);
      else if (recordKind === 'properties') api.validatePropertyRecord(record, api.validators);
      else { api.inspectJson(record, { maxBytes: 2 * 1024 * 1024, maxNodes: 200000, maxArrayLength: 20000 }); assert.equal(record.content, kind); if (recordKind === 'index') validatePackIndex(record, kind); }
      if (record.provenance) assert.equal(record.provenance.origin === 'synthetic_fixture', synthetic);
    },
    elements(recordKind, record) { return recordKind === 'compositions' ? record.elements.map(value => value.element)
      : recordKind === 'structures' ? Object.keys(orderedCounts(record)) : recordKind === 'phases' ? phaseElements.get(record.id) ?? []
      : recordKind === 'specimens' ? specimenElements.get(record.id) ?? []
      : recordKind === 'properties' ? (record.subject.kind === 'specimen' ? specimenElements.get(record.subject.id) : record.subject.kind === 'phase' ? phaseElements.get(record.subject.id) : structureElements.get(record.subject.id)) ?? [] : []; },
    sourceIds() { return sources.map(source => source.id); } };
  const recordHashes = Object.fromEntries(Object.entries(records).map(([recordKind, values]) => [recordKind,
    values.map(record => ({ id: record.id, sha256: sha(api.canonicalPackJson(record)) })).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)]));
  definition.version = 'v1-' + sha(api.canonicalPackJson({ policyHash, generatorSHA256: sha(readFileSync('data-pipeline/build-packs.mjs')),
    sources, id: definition.id, label: definition.label, recordSchema: 'crystal-native-pack-v1', chemicalSystems: definition.chemicalSystems,
    content: kind, coverage: definition.coverage, limitations: definition.limitations, planningDomains: definition.planningDomains, recordHashes }));
  return definition;
}

async function main() {
  const report = { schema: 1, task: 'CD-040', state: 'running', startedAt: new Date().toISOString(), sourceRepository: process.env.GITHUB_REPOSITORY,
    sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT };
  let stage = 'policy';
  try {
    assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); assert.equal(process.version, 'v24.22.3');
    assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer'); assert.equal(process.env.GITHUB_REF, 'refs/heads/main'); assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
    const [filename, digest, count] = process.argv.slice(2); assert.equal(process.argv.length, 5);
    assert.match(digest, /^[0-9a-f]{64}$/); assert.match(count, /^[1-9][0-9]{0,5}$/);
    const input = realpathSync(filename), directory = path.dirname(input);
    assert.equal(path.basename(input), 'curated.jsonl'); assert.equal(path.dirname(directory), realpathSync(os.tmpdir())); assert.match(path.basename(directory), /^cd038-[A-Za-z0-9_-]+$/);
    const stat = lstatSync(filename); assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1);
    const policyBytes = readFileSync('data-pipeline/curation-policy.json'), policy = JSON.parse(policyBytes), policyHash = sha(policyBytes);
    const pins = JSON.parse(readFileSync('data-pipeline/reviewed-pins.json', 'utf8'));
    assert.equal(policy.sourceID, pins.source.id); assert.equal(policy.sourceSHA256, pins.source.sha256);
    const { default: ts } = await import('typescript'); assert.equal(ts.version, '5.9.3');
    const roots = ['packages/core/src/composition.ts', 'packages/core/src/structures.ts', 'packages/core/src/properties.ts', 'packages/core/src/derive.ts',
      'packages/planner/src/index.ts', 'packages/planner/src/search.ts', 'packages/economics/src/evaluate.ts', 'packages/data/src/pack.ts'];
    const program = ts.createProgram(roots, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false,
      allowImportingTsExtensions: true, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], types: [] });
    report.typeDiagnostics = ts.getPreEmitDiagnostics(program).slice(0, 50).map(item => ({ code: item.code, file: item.file?.fileName,
      ...(item.file && item.start !== undefined ? (() => { const p = item.file.getLineAndCharacterOfPosition(item.start); return { line: p.line + 1, column: p.character + 1 }; })() : {}),
      message: ts.flattenDiagnosticMessageText(item.messageText, '\n') })); assert.deepEqual(report.typeDiagnostics, []);
    const api = await loadNative();
    stage = 'source-selection';
    const selection = await selectStream(input, { sha256: digest, records: Number(count) }, policy);
    assert.ok(selection.records.length > 0 && selection.records.length <= policy.maximumStructures);
    report.input = { sha256: digest, records: selection.inputRecords, bytes: selection.inputBytes }; report.coverage = selection.coverage;
    stage = 'real-identity';
    const realData = realRecords(selection, pins, api);
    stage = 'source-recipes';
    const { selectRecipeMetadata } = await import('./select-recipes.mjs');
    const selectedRecipes = await selectRecipeMetadata(policy, realData, api);
    realData.recipes = selectedRecipes.recipes;
    realData.index[0].recipeLinks = selectedRecipes.recipes.map(record => ({ recipeId: record.id, ...record.links }));
    for (const row of realData.index[0].records) if (selectedRecipes.recipes.some(record => record.links.compositionIds.includes(row.compositionId))) row.recipeMatch = 'composition-only-unresolved';
    report.recipeSelection = { audit: selectedRecipes.audit, coverage: selectedRecipes.coverage };
    const real = packDefinition(realData, pins, policy, policyHash, api, false, selectedRecipes.sources);
    stage = 'synthetic-solver';
    const syntheticData = await syntheticRecords(policy, api);
    stage = 'synthetic-reference';
    const { buildSyntheticStudy } = await import('./synthetic-study.mjs');
    const reference = await buildSyntheticStudy(api);
    for (const [kind, records] of Object.entries(reference)) syntheticData[kind] = [...(syntheticData[kind] ?? []), ...records];
    const synthetic = packDefinition(syntheticData, pins, policy, policyHash, api, true);
    mkdirSync('pack-publication');
    const packs = [];
    for (const pack of [real, synthetic]) {
      stage = 'emission';
      const basePath = `packs/${pack.content}_${pack.version}/`, directory = path.join('pack-publication', basePath);
      const output = emitPack(pack, directory, api);
      stage = 'loader-reload';
      output.verification = await verifyEmittedPack(output, directory, api); packs.push({ ...output, basePath });
    }
    assert.ok(packs.reduce((total, pack) => total + pack.files.reduce((sum, file) => sum + file.bytes, 0), 0) <= 64 * 1024 * 1024);
    const index = { schema: 1, id: 'crystal:pack-publication-index', sourceRepository: report.sourceRepository, sourceCommit: report.sourceCommit,
      packs: packs.map(pack => ({ id: pack.id, version: pack.version, content: pack.content, basePath: pack.basePath, manifestPath: 'manifest.json', manifestSHA256: pack.manifestSHA256 })) };
    const indexText = api.canonicalPackJson(index); writeFileSync('pack-publication/index.json', indexText, { flag: 'wx' });
    report.state = 'passed'; report.curationPolicySHA256 = policyHash;
    report.input = { sha256: digest, records: selection.inputRecords, bytes: selection.inputBytes }; report.coverage = selection.coverage;
    report.packs = packs; report.index = { path: 'index.json', sha256: sha(indexText), bytes: Buffer.byteLength(indexText) };
    report.limitations = ['Real recipe metadata remains text-mined/unreviewed/phase-unresolved and quarantined; no executable planner exports.', 'No publication/deployment or scientific eligibility is performed by this script.'];
    report.sourceHashes = Object.fromEntries(['data-pipeline/build-packs.mjs', 'data-pipeline/synthetic-study.mjs', 'data-pipeline/select-recipes.mjs', 'data-pipeline/curation-policy.json',
      'packages/data/src/pack.ts', 'packages/core/src/derive.ts', 'packages/economics/src/scenario.ts', 'packages/economics/src/evaluate.ts'].map(file => [file, sha(readFileSync(file))]));
  } catch (error) {
    report.state = 'failed'; report.error = { stage, code: 'PACK_BUILD_REJECTED',
      ...(['DATA_CORRUPT', 'RESOURCE_LIMIT', 'VALIDATION_FAILED', 'UNSUPPORTED_CAPABILITY', 'UNSUPPORTED', 'ERR_ASSERTION'].includes(error?.code) ? { nativeCode: error.code } : {}),
      ...(['species', 'process', 'index', 'search', 'flow', 'scenario', 'cost', 'transport'].includes(error?.checkpoint) ? { checkpoint: error.checkpoint } : {}),
      ...(['CompositionError', 'ProcessError', 'PropertyError', 'EconomicsError', 'PackError', 'AssertionError', 'Error'].includes(error?.nativeName) ? { nativeName: error.nativeName } : {}),
      ...(Array.isArray(error?.reasonCodes) ? { reasonCodes: error.reasonCodes.filter(code => typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(code)).slice(0, 16) } : {}),
      ...(typeof error?.nativeLocation === 'string' && /^packages\/(?:core|economics|planner|ranking)\/src\/[A-Za-z0-9_.-]+\.ts:[0-9]+:[0-9]+$/.test(error.nativeLocation) ? { nativeLocation: error.nativeLocation } : {}) };
    process.exitCode = 1;
  }
  report.finishedAt = new Date().toISOString(); mkdirSync('pack-publication-evidence', { recursive: true });
  const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 4 * 1024 * 1024); writeFileSync('pack-publication-evidence/report.json', text);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
