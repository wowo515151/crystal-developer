import { inspectJson } from '../../contracts/src/json.ts';

export class PackError extends Error {
  readonly code: 'COVERAGE_UNAVAILABLE' | 'DATA_CORRUPT' | 'RESOURCE_LIMIT' | 'CANCELLED';
  constructor(code: PackError['code'], message: string) { super(message); this.name = 'PackError'; this.code = code; }
}
/** A contradicted partition cannot safely scope other queries in this manifest. */
export class PackPartitionError extends PackError {
  constructor() { super('DATA_CORRUPT', 'Property record falls outside declared shard partition'); }
}
export interface PackSource {
  readonly id: string; readonly version: string; readonly sha256: string; readonly url: string;
  readonly license: string; readonly licenseURL: string; readonly attribution: string;
}
export interface PackShard {
  readonly id: string; readonly path: string; readonly sha256: string; readonly bytes: number;
  /** Observed encoded size, or explicitly unknown; fetch byte bounds apply to decoded bytes. */
  readonly compressedBytes: number | null; readonly records: number;
  readonly kind: 'compositions' | 'structures' | 'properties' | 'recipes' | 'phases' | 'specimens' | 'index';
  readonly elements: readonly string[]; readonly propertyIds: readonly string[]; readonly sourceIds: readonly string[];
}
export interface PackManifest {
  readonly schema: 1; readonly id: string; readonly version: string; readonly label: string;
  readonly content: 'real' | 'synthetic'; readonly recordSchema: string; readonly sources: readonly PackSource[];
  readonly chemicalSystems: readonly string[]; readonly coverage: readonly string[]; readonly limitations: readonly string[];
  readonly planningDomains: readonly string[]; readonly shards: readonly PackShard[];
}
export const packBounds = Object.freeze({ manifestBytes: 256 * 1024, shardBytes: 2 * 1024 * 1024,
  shards: 256, totalBytes: 64 * 1024 * 1024, recordsPerShard: 2000, sources: 64 });
function fail(message: string): never { throw new PackError('DATA_CORRUPT', message); }
function limited(message: string): never { throw new PackError('RESOURCE_LIMIT', message); }
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Pack data object required');
  const result = value as Record<string, unknown>;
  if (Object.keys(result).length !== keys.length || keys.some(key => !Object.hasOwn(result, key))) fail('Unknown or missing pack field');
  return result;
}
function text(value: unknown, max = 2048): asserts value is string { if (typeof value !== 'string' || !value.length || value.length > max) fail('Bounded pack text required'); }
function id(value: unknown): asserts value is string { text(value, 160); if (!/^[A-Za-z0-9][A-Za-z0-9_.:@-]*$/.test(value)) fail('Invalid pack identifier'); }
function digest(value: unknown): asserts value is string { if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) fail('Lowercase SHA256 required'); }
function count(value: unknown, max: number, min = 0): asserts value is number { if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max) limited('Pack count or byte bound'); }
function strings(value: unknown, max: number): asserts value is string[] { if (!Array.isArray(value) || value.length > max) limited('Pack list bound'); for (const entry of value) text(entry); if (new Set(value).size !== value.length) fail('Duplicate pack list value'); }
function url(value: unknown): void { text(value); let parsed: URL; try { parsed = new URL(value); } catch { fail('Invalid pack source URL'); } if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash) fail('Public HTTPS source URL required'); }
function freeze<T>(value: T): T { if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); } return value; }
export function canonicalPackJson(value: unknown): string {
  inspectJson(value, { maxBytes: packBounds.shardBytes, maxNodes: 200000, maxArrayLength: 20000, maxProperties: 1024 });
  const encode = (item: unknown): string => Array.isArray(item) ? '[' + item.map(encode).join(',') + ']'
    : item && typeof item === 'object' ? '{' + Object.keys(item).sort().map(key => JSON.stringify(key) + ':' + encode((item as Record<string, unknown>)[key])).join(',') + '}' : JSON.stringify(item) as string;
  return encode(value);
}
export function validatePackManifest(input: unknown): PackManifest {
  inspectJson(input, { maxBytes: packBounds.manifestBytes, maxNodes: 20000, maxArrayLength: 2048, maxProperties: 32 });
  const data = object(input, ['schema', 'id', 'version', 'label', 'content', 'recordSchema', 'sources', 'chemicalSystems', 'coverage', 'limitations', 'planningDomains', 'shards']);
  if (data.schema !== 1 || !['real', 'synthetic'].includes(data.content as string)) fail('Unsupported pack schema/content');
  id(data.id); text(data.version, 128); text(data.label, 256); text(data.recordSchema, 128);
  for (const key of ['chemicalSystems', 'coverage', 'limitations', 'planningDomains']) strings(data[key], 256);
  if (!Array.isArray(data.sources) || data.sources.length > packBounds.sources || !data.sources.length) fail('Pack source identities required');
  const sourceIds = new Set<string>();
  for (const raw of data.sources) { const source = object(raw, ['id', 'version', 'sha256', 'url', 'license', 'licenseURL', 'attribution']); id(source.id); text(source.version, 128); digest(source.sha256); url(source.url); text(source.license, 256); url(source.licenseURL); text(source.attribution); if (sourceIds.has(source.id)) fail('Duplicate source identity'); sourceIds.add(source.id); }
  if (!Array.isArray(data.shards) || !data.shards.length || data.shards.length > packBounds.shards) limited('Pack shard bound');
  let total = 0; const ids = new Set<string>(), paths = new Set<string>();
  for (const raw of data.shards) {
    const shard = object(raw, ['id', 'path', 'sha256', 'bytes', 'compressedBytes', 'records', 'kind', 'elements', 'propertyIds', 'sourceIds']); id(shard.id); digest(shard.sha256); text(shard.path, 256);
    if (!/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.json$/.test(shard.path) || shard.path.includes('..')) fail('Pack path must be a fixed relative JSON resource');
    if (ids.has(shard.id) || paths.has(shard.path)) fail('Duplicate shard identity/path'); ids.add(shard.id); paths.add(shard.path);
    count(shard.bytes, packBounds.shardBytes, 1); count(shard.records, packBounds.recordsPerShard);
    if (shard.compressedBytes !== null) count(shard.compressedBytes, packBounds.shardBytes, 1);
    if (!['compositions', 'structures', 'properties', 'recipes', 'phases', 'specimens', 'index'].includes(shard.kind as string)) fail('Unknown shard kind');
    strings(shard.elements, 118); strings(shard.propertyIds, 128); strings(shard.sourceIds, packBounds.sources);
    if (!shard.sourceIds.length || shard.sourceIds.some(source => !sourceIds.has(source))) fail('Unresolved shard source rights/snapshot');
    total += shard.bytes; if (total > packBounds.totalBytes) limited('Pack total byte bound');
  }
  return freeze(JSON.parse(JSON.stringify(data)) as PackManifest);
}

/** One immutable snapshot: manifest and every shard bind to caller-reviewed digests. */
export interface PackPointer { readonly baseURL: string; readonly manifestPath: string; readonly manifestSHA256: string; readonly id: string; readonly version: string }
export interface PackResponse { readonly status: number; readonly url: string; readonly bytes: Uint8Array }
export interface PackCache { get(key: string): Promise<Uint8Array | undefined>; put(key: string, bytes: Uint8Array): Promise<void>; remove(key: string): Promise<void> }
export interface PackServices {
  /** Native fixture transport only. Never read from manifest, source provenance or guest arguments. */
  readonly allowLoopbackTestOrigin?: boolean;
  /** Native fetch implementation enforces streaming decoded-byte bound and aborts early. */
  readonly fetch: (url: string, maxBytes: number, signal?: AbortSignal) => Promise<PackResponse>;
  readonly sha256: (bytes: Uint8Array) => Promise<string>;
  readonly cache?: PackCache;
  /** A concrete kind-specific schema/scientific validator, never a status field from the payload. */
  readonly validateRecord: (kind: PackShard['kind'], record: unknown, content: PackManifest['content'], sourceIds: readonly string[]) => void;
}
export interface PackLoad<T> { readonly value: T; readonly cache: 'hit' | 'stored' | 'unavailable' | 'disabled'; readonly warnings: readonly string[] }
const manifestBrands = new WeakMap<object, { pointer: PackPointer; hash: string }>();
function pointer(input: PackPointer, allowLoopbackTestOrigin = false): PackPointer {
  inspectJson(input); const value = object(input, ['baseURL', 'manifestPath', 'manifestSHA256', 'id', 'version']);
  digest(value.manifestSHA256); id(value.id); text(value.version, 128); text(value.baseURL); text(value.manifestPath, 256);
  let base: URL; try { base = new URL(value.baseURL); } catch { fail('Invalid pack pointer URL'); }
  const loopback = allowLoopbackTestOrigin && base.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) && base.href === value.baseURL;
  if ((base.protocol !== 'https:' && !loopback) || base.username || base.password || base.hash) fail('HTTPS pointer or explicitly approved native loopback fixture required');
  if (base.search || !base.pathname.endsWith('/') || !/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.json$/.test(value.manifestPath as string)) fail('Fixed pack directory and manifest path required');
  return freeze({ ...value } as unknown as PackPointer);
}
function cancelled(signal?: AbortSignal): void { if (signal?.aborted) throw new PackError('CANCELLED', 'Pack load cancelled'); }
function resource(base: string, path: string): string { const result = new URL(path, base); if (result.origin !== new URL(base).origin || !result.href.startsWith(base)) fail('Resource leaves approved pack directory'); return result.href; }
export class PackLoader {
  #services: PackServices;
  #allowLoopbackTestOrigin: boolean;
  constructor(services: PackServices) {
    if (services.allowLoopbackTestOrigin !== undefined && typeof services.allowLoopbackTestOrigin !== 'boolean') fail('Native fixture transport flag must be boolean');
    this.#services = services; this.#allowLoopbackTestOrigin = services.allowLoopbackTestOrigin === true;
  }
  async #read(url: string, hash: string, size: number | null, bound: number, key: string, signal?: AbortSignal): Promise<PackLoad<unknown>> {
    const warnings: string[] = []; let cache: PackLoad<unknown>['cache'] = this.#services.cache ? 'unavailable' : 'disabled';
    const verify = async (source: Uint8Array) => { cancelled(signal); const bytes = source.slice(); if (bytes.length > bound || size !== null && bytes.length !== size) fail('Pack resource byte count mismatch'); const actual = await this.#services.sha256(bytes); cancelled(signal); if (actual !== hash) fail('Pack resource SHA256 mismatch'); const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); let value: unknown; try { value = JSON.parse(text); } catch { fail('Pack resource is not JSON'); } if (canonicalPackJson(value) !== text) fail('Pack JSON must use the canonical unique-key encoding'); return { bytes, value }; };
    if (this.#services.cache) { let bytes: Uint8Array | undefined; try { bytes = await this.#services.cache.get(key); } catch { warnings.push('Cache read unavailable; fetching source'); }
      if (bytes) { try { const verified = await verify(bytes); return { value: verified.value, cache: 'hit', warnings }; } catch (error) { if (error instanceof PackError && error.code === 'CANCELLED') throw error; warnings.push('Corrupt cached shard discarded'); try { await this.#services.cache.remove(key); } catch { warnings.push('Corrupt cache entry could not be removed'); } } }
    }
    cancelled(signal); let response: PackResponse; try { response = await this.#services.fetch(url, bound, signal); } catch (error) { cancelled(signal); if (error instanceof PackError) throw error; throw new PackError('COVERAGE_UNAVAILABLE', 'Approved pack resource is unavailable'); }
    cancelled(signal); if (response.status !== 200 || response.url !== url) throw new PackError('COVERAGE_UNAVAILABLE', 'Pack response missing or redirected');
    const verified = await verify(response.bytes);
    if (this.#services.cache) try { await this.#services.cache.put(key, verified.bytes.slice()); cache = 'stored'; } catch { warnings.push('Cache quota or storage unavailable; verified source remains usable'); }
    cancelled(signal); return { value: verified.value, cache, warnings };
  }
  async manifest(input: PackPointer, signal?: AbortSignal): Promise<PackLoad<PackManifest>> {
    const reviewed = pointer(input, this.#allowLoopbackTestOrigin), loaded = await this.#read(resource(reviewed.baseURL, reviewed.manifestPath), reviewed.manifestSHA256, null, packBounds.manifestBytes, 'crystal-pack:v1:manifest:' + reviewed.manifestSHA256, signal);
    const manifest = validatePackManifest(loaded.value); if (manifest.id !== reviewed.id || manifest.version !== reviewed.version) fail('Pack pointer identity differs from manifest');
    manifestBrands.set(manifest, { pointer: reviewed, hash: reviewed.manifestSHA256 }); return { ...loaded, value: manifest };
  }
  async shard(manifest: PackManifest, shardId: string, signal?: AbortSignal): Promise<PackLoad<readonly unknown[]>> {
    const binding = manifestBrands.get(manifest); if (!binding) fail('Load and verify the manifest before requesting a shard');
    // A manifest branded by another loader cannot carry its fixture transport exception here.
    pointer(binding.pointer, this.#allowLoopbackTestOrigin);
    const shard = manifest.shards.find(item => item.id === shardId); if (!shard) throw new PackError('COVERAGE_UNAVAILABLE', 'Shard not present in this immutable snapshot');
    const loaded = await this.#read(resource(binding.pointer.baseURL, shard.path), shard.sha256, shard.bytes, packBounds.shardBytes,
      'crystal-pack:v1:shard:' + binding.hash + ':' + shard.sha256, signal);
    if (!Array.isArray(loaded.value) || loaded.value.length !== shard.records) fail('Shard record count mismatch');
    const ids = new Set<string>();
    for (const record of loaded.value) { if (!record || typeof record !== 'object' || Array.isArray(record)) fail('Shard record object required'); const recordId = (record as Record<string, unknown>).id; id(recordId); if (ids.has(recordId)) fail('Duplicate shard record identity'); ids.add(recordId);
      // A nonempty property partition declares the set of IDs it may contain.
      if (shard.kind === 'properties' && shard.propertyIds.length && !shard.propertyIds.includes((record as Record<string, unknown>).propertyId as string)) throw new PackPartitionError();
      this.#services.validateRecord(shard.kind, record, manifest.content, shard.sourceIds); }
    cancelled(signal); return { ...loaded, value: freeze(loaded.value) };
  }
}

/** Browser-native bounded fetch; caches and saved projects are separate stores. */
export async function fetchPackResource(url: string, maxBytes: number, signal?: AbortSignal): Promise<PackResponse> {
  count(maxBytes, packBounds.shardBytes, 1);
  const response = await fetch(url, { signal, redirect: 'error', credentials: 'omit', cache: 'no-cache', headers: { Accept: 'application/json' } });
  if (!response.ok || !response.body) throw new PackError('COVERAGE_UNAVAILABLE', 'Pack fetch unavailable');
  const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
  try { for (;;) { cancelled(signal); const next = await reader.read(); if (next.done) break; size += next.value.length; if (size > maxBytes) limited('Pack response streaming byte bound'); chunks.push(next.value); } }
  finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  const bytes = new Uint8Array(size); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return { status: response.status, url: response.url, bytes };
}
