import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { freeze } from '../../../packages/imports/src/json.ts';
import { inspectNativeOrbitalSource, orbitalInspectionDefinition } from './native-orbital-source-host.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const issued = new WeakMap();
const fail = code => { throw Object.assign(Error('Orbital evidence unavailable.'), { code }); };
const closureSHA256 = '89a76b4479ac4cf249382d45a4dfb790776cde357611ee730da5bae48fa3548f';
async function closure(signal) {
  try {
    const bytes = await readFile(new URL('./native-orbital-evidence-closure.json', import.meta.url), { signal });
    if (sha(bytes) !== closureSHA256) fail('DATA_CORRUPT');
    const manifest = JSON.parse(bytes.toString('utf8'));
    if (manifest.format !== 'native-orbital-source-closure@1' || !manifest.files
      || !Object.keys(manifest.files).length || Object.keys(manifest.files).length > 128) fail('DATA_CORRUPT');
    for (const [path, digest] of Object.entries(manifest.files)) {
      if (!/^(packages|apps|dataviewer)\/[A-Za-z0-9_./-]+\.(ts|mjs)$/.test(path)
        || path.includes('..') || !/^[a-f0-9]{64}$/.test(digest)) fail('DATA_CORRUPT');
      if (sha(await readFile(new URL('../../../' + path, import.meta.url), { signal })) !== digest) fail('DATA_CORRUPT');
    }
    const self = await readFile(new URL(import.meta.url), { signal });
    return freeze({ format: manifest.format, sha256: closureSHA256, manifest, issuanceSHA256: sha(self),
      runtime: { id: 'node', version: process.version, engineVersion: process.versions.v8, binaryIdentity: 'unavailable' } });
  } catch (error) {
    if (signal?.aborted) fail('CANCELLED');
    if (error?.code === 'DATA_CORRUPT') throw error;
    fail('DEPENDENCY_UNAVAILABLE');
  }
}

export async function prepareNativeOrbitalEvidence(selection, signal) {
  inspectJson(selection, { maxBytes: 4096, maxDepth: 4, maxNodes: 64, maxArrayLength: 32 });
  const request = freeze(JSON.parse(JSON.stringify(selection)));
  const dependencies = await closure(signal);
  const observation = await inspectNativeOrbitalSource(request, signal);
  if (signal?.aborted) fail('CANCELLED');
  issued.set(observation, freeze({ request, definition: orbitalInspectionDefinition, dependencies, observation }));
  return observation;
}
export function readIssuedNativeOrbitalEvidence(value) {
  const record = value && typeof value === 'object' && issued.get(value);
  if (!record) fail('VALIDATION_FAILED');
  return record;
}
