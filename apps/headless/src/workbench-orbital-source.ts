import { createOrbitalSourceCapture, isEligibleStoredOrbitalField } from '../../../packages/data/src/orbital-source-capture.mjs';
import { executePlannedChain } from '../../../packages/chains/src/chain-executor.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { workbenchBuildIdentity } from '../../web/owned-workbench/assets.mjs';

const manifestIdentity = Object.freeze({ path: 'electronic-pipeline/fixtures/baseline-728871/library.json',
  bytes: 114778, sha256: '6bf935d3aa5736a17918667e472ee3e35fef5da9ce94075640115f25459810dd' });
const baseUrl = new URL('/orbital-source-assets/', location.origin).href;
const manifestUrl = baseUrl + 'library.json';
const fail = (code: string): never => { throw Object.assign(Error('Orbital source unavailable.'), { code }); };
const sha = async (bytes: Uint8Array) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
  b => b.toString(16).padStart(2, '0')).join('');
let resources: Map<string, { bytes: number; sha256: string }> | undefined;
async function read(url: string, expected: { bytes: number; sha256: string }, signal?: AbortSignal) {
  if (signal?.aborted) fail('CANCELLED');
  const response = await fetch(url, { signal, redirect: 'error', credentials: 'same-origin', cache: 'no-store' });
  if (!response.ok || !response.body) fail('COVERAGE_UNAVAILABLE');
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      length += value.length;
      if (length > expected.bytes || length > 32 * 1024 * 1024) fail('DATA_CORRUPT');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const bytes = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  if (length !== expected.bytes || await sha(bytes) !== expected.sha256) fail('DATA_CORRUPT');
  return bytes;
}
async function fetchLocal(url: string, { signal }: { signal?: AbortSignal } = {}) {
  if (url === manifestUrl) {
    const bytes = await read(url, manifestIdentity, signal);
    if (!resources) {
      const manifest = JSON.parse(new TextDecoder().decode(bytes));
      resources = new Map();
      for (const d of manifest.datasets) {
        for (const f of d.fields) if (isEligibleStoredOrbitalField(d, f)
          && /^data\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\.cube\.gz$/.test(f.file)
          && !f.file.split('/').some((p: string) => p === '.' || p === '..'))
          resources.set(f.file, { bytes: f.bytes, sha256: f.sha256 });
      }
    }
    return new Response(bytes);
  }
  const path = url.startsWith(baseUrl) ? url.slice(baseUrl.length) : '';
  const expected = resources?.get(path);
  if (!expected) fail('COVERAGE_UNAVAILABLE');
  return new Response(await read(url, expected, signal));
}
const capture = createOrbitalSourceCapture({ fetchLocal, manifestUrl, baseUrl, manifestIdentity,
  verifyLocalField: async (field: any, signal?: AbortSignal) => {
    const expected = resources?.get(field.file);
    if (!expected || expected.sha256 !== field.sha256 || expected.bytes !== field.bytes) fail('DATA_CORRUPT');
    await read(baseUrl + field.file, expected, signal);
  }, hashBytes: sha, now: () => new Date().toISOString() });
const definition = freeze({ schemaVersion: 1, id: 'orbital-source-inspection',
  nodes: [{ id: 'inspect', operator: 'orbital-source.inspect@1', parameters: {}, binding: { input: 'selection' } }],
  outputs: ['inspect'], limits: { maxNodes: 1, concurrency: 1, timeoutMs: 20000, runTimeoutMs: 25000 } });
const orbitalOutputBounds = Object.freeze({ maxArtifactBytes: 131072, maxTotalArtifactBytes: 131072, maxArtifactDepth: 12 });
const issued = new WeakMap<object, any>();
async function releaseAssetPaths(signal?: AbortSignal) {
  const response = await fetch('/workbench-build.json', { signal, redirect: 'error', cache: 'no-store' });
  if (!response.ok || !response.body) fail('DEPENDENCY_UNAVAILABLE');
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > 2 * 1024 * 1024) fail('DATA_CORRUPT');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  let build: any;
  try { build = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { fail('DATA_CORRUPT'); }
  const identity = build?.identityInputs;
  if (!identity || !Array.isArray(identity.files) || identity.files.length > 2048 ||
      await sha(new TextEncoder().encode(JSON.stringify(identity))) !== workbenchBuildIdentity.sha256)
    fail('DATA_CORRUPT');
  const paths = new Set<string>();
  for (const file of identity.files) {
    if (typeof file?.path !== 'string' || !/^[A-Za-z0-9_./-]{1,240}$/.test(file.path) ||
        !/^[a-f0-9]{64}$/.test(file.sha256) || !Number.isSafeInteger(file.bytes) || file.bytes < 0)
      fail('DATA_CORRUPT');
    if (file.path.startsWith('orbital-source-assets/')) paths.add(file.path);
  }
  return paths;
}
export async function listWorkbenchOrbitalSources(signal?: AbortSignal) {
  const [datasets, assets] = await Promise.all([capture.list(signal), releaseAssetPaths(signal)]);
  if (signal?.aborted) fail('CANCELLED');
  return freeze(datasets.map(dataset => ({ ...dataset, fields: dataset.fields.map(field => ({
    ...field, releaseAvailable: assets.has('orbital-source-assets/' + field.file)
  })) })));
}
export async function prepareWorkbenchOrbitalEvidence(selection: unknown, signal?: AbortSignal) {
  inspectJson(selection, { maxBytes: 4096, maxDepth: 4, maxNodes: 64, maxArrayLength: 32 });
  const request = freeze(JSON.parse(JSON.stringify(selection)));
  const inputs = { selection: request };
  const [definitionSHA256, inputsSHA256] = await Promise.all([sha256Text(canonical(definition)), sha256Text(canonical(inputs))]);
  const result = await executePlannedChain({ definition, inputs, order: ['inspect'], definitionSHA256, inputsSHA256 },
    async (_node, _parent, taskSignal) => ({ value: { ...await capture.inspect(request, taskSignal),
      host: inputs.selection.datasetId === 'materials-cloud-al-neutral' ? 'owned-workbench-materials-cloud-density@1' : 'owned-workbench-archived-orbital@1', operator: 'orbital-source.inspect@1', executionKind: 'native' },
      receipt: { method: 'orbital-source.inspect@1', source: manifestIdentity } }), signal, undefined, orbitalOutputBounds);
  const outcome = result.outputs[0];
  if (outcome.status !== 'succeeded') fail(outcome.code ?? 'COVERAGE_UNAVAILABLE');
  // Build identity binds emitted workbench code. No browser binary identity is available.
  const response = await fetch('/workbench-build.json', { signal, redirect: 'error', cache: 'no-store' });
  if (!response.ok) fail('DEPENDENCY_UNAVAILABLE');
  const build = await response.json(), identity = build.identityInputs;
  if (await sha(new TextEncoder().encode(JSON.stringify(identity))) !== workbenchBuildIdentity.sha256) fail('DATA_CORRUPT');
  // Bind the operator's emitted dependency closure, not the entire workbench
  // file inventory. The complete build identity remains separately bound.
  const required = [
    "apps/headless/src/orbital-evidence-project-core.js",
    "apps/headless/src/project-import-compat.js",
    "apps/headless/src/project-research-package.js",
    "apps/headless/src/workbench-orbital-evidence.js",
    "apps/headless/src/workbench-orbital-source.js",
    "apps/web/orbital-source/view.mjs",
    "dataviewer/clients/iochem-spatial.mjs",
    "dataviewer/clients/query.mjs",
    "dataviewer/orbitals/gaussian-output.mjs",
    "dataviewer/orbitals/library.mjs",
    "dataviewer/orbitals/stored-gaussian.mjs",
    "dataviewer/orbitals/stored-qh9.mjs",
    "dataviewer/orbitals/volume.mjs",
    "packages/chains/src/chain-executor.js",
    "packages/chains/src/sha256.js",
    "packages/contracts/src/json.js",
    "packages/data/src/orbital-source-capture.mjs",
    "packages/data/src/pack.js",
    "packages/imports/src/json.js",
    "packages/projects/src/owned-project-contracts.js",
    "packages/projects/src/research-native-synthetic-pack.js",
    "packages/projects/src/research-package-dependencies.js",
    "packages/projects/src/research-package.js",
    "packages/projects/src/store.js",
    "packages/runner/src/scheduler.js"
  ];
  const files: Record<string, string> = {};
  for (const path of required) {
    const file = identity.files.find((f: any) => f.path === path);
    if (!file) fail('DEPENDENCY_UNAVAILABLE');
    files[path] = file.sha256;
  }
  const manifest = { format: 'owned-browser-build@1', buildIdentity: workbenchBuildIdentity.sha256, files };
  const dependencies = freeze({ format: manifest.format, sha256: await sha256Text(canonical(manifest)), manifest,
    issuanceSHA256: files['apps/headless/src/workbench-orbital-source.js'],
    runtime: { id: 'browser', version: 'unavailable', engineVersion: 'unavailable', binaryIdentity: 'unavailable' } });
  if (signal?.aborted) fail('CANCELLED');
  const observation = freeze(outcome.artifact.value);
  issued.set(observation, freeze({ request, definition, dependencies, observation }));
  return observation;
}
export function readIssuedWorkbenchOrbitalEvidence(value: unknown) {
  const record = value && typeof value === 'object' && issued.get(value);
  if (!record) fail('VALIDATION_FAILED');
  return record;
}
