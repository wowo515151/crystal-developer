import { readFile, stat } from 'node:fs/promises';
import { compareNist3452Reference } from '../../../packages/chains/src/nist-srm3452-service.ts';
const source = new URL('../../../packages/thermoelectric/data/nist-srm3452-2021.json', import.meta.url);
const fail = code => { throw Object.assign(Error('NIST reference unavailable.'), { code }); };
export async function compareNativeNist3452(request, signal) {
  if (signal?.aborted) fail('CANCELLED');
  let bytes;
  try {
    const info = await stat(source);
    if (!info.isFile() || info.size !== 2377) fail('DATA_CORRUPT');
    bytes = await readFile(source, { signal });
  } catch (error) {
    if (signal?.aborted) fail('CANCELLED');
    if (error?.code === 'DATA_CORRUPT') throw error;
    fail('COVERAGE_UNAVAILABLE');
  }
  if (bytes.length !== 2377) fail('DATA_CORRUPT');
  return compareNist3452Reference(new TextDecoder('utf-8', { fatal: true }).decode(bytes), request, signal);
}
