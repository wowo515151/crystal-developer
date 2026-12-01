import * as validators from '../packages/contracts/generated/validators.mjs';
import * as dtoValidators from '../packages/contracts/generated/validators.mjs';
import type { JsonValue, MaterialRow, Provenance } from '../packages/contracts/generated/dtos.js';
import published from '../packages/data/published-packs.json';
import { CatalogueRegistry, catalogueSnapshot, type CatalogueAlias, type CatalogueServices, type CatalogueValidators } from '../packages/data/src/catalogue.ts';
import { searchMaterials } from '../packages/data/src/query.ts';
import { assessPropertyApplicability } from '../packages/core/src/properties.ts';
import { fetchPackResource, type PackCache, type PackPointer } from '../packages/data/src/pack.ts';
import { IndexedDBPackCache } from '../packages/data/src/cache.ts';
import { RationalArithmetic } from '../packages/core/src/rational.ts';
import { FinancialArithmetic } from '../packages/economics/src/decimal.ts';
import { EconomicsEngine } from '../packages/economics/src/evaluate.ts';
import Fraction from 'fraction.js';
import Decimal from 'decimal.js';
import elements from '../packages/contracts/schemas/v1/Element.schema.json';
import { IndexedDbArtifactBackend } from '../packages/artifacts/src/indexeddb.ts';
import { ArtifactStore } from '../packages/artifacts/src/store.ts';
import { artifactSource, artifactProvenance } from '../tests/artifacts/fixtures.ts';
import { DexieProjectBackend } from '../packages/projects/src/dexie.ts';
import { ProjectStore, type ProjectServices } from '../packages/projects/src/store.ts';
import { projectFixture } from '../tests/projects/cases.ts';

const ensure = (condition: unknown, message: string): void => { if (!condition) throw new Error(message); };
const hash = async (bytes: Uint8Array): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', bytes.slice().buffer);
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
};
const hashText = (value: string) => hash(new TextEncoder().encode(value));
const contracts: CatalogueValidators = { ...validators, elements: elements.enum as CatalogueValidators['elements'],
  validateProvenance: (value: unknown): value is Provenance => validators.validateProvenance(value) };
const pointers: Partial<Record<CatalogueAlias, PackPointer>> = {};
for (const pack of published.packs) {
  const alias: CatalogueAlias = pack.content === 'synthetic' ? 'tutorial-solid-state@1' : 'jarvis-curated@1';
  pointers[alias] = { baseURL: new URL('/crystal-developer/data-packs/' + pack.basePath, location.origin).href,
    manifestPath: pack.manifestPath, manifestSHA256: pack.manifestSHA256, id: pack.id, version: pack.version };
}
type FailureMode = 'none' | 'missing-properties' | 'corrupt-properties';
type RequestRecord = { url: string; status: number; bytes: number; hash: string };
const state = { requests: [] as RequestRecord[], phase: 'idle', closed: true };
function services(cache?: PackCache, failure: FailureMode | 'corrupt-literature-properties' = 'none'): CatalogueServices {
  return { cache, hashText, sha256: hash, now: () => performance.now(), yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)),
    createArithmetic: () => new RationalArithmetic(Fraction), createMoney: () => new FinancialArithmetic(Decimal),
    referenceAudit: { Decimal, createEconomics: () => new EconomicsEngine(Decimal, Fraction, contracts) },
    fetch: async (url, maxBytes, signal) => {
      const propertyPath = new URL(url).pathname, literatureProperty = /\/properties\/literature_/.test(propertyPath);
      const referenceProperty = /\/properties\/reference_/.test(propertyPath);
      const injectedProperty = /\/properties\//.test(propertyPath)
        && (failure === 'corrupt-literature-properties' ? literatureProperty : !literatureProperty && !referenceProperty);
      if (failure !== 'none' && injectedProperty) {
        if (failure === 'missing-properties') return { status: 404, url, bytes: new Uint8Array() };
        return { status: 200, url, bytes: new TextEncoder().encode('[{"id":"injected:corrupt"}]') };
      }
      const response = await fetchPackResource(url, maxBytes, signal);
      state.requests.push({ url, status: response.status, bytes: response.bytes.byteLength, hash: await hash(response.bytes) });
      return response;
    } };
}
const registry = (source: CatalogueServices, allow = location.protocol === 'http:') => new CatalogueRegistry(location.origin, pointers, source, contracts, { allowLoopbackTestOrigin: allow });

export function originPolicyProbe() {
  const source = services(), origin = location.origin;
  let defaultLoopbackDenied = false, remoteHTTPDenied = false, wrongLoopbackDenied = false;
  try { new CatalogueRegistry('http://localhost:4183', {}, source, contracts); } catch { defaultLoopbackDenied = true; }
  try { new CatalogueRegistry('http://example.invalid', {}, source, contracts, { allowLoopbackTestOrigin: true }); } catch { remoteHTTPDenied = true; }
  try { new CatalogueRegistry('http://127.0.0.2:4183', {}, source, contracts, { allowLoopbackTestOrigin: true }); } catch { wrongLoopbackDenied = true; }
  for (const loopback of ['http://localhost:4183', 'http://127.0.0.1:4183', 'http://[::1]:4183']) new CatalogueRegistry(loopback, {}, source, contracts, { allowLoopbackTestOrigin: true });
  ensure(defaultLoopbackDenied && remoteHTTPDenied && wrongLoopbackDenied, 'Native origin guard negatives failed');
  return { actualOrigin: origin, defaultLoopbackDenied, remoteHTTPDenied, wrongLoopbackDenied, explicitExactLoopbacksAccepted: true };
}

export async function loadAndQuery(mode: 'cold' | 'warm' | 'after-clear' | 'quota-injected' | FailureMode = 'cold') {
  state.phase = mode; state.requests = [];
  const cache = await IndexedDBPackCache.open(); state.closed = false;
  try {
    if (mode === 'cold' || mode === 'after-clear') await cache.clear();
    const failure: FailureMode = mode === 'missing-properties' || mode === 'corrupt-properties' ? mode : 'none';
    // Negative transport deliberately bypasses cache; positive cold/warm never intercepts browser requests.
    const cacheStats = { reads: 0, hits: 0, writes: 0, deniedWrites: 0 };
    const adapter: PackCache | undefined = failure !== 'none' ? undefined : mode === 'quota-injected'
      ? { get: async () => { cacheStats.reads++; return undefined; }, put: async () => { cacheStats.writes++; cacheStats.deniedWrites++; throw new Error('Injected quota denial'); }, remove: async () => {} }
      : { get: async key => { cacheStats.reads++; const value = await cache.get(key); if (value) cacheStats.hits++; return value; },
        put: async (key, bytes) => { cacheStats.writes++; return cache.put(key, bytes); }, remove: key => cache.remove(key) };
    const native = registry(services(adapter, failure));
    const synthetic = await native.open('tutorial-solid-state@1'), real = await native.open('jarvis-curated@1');
    const queryServices = { ...services(), validateProvenance: contracts.validateProvenance,
      validateMaterialRow: (value: unknown): value is MaterialRow => validators.validateMaterialRow(value) };
    const tutorial = await searchMaterials(synthetic, { properties: [{ id: 'zt', at: { temperatureK: 500 }, minimum: 0.5 }], evidencePolicy: 'tutorial-records', unknown: 'separate', limit: 100 }, queryServices);
    const realQuery = await searchMaterials(real, { subjectKinds: ['structure'], evidencePolicy: 'reviewed-source', unknown: 'separate', limit: 100 }, queryServices);
    const syntheticData = catalogueSnapshot(synthetic), realData = catalogueSnapshot(real);
    const result = { mode, actualOrigin: location.origin, registry: 'actual-CatalogueRegistry/PackLoader/generated/native-validators',
      publishedSourceCommit: published.sourceCommit, pointers, requests: [...state.requests],
      cache: { database: IndexedDBPackCache.databaseName, ...cacheStats, mode: failure !== 'none' ? 'bypassed-for-injected-transport' : mode === 'quota-injected' ? 'injected-denied-writes' : 'actual-indexeddb' },
      synthetic: { description: synthetic.describe(), structures: syntheticData.tables.structures.size, specimens: syntheticData.tables.specimens.size,
        studies: failure === 'none' ? synthetic.studies().map(study => ({ id: study.id, specimenId: study.specimenId, recipeId: study.recipeId, oracleFieldsAbsent: !('expected' in study) && !('observed' in study) })) : [],
        indexes: synthetic.indexes(), matches: tutorial.matches, unknown: tutorial.unknown, queryCoverage: tutorial.coverage },
      real: { description: real.describe(), structures: realData.tables.structures.size, recipes: real.sourceRecipes().map(record => ({ id: record.id, planning: record.review.planning, phaseMatch: record.review.phaseMatch })),
        matches: realQuery.matches, unknown: realQuery.unknown, queryCoverage: realQuery.coverage },
      injected: failure !== 'none' || mode === 'quota-injected', injection: failure !== 'none' ? failure : mode === 'quota-injected' ? 'cache-put-denial-only' : null,
      limitations: ['Quota/missing/corrupt checks are explicit injected failures; not real browser quota exhaustion or a publisher outage.', 'This page does not claim Worker CPU isolation or scientific quality.'] };
    if (failure === 'none') {
      ensure(result.synthetic.description.coverage.state === 'complete-needed-kinds' && result.real.description.coverage.state === 'complete-needed-kinds', 'Published pack native admission incomplete');
      ensure(result.synthetic.description.manifest.chemicalSystems.includes('Al-O') && result.synthetic.description.manifest.chemicalSystems.includes('H'), 'Corrected synthetic chemical-system metadata not present');
      ensure(result.real.structures === 28 && result.synthetic.specimens === 2 && result.synthetic.studies.length === 2, 'Published coverage differs from reviewed pack');
      ensure(result.synthetic.matches.length === 2 && result.synthetic.matches.every(row => row.subject.kind === 'specimen'), 'Actual 500K synthetic query failed');
      ensure(result.synthetic.unknown.every(row => row.subject.kind !== 'specimen'), 'Specimen data incorrectly transferred to phase/structure');
      ensure(result.real.matches.length === 0 && result.real.unknown.length === 28 && realQuery.coverage.query.stop === 'complete', 'Original unresolved structure evidence must remain unknown');
      ensure(result.real.recipes.length > 0 && result.real.recipes.every(record => record.planning === 'quarantined' && record.phaseMatch === 'unresolved'), 'Source recipes gained planning/phase authority');
      const phaseIds = ['hp1', 'hp2'].map(label => 'literature:ma14247674:phase:' + label + '-spinel');
      const specimenIds = ['hp1', 'hp2'].map(label => 'literature:ma14247674:specimen:' + label);
      const literaturePhases = await searchMaterials(real, { phaseIds, subjectKinds: ['phase'], evidencePolicy: 'reviewed-source', unknown: 'separate', limit: 10 }, queryServices);
      const literatureSpecimens = await searchMaterials(real, { phaseIds, subjectKinds: ['specimen'], evidencePolicy: 'reviewed-source', unknown: 'separate', limit: 10 }, queryServices);
      ensure(literaturePhases.matches.length === 2 && literaturePhases.unknown.length === 0
        && literaturePhases.matches.every(row => phaseIds.includes(row.id)), 'Source-owned literature phases not separately queried');
      ensure(literatureSpecimens.matches.length === 2 && literatureSpecimens.unknown.length === 0
        && literatureSpecimens.matches.every(row => specimenIds.includes(row.id)), 'Source-owned literature specimens not separately queried');
      ensure(real.referenceStudies().length === 2 && real.studies().length === 0, 'Literature references gained executable producer authority');
      ensure(result.real.description.propertyReferences?.length === 1 && result.real.description.planningReferenceAudits?.length === 1,
        'Complete adopted source reference summaries missing');
      ensure(realData.tables.properties.get('reference:nbs1967:melting:vacuum-tungsten')?.unit === 'degC_IPTS1948', 'Historical raw source record changed');
      const densityRecords = [...realData.tables.properties.values()].filter(record => record.propertyId === 'density');
      ensure(densityRecords.length === 2, 'Literature density records missing');
      for (const record of densityRecords) {
        const applicability = assessPropertyApplicability(record, { subject: record.subject, propertyId: 'density', unit: record.unit, conditions: record.conditions }, contracts);
        ensure(record.subject.kind === 'specimen' && specimenIds.includes(record.subject.id) && record.conditions.temperature === undefined && record.conditions.pressure === undefined
          && record.uncertainty.kind === 'unknown' && applicability.status === 'unknown', 'Density context was silently promoted');
      }
    } else {
      ensure(result.synthetic.description.coverage.state === 'partial' && result.real.description.coverage.state === 'partial', 'Missing/corrupt property shard must cause partial coverage');
      ensure(result.synthetic.matches.length === 0 && result.synthetic.unknown.length > 0, 'Missing/corrupt shard became empty-success or false matches');
      const expectedRetainedIds = [...['hp1', 'hp2'].map(label => 'literature:ma14247674:density:' + label), 'reference:nbs1967:melting:vacuum-tungsten'].sort();
      const retainedIds = [...realData.tables.properties.keys()].sort();
      ensure(syntheticData.tables.properties.size === 0 && retainedIds.length === 3 && retainedIds.every((id, index) => id === expectedRetainedIds[index]), 'Bad original property shard was not rolled back independently');
      ensure(realData.tables.properties.get('reference:nbs1967:melting:vacuum-tungsten')?.unit === 'degC_IPTS1948'
        && result.real.description.propertyReferences === undefined && result.real.description.planningReferenceAudits === undefined,
      'Partial original-shard failure lost raw historical data or issued qualified summaries');
      if (failure === 'corrupt-properties') {
        const literatureCorrupt = await registry(services(undefined, 'corrupt-literature-properties')).open('jarvis-curated@1');
        const retained = catalogueSnapshot(literatureCorrupt);
        ensure(retained.coverage.state === 'partial' && retained.tables.properties.size === 53
          && [...retained.tables.properties.keys()].every(id => !id.startsWith('literature:')), 'Bad literature property shard affected intact original observations');
        ensure(retained.tables.properties.get('reference:nbs1967:melting:vacuum-tungsten')?.unit === 'degC_IPTS1948'
          && literatureCorrupt.describe().propertyReferences === undefined && literatureCorrupt.describe().planningReferenceAudits === undefined,
        'Partial literature-shard failure lost raw historical data or issued qualified summaries');
      }
    }
    return result;
  } finally { cache.close(); state.closed = true; state.phase = 'idle'; }
}

const preservationSource = 'const preservedCatalogueStudy = true;\n';
const projectServices: ProjectServices = { contracts: dtoValidators, hash: hashText, timestamp: () => new Date().toISOString() };
export interface PreservationToken { artifactDatabase: string; projectDatabase: string; artifactId: string; artifactHash: string; sourceHash: string; projectExportHash: string }
export async function preparePreservation(): Promise<PreservationToken> {
  const database = 'catalogue-browser-artifact-proof-' + crypto.randomUUID();
  const source = { ...artifactSource, source: preservationSource, hash: await hashText(preservationSource) };
  const first = new IndexedDbArtifactBackend(database), store = new ArtifactStore({ projectId: 'catalogue-browser', backend: first, validators: dtoValidators, authorizeSelection: () => true });
  const run = store.openRun({ runId: 'catalogue:before-clear', source, provenance: artifactProvenance });
  const value: JsonValue = { decimal: '123.00000000000000000001', unknown: { status: 'unknown', reasons: ['Synthetic preservation sentinel'] } };
  const artifact = await run.outputJson({ name: 'Separate immutable user artifact sentinel', value }); await run.finish('cancelled'); await first.close();
  const projectDatabase = 'crystal-project-test-catalogue-' + crypto.randomUUID(), backend = new DexieProjectBackend(projectDatabase);
  try {
    const projects = new ProjectStore(backend, projectServices), document = await projectFixture(projectServices);
    document.packs = published.packs.map(pack => ({ id: pack.id, version: pack.version, manifestSHA256: pack.manifestSHA256 }));
    await projects.create('project:catalogue-preservation', 'Saved project survives catalogue cache clear', document);
    const portable = await projects.export('project:catalogue-preservation');
    return { artifactDatabase: database, projectDatabase, artifactId: artifact.id, artifactHash: artifact.hash, sourceHash: source.hash, projectExportHash: await hashText(portable) };
  } finally { await backend.close(); }
}
export async function clearCatalogueCache() { const cache = await IndexedDBPackCache.open(); await cache.clear(); cache.close(); return { catalogueDatabase: IndexedDBPackCache.databaseName, cleared: true }; }
export async function verifyPreservation(token: PreservationToken) {
  ensure(/^catalogue-browser-artifact-proof-[a-f0-9-]{36}$/.test(token.artifactDatabase) && /^crystal-project-test-catalogue-[a-f0-9-]{36}$/.test(token.projectDatabase), 'Only dedicated proof databases may be opened');
  const second = new IndexedDbArtifactBackend(token.artifactDatabase), projectBackend = new DexieProjectBackend(token.projectDatabase);
  try {
    const source = { ...artifactSource, source: preservationSource, hash: await hashText(preservationSource) };
    const reopened = new ArtifactStore({ projectId: 'catalogue-browser', backend: second, validators: dtoValidators, authorizeSelection: () => true });
    const selection = await reopened.select(token.artifactId), metadata = reopened.inspect(selection), next = reopened.openRun({ runId: 'catalogue:after-clear', source, provenance: artifactProvenance });
    const rebound = next.rebind(selection), page = next.page(rebound, { offset: 0, limit: 1 }); await next.finish('succeeded');
    const projects = new ProjectStore(projectBackend, projectServices), saved = await projects.open('project:catalogue-preservation'), portable = await projects.export('project:catalogue-preservation');
    const projectHash = await hashText(portable);
    ensure(metadata.summary.hash === token.artifactHash && metadata.source.hash === token.sourceHash && metadata.source.source === preservationSource, 'Cache clear altered separate user artifact/source');
    ensure(projectHash === token.projectExportHash, 'Cache clear altered actual saved project');
    return { catalogueDatabase: IndexedDBPackCache.databaseName, artifactDatabase: token.artifactDatabase, projectDatabase: token.projectDatabase,
      separateDatabases: token.artifactDatabase !== IndexedDBPackCache.databaseName && token.projectDatabase !== IndexedDBPackCache.databaseName,
      artifactId: token.artifactId, artifactHashPreserved: metadata.summary.hash === token.artifactHash, sourceHashPreserved: metadata.source.hash === token.sourceHash,
      sourcePreserved: metadata.source.source === preservationSource, partialStatusPreserved: metadata.summary.status === 'partial', page,
      projectExportHashPreserved: projectHash === token.projectExportHash, pinnedPackCount: saved.project.revisions.at(-1)?.document.packs.length,
      limitations: ['Actual ProjectStore/Dexie and ArtifactStore/IndexedDB close/reopen; no claim of user interface integration or real OS quota pressure.'] };
  } finally { await second.close(); await projectBackend.close(); }
}
export async function artifactPreservationProof() { const token = await preparePreservation(); await clearCatalogueCache(); return verifyPreservation(token); }
