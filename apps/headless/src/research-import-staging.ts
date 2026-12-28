import type * as DTO from '../../../packages/contracts/generated/dtos.js';
import { inspectJson } from '../../../packages/contracts/src/json.ts';

const MAX_STAGES = 2, MAX_TOTAL_BYTES = 4 * 1024 * 1024, MAX_STAGE_BYTES = 2 * 1024 * 1024;
const MAX_CHUNK_UTF16 = 65_536, MAX_CHUNKS = 128, TTL_MS = 600_000;
const identifier = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/;
const sha256 = /^[0-9a-f]{64}$/;
const encoder = new TextEncoder();
type ProtocolCode = DTO.ProtocolError['code'];
type RestoreResult = Omit<DTO.ImportResearchPackageResult, 'transferSHA256' | 'transferBytes'>;
type HashText = (rawUTF8Text: string) => Promise<string>;
type Restore = (text: string, newProjectId: string, signal: AbortSignal) => Promise<RestoreResult>;
type Stage = { handle: string; expectedBytes: number; expectedHash: string; expiresAt: number; parts: string[];
  chunks: Map<number, string>; nextOffset: number; receivedBytes: number; lastOffset: number | null; lastText: string | null;
  state: 'open' | 'finalizing' };

export class ResearchImportStagingError extends Error {
  readonly code: ProtocolCode;
  constructor(code: ProtocolCode) { super('Research import staging failed: ' + code); this.name = 'ResearchImportStagingError'; this.code = code; }
}
function fail(code: ProtocolCode): never { throw new ResearchImportStagingError(code); }
function identifierValue(value: unknown): value is string { return typeof value === 'string' && identifier.test(value); }
function snapshot(value: unknown, allowed: readonly string[], required: readonly string[], textKey?: string): Record<string, unknown> {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('VALIDATION_FAILED');
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) fail('VALIDATION_FAILED');
    const keys = Reflect.ownKeys(value);
    if (keys.some(key => typeof key !== 'string' || !allowed.includes(key))) fail('VALIDATION_FAILED');
    const result = Object.create(null) as Record<string, unknown>;
    const inspected = Object.create(null) as Record<string, unknown>;
    for (const key of keys as string[]) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) fail('VALIDATION_FAILED');
      result[key] = descriptor.value;
      inspected[key] = key === textKey ? '' : descriptor.value;
    }
    if (required.some(key => !Object.hasOwn(result, key))) fail('VALIDATION_FAILED');
    const stats = inspectJson(inspected, { maxBytes: 16_384, maxDepth: 8, maxNodes: 512, maxArrayLength: 128, maxProperties: 32 });
    void stats;
    return result;
  } catch (error) {
    if (error instanceof ResearchImportStagingError) throw error;
    fail((error as { code?: unknown })?.code === 'RESOURCE_LIMIT' ? 'RESOURCE_LIMIT' : 'VALIDATION_FAILED');
  }
}
function codePointText(text: string): boolean {
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      index++;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) return false;
  }
  return true;
}
function validateRestoreResult(value: unknown, projectId: string): RestoreResult {
  const keys = ['projectId', 'revision', 'imported', 'executed', 'activeProjectUnchanged', 'replayPerformed',
    'scientificQualification', 'replayBlockers', 'missingDependencyCount', 'durability', 'unsaved', 'warning'];
  const result = snapshot(value, keys, keys);
  if (!identifierValue(result.projectId) || result.projectId !== projectId || !Number.isSafeInteger(result.revision) || (result.revision as number) < 1
    || result.imported !== true || result.executed !== false || result.activeProjectUnchanged !== true || result.replayPerformed !== false
    || result.scientificQualification !== 'not-assessed' || !Array.isArray(result.replayBlockers)
    || result.replayBlockers.length > 64 || result.replayBlockers.some(code => typeof code !== 'string' || !/^[A-Z][A-Z0-9_]{0,63}$/.test(code))
    || new Set(result.replayBlockers).size !== result.replayBlockers.length || !Number.isSafeInteger(result.missingDependencyCount)
    || (result.missingDependencyCount as number) < 0 || (result.missingDependencyCount as number) > 256
    || typeof result.durability !== 'string' || !['memory', 'indexeddb'].includes(result.durability) || typeof result.unsaved !== 'boolean'
    || !(result.warning === null || (typeof result.warning === 'string' && result.warning.length <= 512))) fail('VALIDATION_FAILED');
  return { projectId, revision: result.revision as number, imported: true, executed: false, activeProjectUnchanged: true,
    replayPerformed: false, scientificQualification: 'not-assessed', replayBlockers: [...result.replayBlockers] as string[],
    missingDependencyCount: result.missingDependencyCount as number, durability: result.durability as 'memory' | 'indexeddb',
    unsaved: result.unsaved as boolean, warning: result.warning as string | null };
}

/** Session-local, bounded staging for inert research-package import. */
export class ResearchImportStaging {
  #stages = new Map<string, Stage>();
  #controllers = new Set<AbortController>();
  #declaredBytes = 0;
  #closed = false;
  readonly hashText: HashText;
  readonly restore: Restore;
  readonly createHandle: () => string;
  readonly clock: () => number;
  constructor(hashText: HashText, restore: Restore, createHandle: () => string, clock: () => number) {
    this.hashText = hashText; this.restore = restore; this.createHandle = createHandle; this.clock = clock;
  }

  #now(): number {
    let now: number;
    try { now = this.clock(); } catch { fail('DEPENDENCY_UNAVAILABLE'); }
    if (!Number.isFinite(now)) fail('DEPENDENCY_UNAVAILABLE');
    return now;
  }
  #active(): void { if (this.#closed) fail('CANCELLED'); }
  #expire(): void {
    this.#active(); const now = this.#now();
    for (const [handle, stage] of this.#stages) if (stage.state === 'open' && now >= stage.expiresAt) this.#release(handle, stage);
  }
  #release(handle: string, stage: Stage): void {
    if (this.#stages.get(handle) !== stage) return;
    this.#stages.delete(handle); this.#declaredBytes -= stage.expectedBytes; stage.parts.length = 0; stage.chunks.clear();
    stage.lastText = null;
  }
  #handle(value: unknown): string {
    if (!identifierValue(value)) fail('VALIDATION_FAILED');
    const stage = this.#stages.get(value);
    if (!stage) fail('HANDLE_INVALID');
    if (stage.state !== 'open') fail('REVISION_CONFLICT');
    return value;
  }
  #wireBytes(text: string): number { return encoder.encode(text).length; }

  stageImport(request: DTO.StageImportRequest): DTO.StageImportResult {
    const data = snapshot(request, ['format', 'version', 'bytes', 'sha256'], ['format', 'version', 'bytes', 'sha256']);
    this.#expire();
    if (data.format !== 'crystal-research-package' || data.version !== 1 || !Number.isSafeInteger(data.bytes)
      || (data.bytes as number) < 1 || typeof data.sha256 !== 'string' || !sha256.test(data.sha256)) fail('VALIDATION_FAILED');
    if ((data.bytes as number) > MAX_STAGE_BYTES) fail('RESOURCE_LIMIT');
    if (this.#stages.size >= MAX_STAGES || this.#declaredBytes + (data.bytes as number) > MAX_TOTAL_BYTES) fail('RESOURCE_LIMIT');
    let handle: string;
    try { handle = this.createHandle(); } catch { fail('DEPENDENCY_UNAVAILABLE'); }
    if (!identifierValue(handle)) fail('DEPENDENCY_UNAVAILABLE');
    if (this.#stages.has(handle)) fail('REVISION_CONFLICT');
    const stage: Stage = { handle, expectedBytes: data.bytes as number, expectedHash: data.sha256, expiresAt: this.#now() + TTL_MS,
      parts: [], chunks: new Map(), nextOffset: 0, receivedBytes: 0, lastOffset: null, lastText: null, state: 'open' };
    this.#stages.set(handle, stage); this.#declaredBytes += stage.expectedBytes;
    return { handle, nextOffsetUTF16: 0, receivedBytes: 0, maxChunkUTF16: MAX_CHUNK_UTF16, expiresInMs: TTL_MS };
  }

  writeImportChunk(request: DTO.WriteImportChunkRequest): DTO.WriteImportChunkResult {
    const data = snapshot(request, ['handle', 'offsetUTF16', 'text'], ['handle', 'offsetUTF16', 'text'], 'text');
    if (typeof data.text !== 'string' || data.text.length < 1
      || !Number.isSafeInteger(data.offsetUTF16) || (data.offsetUTF16 as number) < 0) fail('VALIDATION_FAILED');
    if (data.text.length > MAX_CHUNK_UTF16 || (data.offsetUTF16 as number) > MAX_STAGE_BYTES) fail('RESOURCE_LIMIT');
    this.#expire(); const handle = this.#handle(data.handle), stage = this.#stages.get(handle)!;
    const offset = data.offsetUTF16 as number, text = data.text;
    if (stage.lastOffset === offset && stage.lastText === text) return this.#chunkResult(stage);
    if (stage.chunks.has(offset) || offset !== stage.nextOffset) fail('REVISION_CONFLICT');
    if (stage.chunks.size >= MAX_CHUNKS || stage.nextOffset + text.length > MAX_STAGE_BYTES) fail('RESOURCE_LIMIT');
    const joined = stage.parts.join('') + text, receivedBytes = this.#wireBytes(joined);
    if (receivedBytes > stage.expectedBytes || receivedBytes > MAX_STAGE_BYTES) fail('RESOURCE_LIMIT');
    stage.parts.push(text); stage.chunks.set(offset, text); stage.lastOffset = offset; stage.lastText = text;
    stage.nextOffset += text.length; stage.receivedBytes = receivedBytes;
    return this.#chunkResult(stage);
  }
  #chunkResult(stage: Stage): DTO.WriteImportChunkResult {
    return { handle: stage.handle, nextOffsetUTF16: stage.nextOffset, receivedBytes: stage.receivedBytes,
      complete: stage.receivedBytes === stage.expectedBytes };
  }

  async importResearchPackage(request: DTO.ImportResearchPackageRequest): Promise<DTO.ImportResearchPackageResult> {
    const data = snapshot(request, ['handle', 'newProjectId'], ['handle']);
    if (data.newProjectId !== undefined && !identifierValue(data.newProjectId)) fail('VALIDATION_FAILED');
    this.#expire(); const handle = this.#handle(data.handle), stage = this.#stages.get(handle)!;
    const text = stage.parts.join('');
    if (stage.receivedBytes !== stage.expectedBytes) fail('VALIDATION_FAILED');
    if (!codePointText(text) || this.#wireBytes(text) !== stage.expectedBytes) { this.#release(handle, stage); fail('VALIDATION_FAILED'); }
    stage.state = 'finalizing';
    const controller = new AbortController(); this.#controllers.add(controller);
    try {
      let digest: string;
      try { digest = await this.hashText(text); } catch { fail('DEPENDENCY_UNAVAILABLE'); }
      if (this.#closed || controller.signal.aborted) fail('CANCELLED');
      if (typeof digest !== 'string' || !sha256.test(digest) || digest !== stage.expectedHash) fail('VALIDATION_FAILED');
      let projectId = data.newProjectId as string | undefined;
      if (!projectId) {
        try { projectId = this.createHandle(); } catch { fail('DEPENDENCY_UNAVAILABLE'); }
      }
      if (!identifierValue(projectId)) fail('DEPENDENCY_UNAVAILABLE');
      this.#active();
      let restored: RestoreResult;
      try { restored = validateRestoreResult(await this.restore(text, projectId, controller.signal), projectId); }
      catch (error) {
        if (error instanceof ResearchImportStagingError) throw error;
        const code = (error as { code?: unknown })?.code;
        // Once storage has started, abort is a request, not proof of rollback.
        // The store can commit before losing its acknowledgement.
        if (code === 'CANCELLED' || code === 'DEPENDENCY_UNAVAILABLE' ||
          code === 'REVISION_CONFLICT' || code === 'RESOURCE_LIMIT') fail(code);
        if (code === 'STORAGE_UNAVAILABLE' || controller.signal.aborted) fail('DEPENDENCY_UNAVAILABLE');
        fail('VALIDATION_FAILED');
      }
      // A committed restore keeps its acknowledgement even after close.
      return { ...restored, transferSHA256: digest, transferBytes: stage.expectedBytes };
    } finally {
      this.#controllers.delete(controller); this.#release(handle, stage);
    }
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const controller of this.#controllers) controller.abort();
    for (const stage of this.#stages.values()) { stage.parts.length = 0; stage.chunks.clear(); stage.lastText = null; }
    this.#stages.clear(); this.#declaredBytes = 0;
  }
}
