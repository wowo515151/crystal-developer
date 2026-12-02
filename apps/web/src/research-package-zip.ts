import { canonical, parseJSON } from '../../../packages/imports/src/json.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { validateResearchPackageJSON, type ResearchPackage, type ResearchPackageHash } from '../../../packages/projects/src/research-package.ts';

const MAX_ZIP_BYTES = 4 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 4 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 257;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let value = n;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  crcTable[n] = value >>> 0;
}

type ZipFile = { path: string; bytes: Uint8Array };
type PayloadDescriptor = { entryId: string; path: string; bytes: number; sha256: string };
type ZipEnvelope = { schema: 1; format: 'crystal-research-package-zip'; version: 1; package: Omit<ResearchPackage, 'entries'> & { entries: Omit<ResearchPackage['entries'][number], 'data'>[] }; payloads: PayloadDescriptor[]; integrity: { sha256: string; bytes: number } };
export type DecodedResearchPackageZip = { text: string; manifest: ResearchPackage; archiveBytes: number; archiveSHA256: string };

function fail(code: 'VALIDATION_FAILED' | 'RESOURCE_LIMIT' | 'INTEGRITY_MISMATCH' | 'REFERENCE_UNRESOLVED'): never { throw Object.assign(new Error(code), { code }); }
function record(value: unknown): value is Record<string, unknown> { return Boolean(value && typeof value === 'object' && !Array.isArray(value)); }
function exact(value: unknown, keys: readonly string[]): asserts value is Record<string, unknown> {
  if (!record(value) || Object.keys(value).sort().join(',') !== [...keys].sort().join(',')) fail('VALIDATION_FAILED');
}
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function put16(view: DataView, offset: number, value: number): void { view.setUint16(offset, value, true); }
function put32(view: DataView, offset: number, value: number): void { view.setUint32(offset, value >>> 0, true); }
function join(parts: readonly Uint8Array[], limit = MAX_ZIP_BYTES): Uint8Array {
  let total = 0;
  for (const part of parts) { total += part.length; if (total > limit) fail('RESOURCE_LIMIT'); }
  const output = new Uint8Array(total); let offset = 0;
  for (const part of parts) { output.set(part, offset); offset += part.length; }
  return output;
}
function asciiPath(path: string): Uint8Array {
  if (!path || path.length > 240 || !/^[A-Za-z0-9._/-]+$/.test(path) || path.startsWith('/') || path.includes('\\')
    || path.split('/').some(part => !part || part === '.' || part === '..')) fail('VALIDATION_FAILED');
  return encoder.encode(path);
}
function localRecord(file: ZipFile): Uint8Array {
  const name = asciiPath(file.path), crc = crc32(file.bytes), header = new Uint8Array(30 + name.length), view = new DataView(header.buffer);
  put32(view, 0, 0x04034b50); put16(view, 4, 20); put16(view, 6, 0x0800); put16(view, 8, 0);
  put16(view, 10, 0); put16(view, 12, 0x0021); put32(view, 14, crc); put32(view, 18, file.bytes.length);
  put32(view, 22, file.bytes.length); put16(view, 26, name.length); put16(view, 28, 0); header.set(name, 30);
  return join([header, file.bytes]);
}
function centralRecord(file: ZipFile, offset: number): Uint8Array {
  const name = asciiPath(file.path), crc = crc32(file.bytes), header = new Uint8Array(46 + name.length), view = new DataView(header.buffer);
  put32(view, 0, 0x02014b50); put16(view, 4, 20); put16(view, 6, 20); put16(view, 8, 0x0800); put16(view, 10, 0);
  put16(view, 12, 0); put16(view, 14, 0x0021); put32(view, 16, crc); put32(view, 20, file.bytes.length);
  put32(view, 24, file.bytes.length); put16(view, 28, name.length); put16(view, 30, 0); put16(view, 32, 0);
  put16(view, 34, 0); put16(view, 36, 0); put32(view, 38, 0); put32(view, 42, offset); header.set(name, 46);
  return header;
}
function createZip(files: readonly ZipFile[]): Uint8Array {
  if (files.length < 1 || files.length > MAX_ZIP_ENTRIES) fail('RESOURCE_LIMIT');
  const names = new Set<string>();
  for (const file of files) { asciiPath(file.path); if (names.has(file.path)) fail('VALIDATION_FAILED'); names.add(file.path); }
  const locals: Uint8Array[] = [], centrals: Uint8Array[] = []; let offset = 0, expanded = 0;
  for (const file of files) {
    expanded += file.bytes.length; if (expanded > MAX_EXPANDED_BYTES) fail('RESOURCE_LIMIT');
    const local = localRecord(file); locals.push(local); centrals.push(centralRecord(file, offset)); offset += local.length;
  }
  const centralBytes = join(centrals, MAX_ZIP_BYTES), end = new Uint8Array(22), view = new DataView(end.buffer);
  put32(view, 0, 0x06054b50); put16(view, 4, 0); put16(view, 6, 0); put16(view, 8, files.length); put16(view, 10, files.length);
  put32(view, 12, centralBytes.length); put32(view, 16, offset); put16(view, 20, 0);
  return join([...locals, centralBytes, end]);
}
function readZip(bytes: Uint8Array): Map<string, Uint8Array> {
  if (bytes.length < 22 || bytes.length > MAX_ZIP_BYTES) fail('RESOURCE_LIMIT');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), end = bytes.length - 22;
  if (view.getUint32(end, true) !== 0x06054b50 || view.getUint16(end + 4, true) !== 0 || view.getUint16(end + 6, true) !== 0
    || view.getUint16(end + 20, true) !== 0) fail('VALIDATION_FAILED');
  const count = view.getUint16(end + 10, true), countOnDisk = view.getUint16(end + 8, true);
  const directoryBytes = view.getUint32(end + 12, true), directoryOffset = view.getUint32(end + 16, true);
  if (count < 1 || count > MAX_ZIP_ENTRIES || count !== countOnDisk || directoryOffset + directoryBytes !== end) fail('RESOURCE_LIMIT');
  const central = new Map<string, { crc: number; size: number; offset: number; name: Uint8Array }>();
  let position = directoryOffset, expanded = 0;
  for (let index = 0; index < count; index++) {
    if (position + 46 > end || view.getUint32(position, true) !== 0x02014b50) fail('VALIDATION_FAILED');
    const madeBy = view.getUint16(position + 4, true), needed = view.getUint16(position + 6, true);
    const flags = view.getUint16(position + 8, true), method = view.getUint16(position + 10, true);
    const crc = view.getUint32(position + 16, true), size = view.getUint32(position + 20, true), compressed = view.getUint32(position + 24, true);
    const nameLength = view.getUint16(position + 28, true), extraLength = view.getUint16(position + 30, true), commentLength = view.getUint16(position + 32, true);
    const startDisk = view.getUint16(position + 34, true), externalAttributes = view.getUint32(position + 38, true), localOffset = view.getUint32(position + 42, true);
    if (madeBy !== 20 || needed !== 20 || flags !== 0x0800 || method !== 0 || compressed !== size || extraLength !== 0 || commentLength !== 0 || startDisk !== 0
      || externalAttributes !== 0 || position + 46 + nameLength > end || size > MAX_EXPANDED_BYTES) fail('VALIDATION_FAILED');
    expanded += size; if (expanded > MAX_EXPANDED_BYTES) fail('RESOURCE_LIMIT');
    const nameBytes = bytes.slice(position + 46, position + 46 + nameLength), name = decoder.decode(nameBytes);
    asciiPath(name); if (central.has(name)) fail('VALIDATION_FAILED');
    central.set(name, { crc, size, offset: localOffset, name: nameBytes }); position += 46 + nameLength;
  }
  if (position !== end) fail('VALIDATION_FAILED');
  const byOffset = [...central.entries()].sort((a, b) => a[1].offset - b[1].offset), result = new Map<string, Uint8Array>();
  let expectedOffset = 0;
  for (const [name, item] of byOffset) {
    const offset = item.offset;
    if (offset !== expectedOffset || offset + 30 > directoryOffset || view.getUint32(offset, true) !== 0x04034b50) fail('VALIDATION_FAILED');
    const needed = view.getUint16(offset + 4, true), flags = view.getUint16(offset + 6, true), method = view.getUint16(offset + 8, true), crc = view.getUint32(offset + 14, true);
    const compressed = view.getUint32(offset + 18, true), size = view.getUint32(offset + 22, true);
    const nameLength = view.getUint16(offset + 26, true), extraLength = view.getUint16(offset + 28, true), dataStart = offset + 30 + nameLength;
    if (needed !== 20 || flags !== 0x0800 || method !== 0 || extraLength !== 0 || compressed !== item.size || size !== item.size || crc !== item.crc
      || nameLength !== item.name.length || dataStart + size > directoryOffset
      || !bytes.subarray(offset + 30, offset + 30 + nameLength).every((value, index) => value === item.name[index])) fail('VALIDATION_FAILED');
    const data = bytes.slice(dataStart, dataStart + size); if (crc32(data) !== crc) fail('INTEGRITY_MISMATCH');
    result.set(name, data); expectedOffset = dataStart + size;
  }
  if (expectedOffset !== directoryOffset) fail('VALIDATION_FAILED');
  return result;
}
function jsonBytes(value: unknown): Uint8Array { return encoder.encode(canonical(value)); }
function parseCanonical(bytes: Uint8Array): unknown {
  let text: string;
  try { text = decoder.decode(bytes); } catch { fail('VALIDATION_FAILED'); }
  let value: unknown;
  try { value = parseJSON(text); } catch { fail('VALIDATION_FAILED'); }
  inspectJson(value, { maxBytes: MAX_EXPANDED_BYTES, maxDepth: 40, maxNodes: 100_000, maxArrayLength: 10_000, maxProperties: 128 });
  if (canonical(value) !== text) fail('VALIDATION_FAILED');
  return value;
}

/** Create a deterministic uncompressed ZIP transport. Package entries remain the same inert JSON records. */
export async function encodeResearchPackageZip(manifest: ResearchPackage, hashText: ResearchPackageHash): Promise<Uint8Array> {
  const checked = await validateResearchPackageJSON(canonical(manifest), hashText);
  const packageMetadata = { ...checked.manifest, entries: checked.manifest.entries.map(({ data: _data, ...entry }) => entry) };
  const payloads: PayloadDescriptor[] = [], files: ZipFile[] = [];
  for (const entry of checked.manifest.entries) {
    if (entry.availability !== 'included') continue;
    const text = canonical(entry.data), data = encoder.encode(text), digest = await hashText(text);
    if (data.length !== entry.bytes || digest !== entry.sha256) fail('INTEGRITY_MISMATCH');
    const path = `payloads/entry-${String(payloads.length).padStart(4, '0')}.json`;
    payloads.push({ entryId: entry.id, path, bytes: data.length, sha256: digest }); files.push({ path, bytes: data });
  }
  const body = { schema: 1 as const, format: 'crystal-research-package-zip' as const, version: 1 as const,
    package: packageMetadata, payloads };
  const bodyText = canonical(body), bodyBytes = encoder.encode(bodyText);
  const envelope: ZipEnvelope = { ...body, integrity: { sha256: await hashText(bodyText), bytes: bodyBytes.length } };
  if (bodyBytes.length > MAX_EXPANDED_BYTES) fail('RESOURCE_LIMIT');
  const manifestBytes = jsonBytes(envelope);
  return createZip([{ path: 'manifest.json', bytes: manifestBytes }, ...files]);
}

/** Validate ZIP structure, transport manifest, payloads and the unchanged JSON package before returning inert JSON text. */
export async function decodeResearchPackageZip(bytes: Uint8Array, hashText: ResearchPackageHash): Promise<DecodedResearchPackageZip> {
  if (!(bytes instanceof Uint8Array) || bytes.length < 1 || bytes.length > MAX_ZIP_BYTES) fail('RESOURCE_LIMIT');
  const files = readZip(bytes), manifestBytes = files.get('manifest.json');
  if (!manifestBytes) fail('VALIDATION_FAILED');
  const envelope = parseCanonical(manifestBytes);
  exact(envelope, ['schema', 'format', 'version', 'package', 'payloads', 'integrity']);
  if (envelope.schema !== 1 || envelope.format !== 'crystal-research-package-zip' || envelope.version !== 1
    || !record(envelope.integrity)) fail('VALIDATION_FAILED');
  exact(envelope.integrity, ['sha256', 'bytes']);
  const body = { schema: envelope.schema, format: envelope.format, version: envelope.version, package: envelope.package, payloads: envelope.payloads };
  const bodyText = canonical(body), bodyBytes = encoder.encode(bodyText);
  if (envelope.integrity.bytes !== bodyBytes.length || envelope.integrity.sha256 !== await hashText(bodyText)) fail('INTEGRITY_MISMATCH');
  if (!record(envelope.package) || !Array.isArray(envelope.package.entries) || !Array.isArray(envelope.payloads)) fail('VALIDATION_FAILED');
  const packageObject = envelope.package as unknown as ResearchPackage;
  const payloadByEntry = new Map<string, PayloadDescriptor>();
  let payloadIndex = 0;
  for (const raw of envelope.payloads) {
    exact(raw, ['entryId', 'path', 'bytes', 'sha256']);
    if (typeof raw.entryId !== 'string' || typeof raw.path !== 'string' || !Number.isSafeInteger(raw.bytes) || (raw.bytes as number) < 0
      || typeof raw.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(raw.sha256)) fail('VALIDATION_FAILED');
    const expectedPath = `payloads/entry-${String(payloadIndex++).padStart(4, '0')}.json`;
    if (raw.path !== expectedPath || payloadByEntry.has(raw.entryId)) fail('VALIDATION_FAILED');
    payloadByEntry.set(raw.entryId, raw as unknown as PayloadDescriptor);
  }
  const expectedPaths = new Set(['manifest.json']);
  const entries = packageObject.entries as unknown as Array<Record<string, unknown>>;
  for (const entry of entries) {
    if (!record(entry) || Object.hasOwn(entry, 'data')) fail('VALIDATION_FAILED');
    if (entry.availability === 'included') {
      const descriptor = payloadByEntry.get(String(entry.id));
      if (!descriptor || descriptor.bytes !== entry.bytes || descriptor.sha256 !== entry.sha256) fail('REFERENCE_UNRESOLVED');
      expectedPaths.add(descriptor.path);
      const payload = files.get(descriptor.path); if (!payload || payload.length !== descriptor.bytes) fail('VALIDATION_FAILED');
      const data = parseCanonical(payload), payloadText = decoder.decode(payload);
      if (await hashText(payloadText) !== descriptor.sha256 || canonical(data) !== payloadText) fail('INTEGRITY_MISMATCH');
      entry.data = data;
      payloadByEntry.delete(String(entry.id));
    } else if (payloadByEntry.has(String(entry.id))) fail('VALIDATION_FAILED');
  }
  if (payloadByEntry.size !== 0 || files.size !== expectedPaths.size || [...files.keys()].some(path => !expectedPaths.has(path))) fail('VALIDATION_FAILED');
  const packageText = canonical(packageObject);
  if (encoder.encode(packageText).length > MAX_EXPANDED_BYTES) fail('RESOURCE_LIMIT');
  const checked = await validateResearchPackageJSON(packageText, hashText);
  const archiveSHA256 = await crypto.subtle.digest('SHA-256', bytes.slice().buffer as ArrayBuffer).then(value =>
    [...new Uint8Array(value)].map(byte => byte.toString(16).padStart(2, '0')).join(''));
  return { text: packageText, manifest: checked.manifest, archiveBytes: bytes.length, archiveSHA256 };
}

const archiveDatabaseName = 'crystal-original-zip-archives-v1';
const archiveStoreName = 'packages';
const archiveId = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/;
const packageArchiveId = /^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,159}$/;
type OriginalZipRecord = { projectId: string; packageId: string; packageSHA256: string; format: 'crystal-research-package-zip'; bytes: number; sha256: string; data: ArrayBuffer };
function archiveFailure(code: string): Error { return Object.assign(new Error(code), { code }); }
async function openOriginalZipArchive(): Promise<IDBDatabase> {
  if (!globalThis.indexedDB) throw archiveFailure('DEPENDENCY_UNAVAILABLE');
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(archiveDatabaseName, 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(archiveStoreName)) request.result.createObjectStore(archiveStoreName, { keyPath: 'projectId' }); };
    request.onsuccess = () => { const db = request.result; db.onversionchange = () => db.close(); resolve(db); };
    request.onerror = request.onblocked = () => reject(archiveFailure('DEPENDENCY_UNAVAILABLE'));
  });
}
function hashBytes(bytes: Uint8Array): Promise<string> {
  return crypto.subtle.digest('SHA-256', bytes.slice().buffer as ArrayBuffer)
    .then(value => [...new Uint8Array(value)].map(byte => byte.toString(16).padStart(2, '0')).join(''));
}
const hashTextBytes: ResearchPackageHash = async text => hashBytes(encoder.encode(text));
/** Persist exact selected ZIP bytes under the separate imported project ID after native inert import succeeds. */
export async function saveOriginalResearchPackageZip(projectId: string, packageId: string, packageSHA256: string, bytes: Uint8Array): Promise<void> {
  if (!archiveId.test(projectId) || !packageArchiveId.test(packageId) || !/^[a-f0-9]{64}$/.test(packageSHA256)
    || bytes.length < 1 || bytes.length > MAX_ZIP_BYTES) throw archiveFailure('RESOURCE_LIMIT');
  const digest = await hashBytes(bytes), db = await openOriginalZipArchive(), archive: OriginalZipRecord = {
    projectId, packageId, packageSHA256, format: 'crystal-research-package-zip', bytes: bytes.length, sha256: digest,
    data: bytes.slice().buffer as ArrayBuffer
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(archiveStoreName, 'readwrite'), store = tx.objectStore(archiveStoreName), request = store.getAll();
    let failure: Error | undefined;
    request.onsuccess = () => {
      const records = request.result;
      if (records.some(row => row?.projectId === projectId)) { failure = archiveFailure('REVISION_CONFLICT'); tx.abort(); return; }
      if (records.length >= 16 || records.some(row => !Number.isSafeInteger(row?.bytes) || row.bytes < 1 || row.bytes > MAX_ZIP_BYTES)
        || records.reduce((sum, row) => sum + row.bytes, bytes.length) > 32 * 1024 * 1024) {
        failure = archiveFailure('RESOURCE_LIMIT'); tx.abort(); return;
      }
      try { store.add(archive); } catch { failure = archiveFailure('DEPENDENCY_UNAVAILABLE'); tx.abort(); }
    };
    tx.oncomplete = () => resolve(); tx.onabort = tx.onerror = () => reject(failure ?? archiveFailure('DEPENDENCY_UNAVAILABLE'));
  }).finally(() => db.close());
}
/** Retrieve and verify the exact original ZIP file; imported bytes remain inert data. */
export async function readOriginalResearchPackageZip(projectId: string, packageId: string, packageSHA256: string): Promise<Uint8Array | undefined> {
  if (!archiveId.test(projectId) || !packageArchiveId.test(packageId) || !/^[a-f0-9]{64}$/.test(packageSHA256)) throw archiveFailure('VALIDATION_FAILED');
  const db = await openOriginalZipArchive();
  try {
    const item = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(archiveStoreName, 'readonly'), request = tx.objectStore(archiveStoreName).get(projectId);
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(archiveFailure('DEPENDENCY_UNAVAILABLE'));
    });
    if (item === undefined) return undefined;
    if (!record(item) || Object.keys(item).sort().join(',') !== 'bytes,data,format,packageId,packageSHA256,projectId,sha256' || item.projectId !== projectId
      || item.packageId !== packageId || item.packageSHA256 !== packageSHA256
      || item.format !== 'crystal-research-package-zip' || !Number.isSafeInteger(item.bytes) || (item.bytes as number) < 1
      || (item.bytes as number) > MAX_ZIP_BYTES || typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256)
      || !(item.data instanceof ArrayBuffer) || item.data.byteLength !== item.bytes) throw archiveFailure('INTEGRITY_MISMATCH');
    const bytes = new Uint8Array(item.data);
    if (await hashBytes(bytes) !== item.sha256) throw archiveFailure('INTEGRITY_MISMATCH');
    const checked = await decodeResearchPackageZip(bytes, hashTextBytes);
    if (checked.manifest.packageId !== packageId || await hashTextBytes(checked.text) !== packageSHA256) throw archiveFailure('INTEGRITY_MISMATCH');
    return bytes;
  } finally { db.close(); }
}

export const researchPackageZipLimits = Object.freeze({ archiveBytes: MAX_ZIP_BYTES, expandedBytes: MAX_EXPANDED_BYTES, entries: MAX_ZIP_ENTRIES });
