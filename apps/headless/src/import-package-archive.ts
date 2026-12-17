import type { ResearchPackageHash } from '../../../packages/projects/src/research-package.ts';
import { validateResearchPackageJSON } from '../../../packages/projects/src/research-package.ts';

const MAX_PACKAGE_BYTES = 2 * 1024 * 1024;
const MAX_RECORDS = 32;
const MAX_TOTAL_BYTES = 16 * 1024 * 1024;
const MAX_CHUNK_UTF16 = 65_536;
const idPattern = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/;
const packageIdPattern = /^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,159}$/;
const hashPattern = /^[a-f0-9]{64}$/;
const encoder = new TextEncoder();

export type ResearchPackageArchiveErrorCode = 'VALIDATION_FAILED' | 'RESOURCE_LIMIT' | 'INTEGRITY_MISMATCH'
  | 'REVISION_CONFLICT' | 'DEPENDENCY_UNAVAILABLE' | 'UNAVAILABLE';

export class ResearchPackageArchiveError extends Error {
  readonly code: ResearchPackageArchiveErrorCode;
  constructor(code: ResearchPackageArchiveErrorCode) {
    super('Research package archive failed: ' + code);
    this.name = 'ResearchPackageArchiveError';
    this.code = code;
  }
}

export interface ArchivedResearchPackage {
  readonly projectId: string;
  readonly revisionHash: string;
  readonly packageId: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly text: string;
}

export interface ResearchPackageArchiveBackend {
  readonly durability: 'memory' | 'indexeddb';
  get(projectId: string): Promise<unknown>;
  /** Atomically adds only when absent; must not replace an existing project record. */
  putIfAbsent(record: ArchivedResearchPackage): Promise<boolean>;
  close(): Promise<void>;
}

export interface SaveImportedPackageRequest {
  readonly projectId: string;
  readonly revisionHash: string;
  readonly text: string;
}

export interface ReadImportedPackageChunkRequest {
  readonly activeProjectId: string;
  readonly revisionHashes: readonly string[];
  readonly offsetUTF16: number;
  readonly limitUTF16: number;
  readonly expectedSHA256?: string;
}

export interface ReadImportedPackageChunkResult {
  readonly projectId: string;
  readonly packageId: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly totalUTF16: number;
  readonly offsetUTF16: number;
  readonly nextOffsetUTF16: number;
  readonly text: string;
  readonly complete: boolean;
  readonly trust: 'inert-user-data';
}

function fail(code: ResearchPackageArchiveErrorCode): never { throw new ResearchPackageArchiveError(code); }

function exactSnapshot(input: unknown, keys: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('VALIDATION_FAILED');
  const prototype = Object.getPrototypeOf(input);
  if (prototype !== Object.prototype && prototype !== null) fail('VALIDATION_FAILED');
  const ownKeys = Reflect.ownKeys(input);
  if (ownKeys.some(key => typeof key !== 'string' || !keys.includes(key) && !optional.includes(key))) fail('VALIDATION_FAILED');
  const copy: Record<string, unknown> = Object.create(null);
  for (const key of ownKeys as string[]) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) fail('VALIDATION_FAILED');
    copy[key] = descriptor.value;
  }
  if (keys.some(key => !Object.hasOwn(copy, key))) fail('VALIDATION_FAILED');
  return copy;
}

function validUnicode(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      i++;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) return false;
  }
  return true;
}

function freezeRecord(record: ArchivedResearchPackage): ArchivedResearchPackage {
  return Object.freeze({ projectId: record.projectId, revisionHash: record.revisionHash, packageId: record.packageId,
    sha256: record.sha256, bytes: record.bytes, text: record.text });
}

function parseStored(value: unknown): ArchivedResearchPackage {
  let row: Record<string, unknown>;
  try { row = exactSnapshot(value, ['projectId', 'revisionHash', 'packageId', 'sha256', 'bytes', 'text']); }
  catch { fail('INTEGRITY_MISMATCH'); }
  if (typeof row.projectId !== 'string' || !idPattern.test(row.projectId) || typeof row.revisionHash !== 'string' || !hashPattern.test(row.revisionHash)
    || typeof row.packageId !== 'string' || !packageIdPattern.test(row.packageId) || typeof row.sha256 !== 'string' || !hashPattern.test(row.sha256)
    || !Number.isSafeInteger(row.bytes) || (row.bytes as number) < 1 || (row.bytes as number) > MAX_PACKAGE_BYTES
    || typeof row.text !== 'string' || row.text.length > MAX_PACKAGE_BYTES || !validUnicode(row.text) || encoder.encode(row.text).length !== row.bytes) fail('INTEGRITY_MISMATCH');
  return freezeRecord({ projectId: row.projectId, revisionHash: row.revisionHash, packageId: row.packageId,
    sha256: row.sha256, bytes: row.bytes as number, text: row.text });
}
function backendRecord(record: ArchivedResearchPackage): ArchivedResearchPackage { return parseStored(record); }

/** Testable memory store; operations are synchronous before their promises settle. */
export class MemoryResearchPackageArchiveBackend implements ResearchPackageArchiveBackend {
  readonly durability = 'memory' as const;
  #records = new Map<string, ArchivedResearchPackage>();
  #closed = false;
  async get(projectId: string): Promise<unknown> {
    if (this.#closed) fail('DEPENDENCY_UNAVAILABLE');
    return this.#records.get(projectId);
  }
  async putIfAbsent(record: ArchivedResearchPackage): Promise<boolean> {
    if (this.#closed) fail('DEPENDENCY_UNAVAILABLE');
    const safe = backendRecord(record);
    if (this.#records.has(safe.projectId)) return false;
    let totalBytes = 0;
    for (const current of this.#records.values()) totalBytes += current.bytes;
    if (this.#records.size >= MAX_RECORDS || totalBytes + safe.bytes > MAX_TOTAL_BYTES) fail('RESOURCE_LIMIT');
    this.#records.set(safe.projectId, safe);
    return true;
  }
  async close(): Promise<void> { this.#closed = true; }
}

/** Browser-only separate database. Quota checks and add are in one readwrite transaction. */
export class IndexedDbResearchPackageArchiveBackend implements ResearchPackageArchiveBackend {
  readonly durability = 'indexeddb' as const;
  #database: Promise<IDBDatabase>;
  constructor(name = 'crystal-inert-package-archive-v1', factory?: IDBFactory) {
    const indexedDBFactory = factory ?? globalThis.indexedDB;
    if (!indexedDBFactory) fail('DEPENDENCY_UNAVAILABLE');
    this.#database = new Promise((resolve, reject) => {
      let rejected = false;
      const request = indexedDBFactory.open(name, 1);
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains('packages')) request.result.createObjectStore('packages', { keyPath: 'projectId' }); };
      request.onsuccess = () => { const db = request.result; if (rejected) { db.close(); return; } db.onversionchange = () => db.close(); resolve(db); };
      request.onerror = () => { rejected = true; reject(new ResearchPackageArchiveError('DEPENDENCY_UNAVAILABLE')); };
      request.onblocked = () => { rejected = true; reject(new ResearchPackageArchiveError('DEPENDENCY_UNAVAILABLE')); };
    });
  }
  async get(projectId: string): Promise<unknown> {
    const db = await this.#database;
    return new Promise((resolve, reject) => {
      try {
        const tx = db.transaction('packages', 'readonly'), request = tx.objectStore('packages').get(projectId);
        let result: unknown;
        request.onsuccess = () => { result = request.result; };
        tx.oncomplete = () => resolve(result);
        tx.onabort = tx.onerror = () => reject(new ResearchPackageArchiveError('DEPENDENCY_UNAVAILABLE'));
      } catch { reject(new ResearchPackageArchiveError('DEPENDENCY_UNAVAILABLE')); }
    });
  }
  async putIfAbsent(record: ArchivedResearchPackage): Promise<boolean> {
    const safe = backendRecord(record);
    const db = await this.#database;
    return new Promise((resolve, reject) => {
      let inserted = false, failure: ResearchPackageArchiveErrorCode | undefined;
      try {
        const tx = db.transaction('packages', 'readwrite'), store = tx.objectStore('packages'), request = store.getAll();
        request.onsuccess = () => {
          try {
            const rows = request.result;
            if (rows.some(row => row?.projectId === safe.projectId)) return;
            if (rows.length >= MAX_RECORDS) { failure = 'RESOURCE_LIMIT'; tx.abort(); return; }
            let totalBytes = 0;
            for (const row of rows) {
              if (!Number.isSafeInteger(row?.bytes) || row.bytes < 1 || row.bytes > MAX_PACKAGE_BYTES) { failure = 'INTEGRITY_MISMATCH'; tx.abort(); return; }
              totalBytes += row.bytes;
            }
            if (totalBytes + safe.bytes > MAX_TOTAL_BYTES) { failure = 'RESOURCE_LIMIT'; tx.abort(); return; }
            store.add(safe); inserted = true;
          } catch { failure = 'DEPENDENCY_UNAVAILABLE'; try { tx.abort(); } catch { /* transaction already completed */ } }
        };
        tx.oncomplete = () => resolve(inserted);
        tx.onabort = tx.onerror = () => reject(new ResearchPackageArchiveError(failure ?? 'DEPENDENCY_UNAVAILABLE'));
      } catch { reject(new ResearchPackageArchiveError('DEPENDENCY_UNAVAILABLE')); }
    });
  }
  async close(): Promise<void> { (await this.#database).close(); }
}

/** Exact package text is kept separate from native project/artifact authority and is never executed. */
export class ResearchPackageArchive {
  readonly durability: ResearchPackageArchiveBackend['durability'];
  #backend: ResearchPackageArchiveBackend;
  #hashText: ResearchPackageHash;
  #closed = false;
  constructor(backend: ResearchPackageArchiveBackend, hashText: ResearchPackageHash) {
    this.#backend = backend; this.#hashText = hashText; this.durability = backend.durability;
  }
  async saveImported(input: SaveImportedPackageRequest): Promise<boolean> {
    if (this.#closed) fail('DEPENDENCY_UNAVAILABLE');
    const data = exactSnapshot(input, ['projectId', 'revisionHash', 'text']);
    const projectId = data.projectId, revisionHash = data.revisionHash, text = data.text;
    if (typeof projectId !== 'string' || !idPattern.test(projectId) || typeof revisionHash !== 'string' || !hashPattern.test(revisionHash)
      || typeof text !== 'string') fail('VALIDATION_FAILED');
    if (text.length > MAX_PACKAGE_BYTES) fail('RESOURCE_LIMIT');
    const bytes = encoder.encode(text).length;
    if (bytes < 1 || bytes > MAX_PACKAGE_BYTES) fail('RESOURCE_LIMIT');
    if (!validUnicode(text)) fail('VALIDATION_FAILED');
    const captured = { projectId, revisionHash, text, bytes };
    let digest: string;
    let checked;
    try {
      digest = await this.#hashText(captured.text);
      if (!hashPattern.test(digest) || encoder.encode(captured.text).length !== captured.bytes) fail('INTEGRITY_MISMATCH');
      checked = await validateResearchPackageJSON(captured.text, this.#hashText);
    } catch (error) {
      if (error instanceof ResearchPackageArchiveError) throw error;
      fail((error as { code?: unknown })?.code === 'RESOURCE_LIMIT' ? 'RESOURCE_LIMIT' : 'VALIDATION_FAILED');
    }
    const record = freezeRecord({ projectId: captured.projectId, revisionHash: captured.revisionHash,
      packageId: checked.manifest.packageId, sha256: digest, bytes: captured.bytes, text: captured.text });
    return this.#backend.putIfAbsent(record);
  }
  async #readVerifiedRecord(projectId: unknown, revisionHashes: unknown): Promise<ArchivedResearchPackage> {
    if (this.#closed) fail('DEPENDENCY_UNAVAILABLE');
    if (typeof projectId !== 'string' || !idPattern.test(projectId) || !Array.isArray(revisionHashes) || revisionHashes.length > 100) fail('VALIDATION_FAILED');
    if (Object.getPrototypeOf(revisionHashes) !== Array.prototype) fail('VALIDATION_FAILED');
    const ownKeys = Reflect.ownKeys(revisionHashes);
    if (ownKeys.length !== revisionHashes.length + 1 || ownKeys.some(key => key !== 'length' && (typeof key !== 'string' || !/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= revisionHashes.length))) fail('VALIDATION_FAILED');
    const hashes: string[] = [];
    for (let i = 0; i < revisionHashes.length; i++) {
      const descriptor = Object.getOwnPropertyDescriptor(revisionHashes, String(i));
      if (!descriptor || !Object.hasOwn(descriptor, 'value') || typeof descriptor.value !== 'string' || !hashPattern.test(descriptor.value)) fail('VALIDATION_FAILED');
      hashes.push(descriptor.value);
    }
    const value = await this.#backend.get(projectId);
    if (value === undefined) fail('UNAVAILABLE');
    const record = parseStored(value);
    if (record.projectId !== projectId || !hashes.includes(record.revisionHash)) fail('VALIDATION_FAILED');
    const byteLength = encoder.encode(record.text).length;
    if (!validUnicode(record.text) || byteLength !== record.bytes || byteLength > MAX_PACKAGE_BYTES) fail('INTEGRITY_MISMATCH');
    const digest = await this.#hashText(record.text);
    if (digest !== record.sha256) fail('INTEGRITY_MISMATCH');
    let checked;
    try { checked = await validateResearchPackageJSON(record.text, this.#hashText); }
    catch { fail('INTEGRITY_MISMATCH'); }
    if (checked.manifest.packageId !== record.packageId) fail('INTEGRITY_MISMATCH');
    return record;
  }
  /** Native export may reuse verified inert bytes only for the owning project history. */
  async readVerifiedText(request: Pick<ReadImportedPackageChunkRequest, 'activeProjectId' | 'revisionHashes'>): Promise<string> {
    const data = exactSnapshot(request, ['activeProjectId', 'revisionHashes']);
    return (await this.#readVerifiedRecord(data.activeProjectId, data.revisionHashes)).text;
  }
  async readChunk(request: ReadImportedPackageChunkRequest): Promise<ReadImportedPackageChunkResult> {
    if (this.#closed) fail('DEPENDENCY_UNAVAILABLE');
    const data = exactSnapshot(request, ['activeProjectId', 'revisionHashes', 'offsetUTF16', 'limitUTF16'], ['expectedSHA256']);
    const offset = data.offsetUTF16, limit = data.limitUTF16;
    if (!Number.isSafeInteger(offset) || (offset as number) < 0 || (offset as number) > MAX_PACKAGE_BYTES
      || !Number.isSafeInteger(limit) || (limit as number) < 1 || (limit as number) > MAX_CHUNK_UTF16
      || data.expectedSHA256 !== undefined && (typeof data.expectedSHA256 !== 'string' || !hashPattern.test(data.expectedSHA256))) fail('VALIDATION_FAILED');
    const record = await this.#readVerifiedRecord(data.activeProjectId, data.revisionHashes);
    const projectId = record.projectId;
    if (data.expectedSHA256 !== undefined && data.expectedSHA256 !== record.sha256) fail('REVISION_CONFLICT');
    if ((offset as number) > record.text.length) fail('VALIDATION_FAILED');
    const endCandidate = Math.min(record.text.length, (offset as number) + (limit as number));
    let end = endCandidate;
    if (end < record.text.length && end > (offset as number)) {
      const unit = record.text.charCodeAt(end - 1);
      if (unit >= 0xd800 && unit <= 0xdbff) end--;
    }
    if (end === (offset as number) && end < record.text.length) fail('VALIDATION_FAILED');
    if ((offset as number) > 0) {
      const unit = record.text.charCodeAt(offset as number);
      if (unit >= 0xdc00 && unit <= 0xdfff) fail('VALIDATION_FAILED');
    }
    const nextOffsetUTF16 = end;
    return Object.freeze({ projectId, packageId: record.packageId, sha256: record.sha256, bytes: record.bytes,
      totalUTF16: record.text.length, offsetUTF16: offset as number, nextOffsetUTF16,
      text: record.text.slice(offset as number, end), complete: nextOffsetUTF16 === record.text.length, trust: 'inert-user-data' as const });
  }
  async close(): Promise<void> { if (this.#closed) return; this.#closed = true; await this.#backend.close(); }
}
