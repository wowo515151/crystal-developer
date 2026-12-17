import { inspectJson } from '../../contracts/src/json.ts';
import { ProjectStore, type ProjectBackend, type ProjectContracts, type ProjectServices } from './store.ts';

/** Reviewed v1 schema text, UTF-8 with LF line endings. This profile covers only these contracts and their references. */
export const ownedProjectSchemaPins = Object.freeze({
  SourceSnapshot: 'e054a2791c954b59836cd99a616f8e1976e7b33c32e6bb73b7d030d3b46920a2',
  InputSnapshot: '7e2090c296fca941e99a3fb8a250bb76c25f0fa89a5aa005bb394ef8a380de88',
  RunBudget: 'cd4ebe377da32386bd949b2334cce3d7647f0808b1a9629eac5f1574900bc90e',
  Identifier: '51842406719e78fa2ed563d8553f209aa89373ceb273c7cd35d2984cbd98b81d',
  Hash: '0b70fb377a1f50eac919bef682a0f6f362d0c16ef739d93a8eb2e53b12f003ba',
  JsonRecord: '0d1c3834de7cc28f2c762708d629a98478088a9636e3b26d7f30d972ae7b102c',
  JsonValue: '8ab0525e71d1b40605e1210e7e41c04ddbc439360f5828b52b1978fb02240549'
});
const identifier = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/;
const hash = /^[0-9a-f]{64}$/;
const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
const budget = Object.freeze({
  sourceBytes: [1, 262144], inputBytes: [1, 2097152], rpcBytes: [1, 1048576],
  guestHeapBytes: [1048576, 268435456], guestStackBytes: [65536, 4194304],
  pendingCalls: [1, 128], logEvents: [1, 10000], logBytes: [1, 4194304],
  wallTimeMs: [1, 300000], compileTimeMs: [1, 60000], artifactBytes: [1, 268435456], nativeWorkers: [1, 4]
});
const integer = (v: unknown, min: number, max: number): boolean =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const fields = (v: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(v).length === keys.length && keys.every(key => Object.hasOwn(v, key));
/** JSON Schema string lengths count Unicode code points, including astral characters once. */
function lengthAtMost(value: string, max: number): boolean {
  if (value.length <= max) return true;
  if (value.length > max * 2) return false;
  let count = 0;
  for (const _ of value) if (++count > max) return false;
  return true;
}
const string = (v: unknown, max: number, min = 0): v is string =>
  typeof v === 'string' && v.length >= min && lengthAtMost(v, max);
const id = (v: unknown): boolean => typeof v === 'string' && identifier.test(v);
const digest = (v: unknown): boolean => typeof v === 'string' && hash.test(v);

// Match the existing ProjectStore wire budget. This is independent of schema
// character limits and of the controller's UTF-8 source quota.
function wire(value: unknown): boolean {
  try {
    inspectJson(value, { maxBytes: 8 * 1024 * 1024, maxDepth: 64, maxNodes: 200000, maxArrayLength: 10000, maxProperties: 1024 });
    return true;
  } catch { return false; }
}
function jsonRecord(value: unknown): boolean {
  if (!record(value)) return false;
  // inspectJson has already checked finite plain JSON, forbidden keys, cycles,
  // array and property counts. Check the schema's remaining string/key lengths.
  const pending: unknown[] = [value];
  while (pending.length) {
    const item = pending.pop();
    if (typeof item === 'string') { if (!lengthAtMost(item, 2097152)) return false; }
    else if (Array.isArray(item)) { for (const child of item) pending.push(child); }
    else if (record(item)) {
      for (const [key, child] of Object.entries(item)) {
        if (forbidden.has(key) || !lengthAtMost(key, 256)) return false;
        pending.push(child);
      }
    }
  }
  return true;
}

export function validateOwnedSourceSnapshot(value: unknown): boolean {
  return wire(value) && record(value) && fields(value, ['documentId', 'revision', 'source', 'hash'])
    && id(value.documentId) && integer(value.revision, 0, Number.MAX_SAFE_INTEGER)
    && string(value.source, 262144) && digest(value.hash);
}
export function validateOwnedInputSnapshot(value: unknown): boolean {
  return wire(value) && record(value) && fields(value, ['revision', 'schemaId', 'schemaVersion', 'schemaHash', 'inputs', 'hash'])
    && integer(value.revision, 0, Number.MAX_SAFE_INTEGER) && id(value.schemaId)
    && string(value.schemaVersion, 128, 1) && digest(value.schemaHash) && jsonRecord(value.inputs) && digest(value.hash);
}
export function validateOwnedRunBudget(value: unknown): boolean {
  return wire(value) && record(value) && fields(value, Object.keys(budget))
    && Object.entries(budget).every(([key, [min, max]]) => integer(value[key], min, max));
}

/** Other ProjectStore contracts are intentionally absent and therefore fail closed. */
export function createOwnedProjectContracts(): ProjectContracts {
  return Object.freeze({ validateSourceSnapshot: validateOwnedSourceSnapshot, validateInputSnapshot: validateOwnedInputSnapshot,
    validateRunBudget: validateOwnedRunBudget });
}
/** A narrow store factory. Projects requiring other contracts remain unsupported. */
export function createOwnedProjectStore(backend: ProjectBackend, services: Pick<ProjectServices, 'hash' | 'timestamp'>): ProjectStore {
  return new ProjectStore(backend, { ...services, contracts: createOwnedProjectContracts() });
}
