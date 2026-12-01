import type { Composition, Phase, Structure, Specimen } from '../../contracts/generated/dtos.js';
import { inspectJson } from '../../contracts/src/json.ts';
import { normalizeComposition, type CompositionContracts } from '../../core/src/composition.ts';
import type { RationalArithmetic } from '../../core/src/rational.ts';
import { validatePhase, validateStructure, validateSpecimen, validateIdentityRecords, type StructureContracts } from '../../core/src/structures.ts';
import { validatePropertyRecord, type PropertyRecord, type PropertyValidators } from '../../core/src/properties.ts';
import { canonicalPackJson, PackLoader, type PackManifest, type PackPointer, type PackServices, type PackShard } from './pack.ts';

export class CatalogueError extends Error {
  readonly code: 'VALIDATION_FAILED' | 'COVERAGE_UNAVAILABLE' | 'DATA_CORRUPT' | 'RESOURCE_LIMIT' | 'CANCELLED' | 'NOT_FOUND' | 'UNSUPPORTED_CAPABILITY';
  constructor(code: CatalogueError['code'], message: string) { super(message); this.name = 'CatalogueError'; this.code = code; }
}
export interface CatalogueValidators extends CompositionContracts, StructureContracts, PropertyValidators {}
export interface CatalogueBudget { readonly maxRecords: number; readonly maxShards: number; readonly maxBytes: number; readonly maxMilliseconds: number }
export const catalogueBudget: CatalogueBudget = Object.freeze({ maxRecords: 5000, maxShards: 64, maxBytes: 16 * 1024 * 1024, maxMilliseconds: 5000 });
export type CatalogueAlias = 'tutorial-solid-state@1' | 'jarvis-curated@1';
export type CatalogueKind = 'compositions' | 'phases' | 'structures' | 'specimens' | 'properties';
export interface CatalogueServices extends Omit<PackServices, 'validateRecord'> {
  readonly hashText: (source: string) => Promise<string>;
  readonly now: () => number;
  readonly yieldControl: () => Promise<void>;
  readonly createArithmetic: () => RationalArithmetic;
}
export interface CatalogueCoverage {
  readonly alias: CatalogueAlias; readonly packId: string; readonly version: string; readonly manifestSHA256: string;
  readonly content: 'real' | 'synthetic'; readonly state: 'complete-needed-kinds' | 'partial' | 'limited' | 'cancelled';
  readonly visitedShards: readonly string[]; readonly missingShards: readonly { readonly id: string; readonly reason: string }[];
  readonly unvisitedKinds: readonly string[]; readonly records: number; readonly bytes: number;
  readonly scope: 'named-finite-pack'; readonly limitations: readonly string[];
}
export interface CatalogueTables {
  readonly compositions: ReadonlyMap<string, Composition>; readonly phases: ReadonlyMap<string, Phase>;
  readonly structures: ReadonlyMap<string, Structure>; readonly specimens: ReadonlyMap<string, Specimen>;
  readonly properties: ReadonlyMap<string, PropertyRecord>;
}
export interface CatalogueSnapshot { readonly hash: string; readonly manifest: PackManifest; readonly coverage: CatalogueCoverage; readonly tables: CatalogueTables }
const states = new WeakMap<NativeCatalogue, CatalogueSnapshot>();
const registries = new WeakMap<CatalogueRegistry, { pointers: Map<CatalogueAlias, PackPointer>; services: CatalogueServices; validators: CatalogueValidators }>();
const aliases = { 'tutorial-solid-state@1': { id: 'crystal:synthetic:curated-v1', content: 'synthetic' }, 'jarvis-curated@1': { id: 'crystal:real:curated-v1', content: 'real' } } as const;
const neededKinds: CatalogueKind[] = ['compositions', 'phases', 'structures', 'specimens', 'properties'];
export function immutableData<T>(value: T): T { if (value && typeof value === 'object') { for (const child of Object.values(value)) immutableData(child); Object.freeze(value); } return value; }
const copied = <T>(value: T): T => immutableData(JSON.parse(JSON.stringify(value)) as T);
function fail(code: CatalogueError['code'], message: string): never { throw new CatalogueError(code, message); }
function readonlyTable<T>(table: Map<string, T>): ReadonlyMap<string, T> {
  const view: ReadonlyMap<string, T> = Object.freeze({ get size() { return table.size; }, get: (key: string) => table.get(key),
    has: (key: string) => table.has(key), keys: () => table.keys(), values: () => table.values(), entries: () => table.entries(),
    [Symbol.iterator]: () => table[Symbol.iterator](), forEach: (action: (value: T, key: string, map: ReadonlyMap<string, T>) => void, thisArg?: unknown) => table.forEach((value, key) => action.call(thisArg, value, key, view)) });
  return view;
}
export function checkedBudget(input: CatalogueBudget = catalogueBudget): CatalogueBudget {
  inspectJson(input); if (Object.keys(input).sort().join(',') !== 'maxBytes,maxMilliseconds,maxRecords,maxShards') fail('VALIDATION_FAILED', 'Exact catalogue budget fields required');
  for (const [key, ceiling] of [['maxRecords', 10000], ['maxShards', 128], ['maxBytes', 64 * 1024 * 1024], ['maxMilliseconds', 30000]] as const) if (!Number.isSafeInteger(input[key]) || input[key] < 1 || input[key] > ceiling) fail('RESOURCE_LIMIT', 'Catalogue budget outside profile');
  return copied(input);
}

/** Native configuration only. Queries receive an alias, never a URL, path or manifest hash. */
export class CatalogueRegistry {
  constructor(origin: string, approved: Partial<Record<CatalogueAlias, PackPointer>>, services: CatalogueServices, validators: CatalogueValidators) {
    inspectJson(approved, { maxBytes: 8192 });
    const site = new URL(origin); if (site.origin !== origin || site.protocol !== 'https:') fail('VALIDATION_FAILED', 'Native same-origin base required');
    const pointers = new Map<CatalogueAlias, PackPointer>();
    for (const [alias, value] of Object.entries(approved)) {
      if (!Object.hasOwn(aliases, alias)) fail('UNSUPPORTED_CAPABILITY', 'Unapproved catalogue alias');
      const known = alias as CatalogueAlias, pointer = copied(value!);
      const url = new URL(pointer.baseURL);
      if (url.origin !== origin || url.search || url.hash || url.username || url.password || !/^\/crystal-developer\/data-packs\/packs\/(?:real|synthetic)_v1-[a-f0-9]{64}\/$/.test(url.pathname)
          || pointer.id !== aliases[known].id || pointer.manifestPath !== 'manifest.json' || !/^[a-f0-9]{64}$/.test(pointer.manifestSHA256)) fail('VALIDATION_FAILED', 'Unapproved native catalogue pointer');
      pointers.set(known, pointer);
    }
    registries.set(this, { pointers, services: Object.freeze({ ...services }), validators: Object.freeze({ ...validators, elements: Object.freeze([...validators.elements]) }) }); Object.freeze(this);
  }
  open(alias: CatalogueAlias, options: { budget?: CatalogueBudget; signal?: AbortSignal } = {}): Promise<NativeCatalogue> { return NativeCatalogue.open(this, alias, options); }
}

export class NativeCatalogue {
  private constructor(snapshot: CatalogueSnapshot) { states.set(this, snapshot); Object.freeze(this); }
  static async open(registry: CatalogueRegistry, alias: CatalogueAlias, options: { budget?: CatalogueBudget; signal?: AbortSignal } = {}): Promise<NativeCatalogue> {
    const native = registries.get(registry); if (!native) fail('VALIDATION_FAILED', 'Native registry required');
    const pointer = native.pointers.get(alias); if (!pointer) fail('COVERAGE_UNAVAILABLE', 'Named catalogue is not installed in this release');
    const budget = checkedBudget(options.budget), start = native.services.now();
    const tables = { compositions: new Map<string, Composition>(), phases: new Map<string, Phase>(), structures: new Map<string, Structure>(), specimens: new Map<string, Specimen>(), properties: new Map<string, PropertyRecord>() };
    let recordCount = 0, bytes = 0, status: CatalogueCoverage['state'] = 'complete-needed-kinds';
    let approvedSources: PackManifest['sources'] = [];
    const visited: string[] = [], missing: { id: string; reason: string }[] = [];
    const stop = () => options.signal?.aborted ? 'cancelled' : native.services.now() - start > budget.maxMilliseconds ? 'limited' : null;
    const loader = new PackLoader({ ...native.services, validateRecord(kind, record, content, sourceIds) {
      if (content !== aliases[alias].content) fail('DATA_CORRUPT', 'Catalogue real/synthetic scope differs');
      if (!neededKinds.includes(kind as CatalogueKind)) fail('UNSUPPORTED_CAPABILITY', 'Kind not requested by material catalogue');
      if (recordCount >= budget.maxRecords) fail('RESOURCE_LIMIT', 'Catalogue record budget reached');
      let normalized: Composition | Phase | Structure | Specimen | PropertyRecord;
      if (kind === 'compositions') normalized = normalizeComposition(record, native.validators, native.services.createArithmetic());
      else if (kind === 'phases') normalized = copied(validatePhase(record, native.validators)) as Phase;
      else if (kind === 'structures') normalized = copied(validateStructure(record, native.validators).structure) as Structure;
      else if (kind === 'specimens') normalized = copied(validateSpecimen(record, native.validators)) as Specimen;
      else normalized = validatePropertyRecord(record, native.validators);
      if ((normalized.provenance.origin === 'synthetic_fixture') !== (content === 'synthetic')) fail('DATA_CORRUPT', 'Scientific and synthetic records cannot mix');
      for (const source of normalized.provenance.sources) {
        const approved = approvedSources.find(value => value.id === source.id);
        if (!sourceIds.includes(source.id) || !approved || source.snapshotHash !== approved.sha256 || source.snapshotVersion !== approved.version
            || source.license !== approved.license || source.url !== approved.url) fail('DATA_CORRUPT', 'Record source rights/version/hash differ from verified manifest');
      }
      if (content === 'real' && !normalized.provenance.sources.length) fail('DATA_CORRUPT', 'Real scientific record requires a manifest-bound source');
      const table = tables[kind as CatalogueKind] as Map<string, typeof normalized>;
      if (Object.values(tables).some(other => other.has(normalized.id))) fail('DATA_CORRUPT', 'Duplicate catalogue record identity');
      table.set(normalized.id, copied(normalized)); recordCount++;
    } });
    if (options.signal?.aborted) fail('CANCELLED', 'Catalogue opening cancelled');
    const loaded = await loader.manifest(pointer, options.signal), manifest = loaded.value;
    approvedSources = manifest.sources;
    if (manifest.content !== aliases[alias].content) fail('DATA_CORRUPT', 'Catalogue content scope differs');
    for (const shard of manifest.shards.filter(shard => neededKinds.includes(shard.kind as CatalogueKind))) {
      const stopped = stop(); if (stopped) { status = stopped; break; }
      if (visited.length >= budget.maxShards || bytes + shard.bytes > budget.maxBytes || recordCount + shard.records > budget.maxRecords) { status = 'limited'; break; }
      // Validate a shard transactionally: invalid later records must not leave a partial shard accepted.
      const before = Object.fromEntries(neededKinds.map(kind => [kind, new Set(tables[kind].keys())])) as Record<CatalogueKind, Set<string>>;
      const oldCount = recordCount;
      try { await loader.shard(manifest, shard.id, options.signal); visited.push(shard.id); bytes += shard.bytes; }
      catch (error) {
        for (const kind of neededKinds) for (const id of tables[kind].keys()) if (!before[kind].has(id)) tables[kind].delete(id);
        recordCount = oldCount; status = options.signal?.aborted ? 'cancelled' : 'partial';
        const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : 'DATA_CORRUPT';
        missing.push({ id: shard.id, reason: ['COVERAGE_UNAVAILABLE', 'DATA_CORRUPT', 'RESOURCE_LIMIT', 'CANCELLED'].includes(code) ? code : 'DATA_CORRUPT' });
        if (status === 'cancelled') break;
      }
      await native.services.yieldControl();
    }
    const finalStop = stop(); if (finalStop) status = finalStop;
    if (status === 'complete-needed-kinds') {
      try { validateIdentityRecords({ compositionIds: [...tables.compositions.keys()], phases: [...tables.phases.values()], structures: [...tables.structures.values()], specimens: [...tables.specimens.values()] }, native.validators); }
      catch (error) { if (error && typeof error === 'object' && 'code' in error && error.code === 'RESOURCE_LIMIT') fail('RESOURCE_LIMIT', 'Loaded graph exceeds native identity profile'); fail('DATA_CORRUPT', 'Complete catalogue identity graph failed native validation'); }
      for (const property of tables.properties.values()) {
        const subjects = property.subject.kind === 'phase' ? tables.phases : property.subject.kind === 'structure' ? tables.structures : tables.specimens;
        if (!subjects.has(property.subject.id)) fail('DATA_CORRUPT', 'Property subject missing from complete catalogue graph');
      }
    }
    const hash = await native.services.hashText(canonicalPackJson({ id: manifest.id, version: manifest.version, manifestSHA256: pointer.manifestSHA256 }));
    if (!/^[a-f0-9]{64}$/.test(hash)) fail('DATA_CORRUPT', 'Catalogue hash provider failed');
    const hashStop = stop(); if (hashStop) status = hashStop;
    const coverage: CatalogueCoverage = copied({ alias, packId: manifest.id, version: manifest.version, manifestSHA256: pointer.manifestSHA256,
      content: manifest.content, state: status, visitedShards: visited, missingShards: missing,
      unvisitedKinds: [...new Set(manifest.shards.filter(shard => !neededKinds.includes(shard.kind as CatalogueKind)).map(shard => shard.kind))],
      records: recordCount, bytes, scope: 'named-finite-pack', limitations: ['Only this named finite immutable snapshot; no universal material coverage.', 'Cooperative yielding is not Worker CPU isolation.'] });
    const readonlyTables: CatalogueTables = { compositions: readonlyTable(tables.compositions), phases: readonlyTable(tables.phases),
      structures: readonlyTable(tables.structures), specimens: readonlyTable(tables.specimens), properties: readonlyTable(tables.properties) };
    return new NativeCatalogue(Object.freeze({ hash, manifest, coverage, tables: Object.freeze(readonlyTables) }));
  }
  describe(): Readonly<{ hash: string; manifest: PackManifest; coverage: CatalogueCoverage }> { const data = catalogueSnapshot(this); return copied({ hash: data.hash, manifest: data.manifest, coverage: data.coverage }); }
  get(kind: CatalogueKind, id: string): Composition | Phase | Structure | Specimen | PropertyRecord {
    if (!neededKinds.includes(kind) || typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(id)) fail('VALIDATION_FAILED', 'Bounded record kind/identity required');
    const data = catalogueSnapshot(this), value = data.tables[kind].get(id);
    if (!value) fail(data.coverage.state === 'complete-needed-kinds' ? 'NOT_FOUND' : 'COVERAGE_UNAVAILABLE', 'Record unavailable in named snapshot');
    return value;
  }
}
/** Native internal view; broker code must retain the class behind a run-owned handle. */
export function catalogueSnapshot(value: NativeCatalogue): CatalogueSnapshot { const state = states.get(value); if (!state) fail('VALIDATION_FAILED', 'Verified native catalogue instance required'); return state; }
