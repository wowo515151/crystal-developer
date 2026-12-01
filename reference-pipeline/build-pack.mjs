import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from '../scripts/acquisition.mjs';
import { assertNoRootExtensions } from '../scripts/bootstrap-policy.mjs';
import { buildPropertyReference } from '../packages/data/src/property-reference.ts';
import { buildReferenceExtensionIndex } from '../packages/data/src/reference-extension.ts';
import { CatalogueRegistry, catalogueSnapshot } from '../packages/data/src/catalogue.ts';
import { canonicalPackJson, validatePackManifest } from '../packages/data/src/pack.ts';
import { RationalArithmetic } from '../packages/core/src/rational.ts';
import { FinancialArithmetic } from '../packages/economics/src/decimal.ts';
import { EconomicsEngine } from '../packages/economics/src/evaluate.ts';

const sha = value => createHash('sha256').update(value).digest('hex');
const copy = value => JSON.parse(JSON.stringify(value));
function safeRelative(value) {
  assert.equal(typeof value, 'string');
  assert.ok(!value.includes('\\') && !path.posix.isAbsolute(value));
  assert.ok(value.split('/').every(part => /^[A-Za-z0-9_.-]+$/.test(part) && part !== '.' && part !== '..'));
  return value;
}
function ordinary(file) {
  const stat = lstatSync(file);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size <= 16 * 1024 * 1024);
  return readFileSync(file);
}
export function publishedInventory() {
  const root = path.resolve('apps/web/public/data-packs'), files = [];
  assert.ok(lstatSync(root).isDirectory() && !lstatSync(root).isSymbolicLink());
  function visit(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      assert.ok(!entry.isSymbolicLink());
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(file);
      else {
        const relative = path.relative(root, file).replaceAll('\\', '/');
        safeRelative(relative); assert.ok(relative.endsWith('.json'));
        const bytes = ordinary(file); files.push({ path: relative, bytes: bytes.length, sha256: sha(bytes) });
        assert.ok(files.length <= 1024);
      }
    }
  }
  visit(root);
  assert.ok(files.reduce((sum, file) => sum + file.bytes, 0) <= 32 * 1024 * 1024);
  return files.sort((a, b) => a.path.localeCompare(b.path, 'en'));
}
function writeOnce(directory, relative, bytes) {
  const base = path.resolve(directory), file = path.resolve(base, safeRelative(relative));
  assert.ok(file.startsWith(base + path.sep)); mkdirSync(path.dirname(file), { recursive: true });
  if (existsSync(file)) assert.equal(sha(ordinary(file)), sha(bytes));
  else writeFileSync(file, bytes, { flag: 'wx' });
}

/** Approved hosted generation only; old publication files and both active pointers are read-only. */
export async function buildReferencePack({ validators, Fraction, Decimal, checkpoint = () => {} }) {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main'); assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  checkpoint('source-pins-and-original-inventory');
  const beforeFiles = publishedInventory();
  const privateIndex = ordinary('packages/data/published-packs.json'), publicIndex = ordinary('apps/web/public/data-packs/index.json');
  assert.equal(sha(privateIndex), sha(publicIndex));
  const previousIndex = JSON.parse(privateIndex), previous = previousIndex.packs.filter(pack => pack.content === 'real');
  assert.equal(previous.length, 1);
  const oldPointer = previous[0], oldDirectory = path.resolve('apps/web/public/data-packs', safeRelative(oldPointer.basePath.replace(/\/$/, '')));
  const oldManifestBytes = ordinary(path.join(oldDirectory, safeRelative(oldPointer.manifestPath)));
  assert.equal(sha(oldManifestBytes), oldPointer.manifestSHA256);
  const oldManifest = validatePackManifest(JSON.parse(oldManifestBytes));
  const adoptedBytes = ordinary('reference-pipeline/adopted-pins.json'), adopted = JSON.parse(adoptedBytes);
  for (const file of ['reference-pipeline/facts.json', 'reference-pipeline/sources.json']) assert.equal(sha(ordinary(file)), adopted.sourceHashes[file]);
  const contracts = { ...validators, elements: JSON.parse(ordinary('packages/contracts/schemas/v1/Element.schema.json')).enum };
  assert.ok(contracts.elements.every(element => validators.validateElement(element)));
  const createArithmetic = () => new RationalArithmetic(Fraction), createMoney = () => new FinancialArithmetic(Decimal);
  const createEconomics = () => new EconomicsEngine(Decimal, Fraction, contracts);
  const reference = buildPropertyReference(adopted, contracts, createArithmetic);
  assert.equal(oldManifest.content, 'real');
  assert.ok(!oldManifest.sources.some(source => source.id === reference.source.id));
  const hp = JSON.parse(ordinary('literature-pipeline/adopted-pin.json'));
  assert.ok(oldManifest.sources.some(source => source.id === hp.id && source.sha256 === hp.source.sha256));
  const index = await buildReferenceExtensionIndex(contracts, createArithmetic, async text => sha(text));
  const oldFiles = oldManifest.shards.map(shard => {
    const bytes = ordinary(path.join(oldDirectory, safeRelative(shard.path)));
    assert.equal(bytes.length, shard.bytes); assert.equal(sha(bytes), shard.sha256); assert.equal(JSON.parse(bytes).length, shard.records);
    return { shard, bytes };
  });
  checkpoint('append-three-source-records-and-one-index');
  const additions = Object.entries({ compositions: [reference.composition], phases: [reference.phase], properties: [reference.property], index: [index] }).map(([kind, rows]) => {
    const bytes = Buffer.from(canonicalPackJson(rows)), hash = sha(bytes);
    return { bytes, shard: {
      id: 'reference:extension:shard:' + kind, path: kind + '/reference_' + hash.slice(0, 16) + '.json', sha256: hash,
      bytes: bytes.length, compressedBytes: null, records: rows.length, kind, elements: ['Al', 'O'],
      propertyIds: kind === 'properties' ? ['melting_temperature'] : [],
      sourceIds: kind === 'index' ? [reference.source.id, hp.id] : [reference.source.id],
    } };
  });
  const algorithmFiles = ['packages/data/src/property-reference.ts', 'packages/data/src/planning-reference-audit.ts', 'packages/data/src/reference-extension.ts'];
  const version = 'v1-' + sha(canonicalPackJson({ priorManifestSHA256: oldPointer.manifestSHA256, adoptedPinsSHA256: sha(adoptedBytes),
    factsSHA256: adopted.sourceHashes['reference-pipeline/facts.json'], assumptionsFileSHA256: sha(ordinary('reference-pipeline/planning-assumptions.json')),
    algorithms: Object.fromEntries(algorithmFiles.map(file => [file, sha(ordinary(file))])), additions: additions.map(item => item.shard) }));
  const sourcePin = adopted.sources.find(source => source.id === reference.source.id); assert.ok(sourcePin);
  const manifest = validatePackManifest({ ...copy(oldManifest), version,
    label: 'Curated real records, historical NBS alumina and assumption-qualified HP reference audit',
    sources: [...oldManifest.sources, { id: reference.source.id, version: reference.source.snapshotVersion, sha256: reference.source.snapshotHash,
      url: reference.source.url, license: reference.source.license, licenseURL: sourcePin.rights.policyURL, attribution: sourcePin.rights.attribution }],
    chemicalSystems: [...new Set([...oldManifest.chemicalSystems, 'Al-O'])],
    coverage: [...oldManifest.coverage, 'One aggregate alpha-alumina historical IPTS-1948 melting reference; one explicit-assumption nominal HP1 audit.'],
    planningDomains: [...oldManifest.planningDomains, 'assumption-qualified-reference-audit-no-producer'],
    limitations: [...oldManifest.limitations, 'Historical raw source observations are describe JSON; frozen public v1 typed rows cannot represent IPTS-1948 units.',
      'Nominal audit assumptions are agent-selected illustrative values, not source facts, human-supplied quotations, accepted output or financial rankability.'],
    shards: [...oldManifest.shards, ...additions.map(item => item.shard)],
  });
  const manifestBytes = Buffer.from(canonicalPackJson(manifest)), basePath = 'packs/real_' + version + '/';
  const proposed = copy(previousIndex); proposed.sourceCommit = process.env.GITHUB_SHA;
  const at = proposed.packs.findIndex(pack => pack.content === 'real');
  proposed.packs[at] = { ...proposed.packs[at], version, basePath, manifestSHA256: sha(manifestBytes) };
  const indexBytes = Buffer.from(canonicalPackJson(proposed)), directory = 'reference-pack-proposal', dataFiles = [];
  assert.equal(existsSync(directory), false, 'Proposal output requires a fresh ordinary directory');
  const output = (relative, bytes) => {
    writeOnce(directory, relative, bytes); dataFiles.push({ path: relative, bytes: bytes.length, sha256: sha(bytes) });
  };
  checkpoint('immutable-proposal-only-write');
  for (const item of [...oldFiles, ...additions]) output(basePath + item.shard.path, item.bytes);
  output(basePath + 'manifest.json', manifestBytes); output('index.json', indexBytes); output('published-packs.json', indexBytes);
  assert.ok(dataFiles.reduce((sum, file) => sum + file.bytes, 0) <= 8 * 1024 * 1024);
  const origin = 'https://reference-extension.invalid', prefix = origin + '/crystal-developer/data-packs/' + basePath;
  const resources = new Map([[prefix + 'manifest.json', manifestBytes]]);
  for (const item of [...oldFiles, ...additions]) resources.set(prefix + item.shard.path, item.bytes);
  const services = {
    now: () => performance.now(), yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)), hashText: async text => sha(text),
    sha256: async bytes => sha(bytes), createArithmetic, createMoney, referenceAudit: { Decimal, createEconomics },
    fetch: async (url, maximum) => {
      const bytes = resources.get(url);
      if (!bytes) return { status: 404, url, bytes: new Uint8Array() };
      assert.ok(bytes.length <= maximum); return { status: 200, url, bytes };
    },
  };
  const pointer = { id: manifest.id, version, baseURL: prefix, manifestPath: 'manifest.json', manifestSHA256: sha(manifestBytes) };
  const registry = new CatalogueRegistry(origin, { 'jarvis-curated@1': pointer }, services, contracts);
  checkpoint('actual-complete-registry-rebuild');
  const catalogue = await registry.open('jarvis-curated@1'), snapshot = catalogueSnapshot(catalogue);
  assert.equal(snapshot.coverage.state, 'complete-needed-kinds');
  assert.equal(catalogue.describe().propertyReferences?.length, 1); assert.equal(catalogue.describe().planningReferenceAudits?.length, 1);
  assert.equal(catalogue.studies().length, 0); assert.equal(catalogue.referenceStudies().length, 2);
  checkpoint('all-old-files-and-pointers-preserved');
  assert.deepEqual(publishedInventory(), beforeFiles);
  assert.equal(sha(ordinary('packages/data/published-packs.json')), sha(privateIndex));
  assert.equal(sha(ordinary('apps/web/public/data-packs/index.json')), sha(publicIndex));
  return { reference, index, contracts, createArithmetic, createMoney, createEconomics, services, catalogue, snapshot, registry, pointer,
    manifest, oldManifest, oldPointer, resources, previousIndex, proposed, origin, basePath, beforeFiles, oldFiles, additions,
    dataFiles: dataFiles.sort((a, b) => a.path.localeCompare(b.path, 'en')),
    metadata: { priorManifestSHA256: oldPointer.manifestSHA256, manifestSHA256: pointer.manifestSHA256, version, basePath,
      adoptedPinsSHA256: sha(adoptedBytes), assumptionsFileSHA256: sha(ordinary('reference-pipeline/planning-assumptions.json')),
      assumptionsCanonicalSHA256: index.planningAudit.assumptionsCanonicalSHA256, preservedPublishedFiles: beforeFiles.length,
      preservedPriorShards: oldFiles.length, addedShards: additions.length, addedRecords: 4, records: snapshot.coverage.records,
      counts: Object.fromEntries(Object.entries(snapshot.tables).map(([kind, table]) => [kind, table.size])),
      activePointersUnchanged: true, executableRealStudies: 0, originalRawPDFIncluded: false } };
}
