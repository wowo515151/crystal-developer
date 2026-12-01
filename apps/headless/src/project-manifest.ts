import type { JsonRecord, JsonValue } from '../../../packages/contracts/generated/dtos.js';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import type { PinnedPack, RunManifest } from '../../../packages/projects/src/store.ts';
import type { ControlledRunResult } from '../../../packages/runner/src/run-controller.ts';

export interface WorkbenchBuildIdentity {
  readonly releaseId: string; readonly sourceCommit: string;
  readonly sdkVersion: string; readonly runtimeVersion: string;
}
function record(value: unknown): value is JsonRecord { return Boolean(value && typeof value === 'object' && !Array.isArray(value)); }
function capturedInput(root: JsonRecord, path: readonly string[]): JsonValue {
  let current: JsonValue = root;
  for (const key of path) {
    if (!current || typeof current !== 'object' || !Object.hasOwn(current, key)) throw new Error('Native scenario metadata does not identify a captured input');
    if (Array.isArray(current)) {
      if (!/^(?:0|[1-9][0-9]*)$/.test(key)) throw new Error('Noncanonical scenario array index');
      current = current[Number(key)];
    } else current = current[key];
  }
  return current;
}
/** Records native observations; it neither accepts caller scientific flags nor validates physical models. */
export async function createProjectRunManifest(options: {
  readonly result: ControlledRunResult; readonly identity: WorkbenchBuildIdentity;
  readonly packs: readonly PinnedPack[]; readonly nativeData: JsonValue;
  readonly hash: (text: string) => Promise<string>;
}): Promise<RunManifest> {
  inspectJson(options.nativeData, { maxBytes: 2 * 1024 * 1024, maxDepth: 48, maxNodes: 100000 });
  if (!record(options.nativeData)) throw new Error('Native run metadata must be a JSON record');
  if (!/^[a-f0-9]{40}$/.test(options.identity.sourceCommit)) throw new Error('Build identity requires its actual source commit');
  const native = JSON.parse(JSON.stringify(options.nativeData)) as JsonRecord;
  const result = options.result, identity = { ...options.identity }, packs = options.packs.map(pack => ({ ...pack }));
  const scenarios: RunManifest['scenarios'] = [];
  if (native.scenarios !== undefined) {
    if (!Array.isArray(native.scenarios) || native.scenarios.length > 64) throw new Error('Native scenario metadata exceeds its profile');
    for (const value of native.scenarios) {
      if (!record(value) || !record(value.ref) || typeof value.ref.id !== 'string' || !Array.isArray(value.inputPath) || !value.inputPath.every(key => typeof key === 'string') || typeof value.normalizedHash !== 'string') throw new Error('Invalid issued native scenario metadata');
      const inputPath = value.inputPath as string[];
      scenarios.push({ id: value.ref.id, inputPath: [...inputPath], inputHash: await options.hash(JSON.stringify(capturedInput(result.run.input.inputs, inputPath))), normalizedHash: value.normalizedHash });
    }
  }
  const algorithms: RunManifest['versions']['algorithms'] = [{ id: 'crystal:source-snapshot', version: identity.sourceCommit }];
  if (native.algorithms !== undefined) {
    if (!Array.isArray(native.algorithms) || native.algorithms.length > 32) throw new Error('Native algorithm metadata exceeds its profile');
    for (const value of native.algorithms) {
      if (!record(value) || typeof value.id !== 'string' || typeof value.version !== 'string') throw new Error('Invalid native algorithm version');
      algorithms.push({ id: value.id, version: value.version });
    }
  }
  if (result.runtime?.stats.vmCreated === true) algorithms.push({ id: 'runner:random', version: result.runtime.stats.randomAlgorithm });
  const emitted = result.compilation?.emitted?.javascript ?? null;
  return { schema: 1, runId: result.run.runId, state: result.state,
    sourceHash: result.run.source.hash, inputHash: result.run.input.hash,
    emittedHash: emitted === null ? null : await options.hash(emitted), releaseId: identity.releaseId,
    versions: { sdk: identity.sdkVersion, compiler: result.compilation?.compilerVersion ?? null,
      runtime: result.runtime?.stats.vmCreated === true ? identity.runtimeVersion : null, algorithms },
    seed: result.run.seed, budget: { ...result.run.budget }, packs, models: [], scenarios,
    coverage: native, diagnostics: result.diagnostics.map(diagnostic => ({ ...diagnostic, evidenceIds: [...diagnostic.evidenceIds] })),
    artifacts: result.artifacts.map(artifact => ({ id: artifact.id, hash: artifact.hash, bytes: artifact.bytes, status: artifact.status })) };
}
