import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { immutableData } from '../../../packages/data/src/catalogue.ts';
import { queryNativeCatalogue } from './native-catalogue-query-host.mjs';

const manifestURL = new URL('../../web/public/data-packs/packs/synthetic_v1-1220224a2421b2b5497d5d02812d8cdd4f235893a213514749d78d51ecff180b/manifest.json', import.meta.url);
const manifestSHA256 = '64dc0a10df82b2471a6eb12a56d08e7b1e8dca402094294ae7ed312d5dc1d1ec';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const issued = new WeakMap();
async function sourceClosure(signal) {
  const manifestBytes = await readFile(new URL('./native-catalogue-query-closure.json', import.meta.url), { signal });
  if (manifestBytes.length > 65536) throw Object.assign(Error('Closure exceeds bound'), { code: 'RESOURCE_LIMIT' });
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  if (manifest.format !== 'native-catalogue-source-closure@1' || !manifest.files ||
      Object.keys(manifest.files).length > 128 || !Object.keys(manifest.files).length)
    throw Object.assign(Error('Source closure unavailable'), { code: 'DEPENDENCY_UNAVAILABLE' });
  for (const [path, expected] of Object.entries(manifest.files)) {
    if (!/^(packages|apps\/headless\/src|recipe-pipeline|literature-pipeline|reference-pipeline)\/[A-Za-z0-9_./-]+\.(ts|mjs|json)$/.test(path) ||
        path.includes('..') || !/^[a-f0-9]{64}$/.test(expected))
      throw Object.assign(Error('Invalid source closure'), { code: 'DATA_CORRUPT' });
    let bytes;
    try { bytes = await readFile(new URL('../../../' + path, import.meta.url), { signal }); }
    catch { throw Object.assign(Error('Source closure unavailable'), { code: signal?.aborted ? 'CANCELLED' : 'DEPENDENCY_UNAVAILABLE' }); }
    if (sha(bytes) !== expected) throw Object.assign(Error('Source closure differs'), { code: 'DATA_CORRUPT' });
  }
  return { format: manifest.format, sha256: sha(manifestBytes), manifest,
    runtime: { id: 'node', version: process.version, engineVersion: process.versions.v8, binaryIdentity: 'unavailable' } };
}

/** Explicit fresh preparation on the fixed host. Imported data cannot mint issuance. */
export async function prepareNativeCatalogueQuery(request, signal) {
  inspectJson(request, { maxBytes: 18432, maxNodes: 2200, maxDepth: 14, maxArrayLength: 128 });
  const input = immutableData(JSON.parse(JSON.stringify(request)));
  const result = await queryNativeCatalogue(input, signal);
  const bytes = await readFile(manifestURL, { signal });
  if (sha(bytes) !== manifestSHA256 || result.catalogue.manifestSHA256 !== manifestSHA256)
    throw Object.assign(Error('Pinned catalogue identity differs'), { code: 'DATA_CORRUPT' });
  const hostSource = await readFile(new URL('./native-catalogue-query-host.mjs', import.meta.url), { signal });
  const manifest = JSON.parse(bytes.toString('utf8'));
  if (signal?.aborted) throw Object.assign(Error('Cancelled'), { code: 'CANCELLED' });
  const closure = await sourceClosure(signal);
  const plan = immutableData({ operator: { id: 'native-catalogue-query', version: '1' }, closure,
    host: { id: 'fixed-synthetic-tutorial-node', version: '1', sourceSHA256: sha(hostSource) },
    request: input, catalogue: result.catalogue,
    resources: manifest.shards.map(shard => ({ id: shard.id, path: shard.path, sha256: shard.sha256, bytes: shard.bytes })) });
  issued.set(result, Object.freeze({ plan, result }));
  return result;
}
export function readIssuedNativeCatalogueQuery(value) {
  const evidence = value && typeof value === 'object' && issued.get(value);
  if (!evidence) throw Object.assign(Error('Live fixed-host query result required'), { code: 'VALIDATION_FAILED' });
  return evidence;
}
