import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from '../scripts/acquisition.mjs';
import { assertNoRootExtensions } from '../scripts/bootstrap-policy.mjs';
import { buildLiteratureDataset, readLiteratureReference } from '../packages/data/src/literature-reference.ts';
import { canonicalPackJson, validatePackManifest } from '../packages/data/src/pack.ts';
import { CatalogueRegistry, catalogueSnapshot } from '../packages/data/src/catalogue.ts';
import { RationalArithmetic } from '../packages/core/src/rational.ts';
import { FinancialArithmetic } from '../packages/economics/src/decimal.ts';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const copy = value => JSON.parse(JSON.stringify(value));
function safeRelative(value) {
  assert.equal(typeof value, 'string'); assert.ok(!value.includes('\\') && !path.posix.isAbsolute(value));
  assert.ok(value.split('/').every(part => /^[A-Za-z0-9_.-]+$/.test(part) && part !== '.' && part !== '..')); return value;
}
function ordinary(filename) { const stat = lstatSync(filename); assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1); return readFileSync(filename); }
function writeOnce(directory, relative, bytes) {
  const clean = safeRelative(relative), filename = path.resolve(directory, clean), base = path.resolve(directory);
  assert.ok(filename.startsWith(base + path.sep)); mkdirSync(path.dirname(filename), { recursive: true });
  if (existsSync(filename)) assert.equal(sha(ordinary(filename)), sha(bytes), 'Immutable proposal path already contains different data');
  else writeFileSync(filename, bytes, { flag: 'wx' });
}

/** Writes only a new hosted proposal tree. It never mutates a published file/index. */
export async function buildLiteraturePack({ validators, Fraction, Decimal, checkpoint = () => {} }) {
  checkpoint('hosted-guards');
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer'); assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch'); assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/);
  checkpoint('adopted-pin-and-facts');
  const pinBytes = ordinary('literature-pipeline/adopted-pin.json'), pin = JSON.parse(pinBytes), factBytes = ordinary('literature-pipeline/facts.json');
  assert.equal(pin.state, 'adopted'); assert.equal(sha(factBytes), pin.facts.sha256); assert.match(pin.source.sha256, /^[a-f0-9]{64}$/); assert.ok(Number.isFinite(Date.parse(pin.source.retrievedAt)));
  const contracts = { ...validators, elements: JSON.parse(ordinary('packages/contracts/schemas/v1/Element.schema.json')).enum };
  const createArithmetic = () => new RationalArithmetic(Fraction), createMoney = () => new FinancialArithmetic(Decimal);
  checkpoint('reviewed-dataset-normalization');
  const dataset = buildLiteratureDataset(pin, contracts, createArithmetic);
  for (const record of dataset.recipes) {
    checkpoint(record.sourceLabel === 'HP1' ? 'hp1-native-reference-preflight' : 'hp2-native-reference-preflight');
    readLiteratureReference(record, pin, contracts, createArithmetic, stage => checkpoint(record.sourceLabel.toLowerCase() + '-' + stage));
  }
  checkpoint('original-pointers-and-manifest');
  const beforeIndexBytes = ordinary('packages/data/published-packs.json'), publicIndexBytes = ordinary('apps/web/public/data-packs/index.json');
  assert.equal(sha(beforeIndexBytes), sha(publicIndexBytes)); const previousIndex = JSON.parse(beforeIndexBytes);
  const previous = previousIndex.packs.filter(item => item.content === 'real'); assert.equal(previous.length, 1); const oldPointer = previous[0];
  const oldDirectory = path.resolve('apps/web/public/data-packs', safeRelative(oldPointer.basePath.replace(/\/$/, '')));
  const oldManifestBytes = ordinary(path.join(oldDirectory, safeRelative(oldPointer.manifestPath))); assert.equal(sha(oldManifestBytes), oldPointer.manifestSHA256);
  const oldManifest = validatePackManifest(JSON.parse(oldManifestBytes)); assert.equal(oldManifest.content, 'real');
  if (oldManifest.sources.some(source => source.id === dataset.source.id))
    throw Object.assign(new Error(), { code: 'LITERATURE_SOURCE_ALREADY_ADOPTED' });
  const oldFiles = oldManifest.shards.map(shard => {
    checkpoint('original-' + shard.kind + '-shard');
    const bytes = ordinary(path.join(oldDirectory, safeRelative(shard.path))); assert.equal(bytes.length, shard.bytes); assert.equal(sha(bytes), shard.sha256);
    assert.equal(JSON.parse(bytes).length, shard.records); return { shard, bytes };
  });
  checkpoint('new-shards-and-manifest');
  const additions = Object.entries({ compositions: dataset.compositions, phases: dataset.phases, specimens: dataset.specimens, properties: dataset.properties, recipes: dataset.recipes }).map(([kind, rows]) => {
    const bytes = Buffer.from(canonicalPackJson(rows)), hash = sha(bytes); assert.ok(bytes.length <= 2097152);
    return { bytes, shard: { id: 'literature:ma14247674:shard:' + kind, path: kind + '/literature_' + hash.slice(0, 16) + '.json', sha256: hash, bytes: bytes.length,
      compressedBytes: null, records: rows.length, kind, elements: ['Al', 'Mg', 'O'], propertyIds: kind === 'properties' ? ['density'] : [], sourceIds: [dataset.source.id] } };
  });
  const version = 'v1-' + sha(canonicalPackJson({ priorManifestSHA256: oldPointer.manifestSHA256, adoptedPinSHA256: sha(pinBytes), factsSHA256: sha(factBytes),
    shards: [...oldFiles, ...additions].map(item => ({ kind: item.shard.kind, path: item.shard.path, sha256: item.shard.sha256, bytes: item.shard.bytes, records: item.shard.records })) }));
  const manifest = validatePackManifest({ ...copy(oldManifest), version, label: 'Curated real source records plus separately identified MgAl2O4 literature references',
    sources: [...oldManifest.sources, { id: dataset.source.id, version: dataset.source.snapshotVersion, sha256: dataset.source.snapshotHash, url: dataset.source.url,
      license: 'CC BY 4.0', licenseURL: 'https://creativecommons.org/licenses/by/4.0/',
      attribution: 'Obradovic et al., Materials 14 (2021), 7674, DOI 10.3390/ma14247674. Structured factual normalization and explicit unknown annotations added.' }],
    chemicalSystems: [...new Set([...oldManifest.chemicalSystems, 'Al-Mg-O'])],
    coverage: [...oldManifest.coverage, 'Two source-specific HP1/HP2 literature phase/specimen/history references and raw density observations.'],
    limitations: [...oldManifest.limitations, 'Literature references are not executable producers. Conditional quantities, purity, capacity and costs remain unknown.',
      'Density temperature/pressure/uncertainty and relative-density disagreement remain explicit. No JARVIS phase or structure is merged.'],
    planningDomains: [...oldManifest.planningDomains, 'literature-reference-inspection-no-executable-producers'], shards: [...oldManifest.shards, ...additions.map(item => item.shard)] });
  const manifestBytes = Buffer.from(canonicalPackJson(manifest)), basePath = 'packs/real_' + version + '/';
  const proposed = copy(previousIndex); proposed.sourceCommit = process.env.GITHUB_SHA;
  const at = proposed.packs.findIndex(item => item.content === 'real'); proposed.packs[at] = { ...proposed.packs[at], version, basePath, manifestSHA256: sha(manifestBytes) };
  const indexBytes = Buffer.from(canonicalPackJson(proposed)), directory = 'literature-pack-proposal';
  checkpoint('immutable-proposal-write');
  const inventory = [];
  const output = (relative, bytes) => { writeOnce(directory, relative, bytes); inventory.push({ path: relative, bytes: bytes.length, sha256: sha(bytes) }); };
  for (const item of [...oldFiles, ...additions]) output(basePath + item.shard.path, item.bytes);
  output(basePath + 'manifest.json', manifestBytes); output('index.json', indexBytes); output('published-packs.json', indexBytes);
  assert.ok(inventory.reduce((sum, item) => sum + item.bytes, 0) <= 8 * 1024 * 1024);
  const resources = new Map([['https://literature-reference.invalid/crystal-developer/data-packs/' + basePath + 'manifest.json', manifestBytes]]);
  for (const item of [...oldFiles, ...additions]) resources.set('https://literature-reference.invalid/crystal-developer/data-packs/' + basePath + item.shard.path, item.bytes);
  const services = { now: () => performance.now(), yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)), hashText: async text => sha(text), sha256: async bytes => sha(bytes), createArithmetic, createMoney,
    fetch: async (url, maximum) => { const bytes = resources.get(url); if (!bytes) return { status: 404, url, bytes: new Uint8Array() }; assert.ok(bytes.length <= maximum); return { status: 200, url, bytes }; } };
  const pointer = { id: manifest.id, version: manifest.version, baseURL: 'https://literature-reference.invalid/crystal-developer/data-packs/' + basePath, manifestPath: 'manifest.json', manifestSHA256: sha(manifestBytes) };
  checkpoint('actual-registry-reload');
  const registry = new CatalogueRegistry('https://literature-reference.invalid', { 'jarvis-curated@1': pointer }, services, contracts);
  const catalogue = await registry.open('jarvis-curated@1');
  const snapshot = catalogueSnapshot(catalogue);
  checkpoint('actual-registry-coverage', { state: snapshot.coverage.state, records: snapshot.coverage.records, visitedShards: snapshot.coverage.visitedShards.length,
    missingShards: snapshot.coverage.missingShards.map(item => ({ kind: manifest.shards.find(shard => shard.id === item.id)?.kind ?? 'unclassified', code: item.reason })) });
  assert.equal(snapshot.coverage.state, 'complete-needed-kinds');
  checkpoint('reference-pool-and-original-preservation');
  assert.equal(catalogue.referenceStudies().length, 2); assert.equal(catalogue.studies().length, 0); assert.equal(catalogue.sourceRecipes().length, oldManifest.shards.filter(shard => shard.kind === 'recipes').reduce((sum, shard) => sum + shard.records, 0));
  for (const item of oldFiles) assert.equal(sha(ordinary(path.join(oldDirectory, item.shard.path))), item.shard.sha256);
  assert.equal(sha(ordinary('packages/data/published-packs.json')), sha(beforeIndexBytes)); assert.equal(sha(ordinary('apps/web/public/data-packs/index.json')), sha(publicIndexBytes));
  return { pin, dataset, contracts, createArithmetic, createMoney, services, registry, catalogue, manifest, snapshot, pointer, previousIndex, proposed, basePath,
    dataFiles: inventory.sort((a, b) => a.path.localeCompare(b.path)),
    metadata: { priorManifestSHA256: oldPointer.manifestSHA256, manifestSHA256: sha(manifestBytes), sourcePinSHA256: sha(pinBytes), factsSHA256: sha(factBytes), sourcePDFSHA256: pin.source.sha256,
      version, basePath, records: snapshot.coverage.records, counts: Object.fromEntries(['compositions', 'phases', 'structures', 'specimens', 'properties', 'recipes', 'index'].map(kind => [kind, snapshot.tables[kind].size])),
      preservedOldShards: oldFiles.length, addedRecords: Object.values(dataset).filter(Array.isArray).reduce((sum, rows) => sum + rows.length, 0), references: catalogue.referenceStudies().length, executableRealStudies: catalogue.studies().length,
      quarantinedSourceRecipes: catalogue.sourceRecipes().length, activePointersUnchanged: true, rawPDFIncluded: false } };
}
