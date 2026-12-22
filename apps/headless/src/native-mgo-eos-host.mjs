import { readFile, stat } from 'node:fs/promises';
import { estimateMgoEos } from '../../../packages/chains/src/mgo-eos-service.ts';

const source = new URL('../../../packages/ceramics/data/mgo-speziale-2001-eos.json', import.meta.url);
const reject = code => { throw Object.assign(Error('Periclase reference unavailable.'), { code }); };
export async function estimateNativeMgoEos(request, signal) {
  if (signal?.aborted) reject('CANCELLED');
  let bytes;
  try {
    const info = await stat(source);
    if (!info.isFile() || info.size !== 1477) reject('DATA_CORRUPT');
    bytes = await readFile(source, { signal });
  } catch (error) {
    if (signal?.aborted) reject('CANCELLED');
    if (error?.code === 'DATA_CORRUPT') throw error;
    reject('COVERAGE_UNAVAILABLE');
  }
  if (bytes.length !== 1477) reject('DATA_CORRUPT');
  return estimateMgoEos(new TextDecoder('utf-8', { fatal: true }).decode(bytes), request, signal);
}
