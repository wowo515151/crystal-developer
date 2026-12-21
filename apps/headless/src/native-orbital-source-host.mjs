import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createOrbitalSourceCapture } from '../../../packages/data/src/orbital-source-capture.mjs';
import { executePlannedChain } from '../../../packages/chains/src/chain-executor.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';

const root = new URL('../../../electronic-pipeline/fixtures/baseline-728871/', import.meta.url);
const baseUrl = 'https://native-orbital.invalid/';
const manifestUrl = baseUrl + 'library.json';
const manifestIdentity = Object.freeze({ path: 'electronic-pipeline/fixtures/baseline-728871/library.json',
  bytes: 114778, sha256: '6bf935d3aa5736a17918667e472ee3e35fef5da9ce94075640115f25459810dd' });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = code => { throw Object.assign(new Error('Orbital source unavailable.'), { code }); };

// Only this installed manifest may name assets. The virtual origin never leaves the process.
let resources;
async function readPinned(relative, expected, signal) {
  if (signal?.aborted) fail('CANCELLED');
  const file = new URL(relative, root);
  try {
    const info = await stat(file);
    if (!info.isFile() || info.size !== expected.bytes || info.size > 32 * 1024 * 1024) fail('DATA_CORRUPT');
    const bytes = await readFile(file, { signal });
    if (bytes.length !== expected.bytes || digest(bytes) !== expected.sha256) fail('DATA_CORRUPT');
    return bytes;
  } catch (error) {
    if (signal?.aborted) fail('CANCELLED');
    if (error?.code === 'ENOENT') fail('COVERAGE_UNAVAILABLE');
    if (error?.code === 'DATA_CORRUPT') throw error;
    fail('COVERAGE_UNAVAILABLE');
  }
}
async function fetchLocal(url, { signal } = {}) {
  if (signal?.aborted) fail('CANCELLED');
  if (url === manifestUrl) {
    const bytes = await readPinned('library.json', manifestIdentity, signal);
    if (!resources) {
      const manifest = JSON.parse(bytes.toString('utf8'));
      const entries = new Map();
      for (const dataset of manifest.datasets) {
        if (dataset.providerId !== 'archived-orbital-fields') continue;
        for (const field of dataset.fields) {
          if (field.evaluator || field.remoteSource || field.runtimePayload || field.compression !== 'gzip'
            || !/^data\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\.cube\.gz$/.test(field.file)
            || field.file.split('/').some(part => part === '.' || part === '..')
            || !/^[a-f0-9]{64}$/.test(field.sha256) || !Number.isSafeInteger(field.bytes))
            continue;
          entries.set(field.file, Object.freeze({ bytes: field.bytes, sha256: field.sha256 }));
        }
      }
      resources = entries;
    }
    return new Response(bytes);
  }
  const relative = url.startsWith(baseUrl) ? url.slice(baseUrl.length) : '';
  const expected = resources?.get(relative);
  if (!expected) fail('COVERAGE_UNAVAILABLE');
  return new Response(await readPinned(relative, expected, signal));
}
const capture = createOrbitalSourceCapture({ fetchLocal, manifestUrl, baseUrl, manifestIdentity,
  verifyLocalField: async (field, signal) => {
    if (!resources) fail('COVERAGE_UNAVAILABLE');
    const expected = resources.get(field.file);
    if (!expected || expected.sha256 !== field.sha256 || expected.bytes !== field.bytes) fail('DATA_CORRUPT');
    await readPinned(field.file, expected, signal);
  },
  hashBytes: async bytes => digest(bytes), now: () => new Date().toISOString() });
export const listNativeOrbitalSources = signal => capture.list(signal);

// The fixed native operator has no caller-selected implementation or graph.
export const orbitalInspectionDefinition = freeze({ schemaVersion: 1, id: 'orbital-source-inspection',
  nodes: [{ id: 'inspect', operator: 'orbital-source.inspect@1', parameters: {}, binding: { input: 'selection' } }],
  outputs: ['inspect'], limits: { maxNodes: 1, concurrency: 1, timeoutMs: 20000, runTimeoutMs: 25000 } });
export async function inspectNativeOrbitalSource(request, signal) {
  if (signal?.aborted) fail('CANCELLED');
  inspectJson(request, { maxBytes: 4096, maxDepth: 4, maxNodes: 64, maxArrayLength: 32 });
  const inputs = { selection: JSON.parse(JSON.stringify(request)) };
  const [definitionSHA256, inputsSHA256] = await Promise.all([
    sha256Text(canonical(orbitalInspectionDefinition)), sha256Text(canonical(inputs))
  ]);
  const result = await executePlannedChain({ definition: orbitalInspectionDefinition, inputs, order: ['inspect'], definitionSHA256, inputsSHA256 },
    async (_node, _parent, taskSignal) => ({
      value: { ...await capture.inspect(inputs.selection, taskSignal), operator: 'orbital-source.inspect@1', executionKind: 'native' },
      receipt: { method: 'orbital-source.inspect@1', source: manifestIdentity }
    }), signal);
  const outcome = result.outputs[0];
  if (outcome.status !== 'succeeded') fail(outcome.code ?? 'COVERAGE_UNAVAILABLE');
  return outcome.artifact.value;
}
