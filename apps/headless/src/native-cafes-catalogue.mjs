import { readFile, lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { createCafesCatalogueSelection } from '../../../packages/data/src/cafes-catalogue-selection.mjs';

const root = new URL('../../../electronic-pipeline/fixtures/cafes-qm9/catalogue/', import.meta.url);
const unzip = promisify(gunzip);
const fail = code => { throw Object.assign(new Error('CAFES catalogue selection unavailable.'), { code }); };
async function readData(relative, limit, signal) {
  if (signal?.aborted) fail('CANCELLED');
  try {
    const file = new URL(relative, root);
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink() || info.size > limit) fail('DATA_CORRUPT');
    const bytes = await readFile(file, { signal });
    if (bytes.length !== info.size) fail('DATA_CORRUPT');
    return bytes;
  } catch (error) {
    if (signal?.aborted) fail('CANCELLED');
    if (error?.code === 'DATA_CORRUPT') throw error;
    fail('COVERAGE_UNAVAILABLE');
  }
}
const capture = createCafesCatalogueSelection({
  hashBytes: async bytes => createHash('sha256').update(bytes).digest('hex'),
  readCatalogue: signal => readData('catalogue.json', 1_000_000, signal),
  readSample: async (row, signal, compressed) => {
    if (compressed) {
      try {
        const decoded = await unzip(compressed, { maxOutputLength: 6 * 1024 * 1024 });
        if (signal?.aborted) fail('CANCELLED');
        return decoded;
      } catch (error) { if (signal?.aborted) fail('CANCELLED'); fail('DATA_CORRUPT'); }
    }
    if (!/^samples\/qm9_\d{6}__frame-\d{6}\.json\.gz$/.test(row.artifact)) fail('DATA_CORRUPT');
    return readData(row.artifact, 6 * 1024 * 1024, signal);
  }
});
export const listNativeCafesCatalogue = (query, signal) => capture.list(query, signal);
export const inspectNativeCafesCatalogue = (selection, signal) => capture.inspect(selection, signal);
