import { readFile, lstat } from 'node:fs/promises';
import { createHash, webcrypto } from 'node:crypto';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { createCafesDerivedField, listCafesDerivedFields } from '../../../packages/data/src/cafes-derived-field.mjs';
const unzip = promisify(gunzip);
const root = new URL('../../../electronic-pipeline/fixtures/cafes-qm9/catalogue/payloads/', import.meta.url);
const fail = code => { throw Object.assign(new Error('CAFES derived field unavailable.'), { code }); };
// Web Crypto is required by the existing DataViewer integrity reader.
if (!globalThis.crypto) globalThis.crypto = webcrypto;
const inspect = createCafesDerivedField({
  hashBytes: async bytes => createHash('sha256').update(bytes).digest('hex'),
  readPinned: async (row, signal) => {
    if (signal?.aborted) fail('CANCELLED');
    if (!/^qm9_\d{6}__frame-\d{6}\.json\.gz$/.test(row.file)) fail('DATA_CORRUPT');
    try {
      const file = new URL(row.file, root), info = await lstat(file);
      if (!info.isFile() || info.isSymbolicLink() || info.size !== row.bytes || info.size > 6 * 1024 * 1024) fail('DATA_CORRUPT');
      const compressed = await readFile(file, { signal });
      const raw = await unzip(compressed, { maxOutputLength: 6 * 1024 * 1024 });
      if (signal?.aborted) fail('CANCELLED');
      return { compressed, raw };
    } catch (error) {
      if (signal?.aborted) fail('CANCELLED');
      if (error?.code === 'DATA_CORRUPT') throw error;
      fail(error?.code === 'ENOENT' ? 'COVERAGE_UNAVAILABLE' : 'DATA_CORRUPT');
    }
  }
});
export const listNativeCafesDerivedFields = listCafesDerivedFields;
export const inspectNativeCafesDerivedField = inspect;
