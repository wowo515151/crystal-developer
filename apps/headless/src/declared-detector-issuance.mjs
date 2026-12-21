import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { freeze } from '../../../packages/imports/src/json.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { evaluateDeclaredDetectorStudy } from '../../../packages/detectors/src/declared-study.ts';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const issued = new WeakMap();
const pin = 'cc6910579f857f80f66fa3f3bde65a730cfaba005d20d0ceb1232beb3a87518c';
const fail = code => { throw Object.assign(Error('Detector evidence unavailable.'), { code }); };
async function closure(signal) {
  try {
    const bytes = await readFile(new URL('./declared-detector-closure.json', import.meta.url), { signal });
    if (sha(bytes) !== pin) fail('DATA_CORRUPT');
    const manifest = JSON.parse(bytes.toString('utf8'));
    if (manifest.format !== 'declared-detector-source-closure@1' || !manifest.files ||
      !Object.keys(manifest.files).length || Object.keys(manifest.files).length > 32) fail('DATA_CORRUPT');
    for (const [path, digest] of Object.entries(manifest.files)) {
      if (!/^packages\/(detectors|spectra|contracts|imports|chains)\/src\/[A-Za-z0-9_-]+\.ts$/.test(path)
        || !/^[a-f0-9]{64}$/.test(digest)) fail('DATA_CORRUPT');
      if (sha(await readFile(new URL('../../../' + path, import.meta.url), { signal })) !== digest) fail('DATA_CORRUPT');
    }
    return freeze({ format: manifest.format, sha256: pin, manifest,
      issuanceSHA256: sha(await readFile(new URL(import.meta.url), { signal })),
      runtime: { id: 'node', version: process.version, engineVersion: process.versions.v8, binaryIdentity: 'unavailable' } });
  } catch (error) {
    if (signal?.aborted) fail('CANCELLED');
    if (error?.code === 'DATA_CORRUPT') throw error;
    fail('DEPENDENCY_UNAVAILABLE');
  }
}
export async function evaluateNativeDeclaredDetectorStudy(request, signal) {
  inspectJson(request, { maxBytes: 32768, maxDepth: 12, maxNodes: 2048, maxArrayLength: 32, maxProperties: 32 });
  const snapshot = freeze(JSON.parse(JSON.stringify(request)));
  const dependencies = await closure(signal);
  const result = await evaluateDeclaredDetectorStudy(snapshot, signal);
  if (signal?.aborted) fail('CANCELLED');
  issued.set(result, dependencies);
  return result;
}
export function readIssuedDeclaredDetectorStudy(result) {
  const dependencies = result && typeof result === 'object' && issued.get(result);
  if (!dependencies) fail('VALIDATION_FAILED');
  return { study: result, dependencies };
}
