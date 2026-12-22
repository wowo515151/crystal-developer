import { readFile, stat } from 'node:fs/promises';
import { inspectSiliconCubicReference } from '../../../packages/chains/src/silicon-cubic-service.ts';

const source = new URL('../../../packages/ceramics/data/silicon-cubic-zhang-2014.json', import.meta.url);
const reject = code => { throw Object.assign(new Error('Silicon source unavailable.'), { code }); };

/** Opt-in fixed installed data only. There is no external URL or filesystem argument. */
export async function readNativeSiliconCubicSource(signal) {
  if (signal?.aborted) reject('CANCELLED');
  let bytes;
  try {
    const info = await stat(source);
    if (!info.isFile() || info.size !== 1348) reject('DATA_CORRUPT');
    bytes = await readFile(source, { signal });
  } catch (error) {
    if (signal?.aborted) reject('CANCELLED');
    if (error?.code === 'DATA_CORRUPT') throw error;
    reject('COVERAGE_UNAVAILABLE');
  }
  if (bytes.length !== 1348) reject('DATA_CORRUPT');
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
export async function inspectNativeSiliconCubicReference(request, signal) {
  return inspectSiliconCubicReference(await readNativeSiliconCubicSource(signal), request, signal);
}
