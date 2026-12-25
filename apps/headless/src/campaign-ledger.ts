import type { WorkbenchProjectSession } from './project-session.ts';
import type { JsonRecord } from '../../../packages/contracts/generated/dtos.js';
import type { ProjectEnvelope, ProjectRun } from '../../../packages/projects/src/store.ts';
import { ProjectError } from '../../../packages/projects/src/store.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';

// Native custody only. No guest command, job dispatcher or scientific admission.
const kind = 'native-campaign-ledger.v1';
const idPattern = /^[A-Za-z0-9][A-Za-z0-9:_.@-]{0,159}$/u;
const shaPattern = /^[a-f0-9]{64}$/u;
type Status = 'active' | 'paused' | 'interrupted' | 'completed' | 'exhausted' | 'failed';
type Action = 'create' | 'commit' | 'pause' | 'interrupt' | 'resume' | 'finalize' | 'exhaust' | 'fail';
export interface CampaignProfile {
  id: string; version: string; sha256: string;
  dependencies: { id: string; version: string; sha256: string }[];
}
export interface CampaignHost {
  // Resolve only reviewed native profiles and currently available dependencies.
  resolveProfile(id: string, version: string): Promise<CampaignProfile | undefined>;
  nowMs(): number;
  newId(): string;
}
interface Pin {
  profile: CampaignProfile; projectRevision: number; revisionHash: string;
  inputHash: string; inputRevision: number; seed: number; startedMs: number; deadlineMs: number; maxStudies: number;
}
interface Reference {
  batchId: string; idempotencyKey: string; requestHash: string; runId: string; runHash: string;
  artifacts: { id: string; hash: string }[];
}
interface Event {
  kind: string; projectId: string; campaignId: string; seq: number;
  previous: string | null; at: number; action: Action; data: JsonRecord; hash: string;
}
interface Ledger {
  pin: Pin; status: Status; events: Event[]; batches: Map<string, Event>; runs: Set<string>;
}
function bad(message: string): never { throw new ProjectError('DATA_CORRUPT', message); }
function conflict(message: string): never { throw new ProjectError('REVISION_CONFLICT', message); }
function check(condition: unknown, message: string): asserts condition { if (!condition) bad(message); }
function obj(v: unknown): v is JsonRecord { return !!v && typeof v === 'object' && !Array.isArray(v); }
function fields(v: unknown, keys: string[]): asserts v is JsonRecord {
  check(obj(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k)), 'Invalid campaign fields');
}
function id(v: unknown): asserts v is string { check(typeof v === 'string' && idPattern.test(v), 'Invalid campaign identity'); }
function sha(v: unknown): asserts v is string { check(typeof v === 'string' && shaPattern.test(v), 'Invalid campaign digest'); }
function integer(v: unknown, min: number, max: number): asserts v is number {
  check(typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max, 'Invalid campaign bound');
}
function copy<T>(value: T): T {
  inspectJson(value, { maxBytes: 256 * 1024, maxDepth: 20, maxNodes: 10000 });
  return JSON.parse(JSON.stringify(value)) as T;
}
function same(a: unknown, b: unknown): boolean { return JSON.stringify(a) === JSON.stringify(b); }
function profile(v: unknown): asserts v is unknown & CampaignProfile {
  fields(v, ['id','version','sha256','dependencies']); id(v.id); sha(v.sha256);
  check(typeof v.version === 'string' && v.version.length > 0 && v.version.length <= 160, 'Invalid profile version');
  check(Array.isArray(v.dependencies) && v.dependencies.length <= 64, 'Invalid dependencies');
  const seen = new Set<string>();
  for (const d of v.dependencies) {
    fields(d, ['id','version','sha256']); id(d.id); sha(d.sha256);
    check(typeof d.version === 'string' && d.version.length > 0 && d.version.length <= 160, 'Invalid dependency version');
    check(!seen.has(d.id), 'Duplicate dependency'); seen.add(d.id);
  }
}
function pin(v: unknown, project: ProjectEnvelope): asserts v is unknown & Pin {
  fields(v, ['profile','projectRevision','revisionHash','inputHash','inputRevision','seed','startedMs','deadlineMs','maxStudies']);
  profile(v.profile); integer(v.projectRevision, 1, project.revision); sha(v.revisionHash); sha(v.inputHash);
  integer(v.inputRevision, 0, Number.MAX_SAFE_INTEGER); integer(v.seed, 0, 0xffffffff); integer(v.startedMs, 0, Number.MAX_SAFE_INTEGER);
  integer(v.deadlineMs, v.startedMs + 1, Number.MAX_SAFE_INTEGER); integer(v.maxStudies, 1, 100);
  const rev = project.revisions.find(r => r.revision === v.projectRevision);
  check(rev && rev.hash === v.revisionHash && rev.document.input.hash === v.inputHash
    && rev.document.input.revision === v.inputRevision, 'Campaign task snapshot is absent or changed');
}
function reference(project: ProjectEnvelope, batchId: string, idempotencyKey: string, requestHash: string, runId: string): Reference {
  id(batchId); id(idempotencyKey); sha(requestHash); id(runId);
  const run: ProjectRun | undefined = project.runs.find(r => r.runId === runId);
  check(run, 'Campaign run is absent from the validated project');
  sha(run.hash);
  return { batchId, idempotencyKey, requestHash, runId, runHash: run.hash, artifacts: run.artifacts.map(a => {
    check(a.runId === runId, 'Artifact belongs to another run'); id(a.id); sha(a.hash);
    return { id: a.id, hash: a.hash };
  }) };
}
function boundReference(project: ProjectEnvelope, binding: Pin, batchId: string, key: string, requestHash: string, runId: string): Reference {
  const ref = reference(project, batchId, key, requestHash, runId);
  const run = project.runs.find(r => r.runId === runId)!;
  const revision = project.revisions.find(r => r.revision === binding.projectRevision)!;
  check(run.input.revision === binding.inputRevision && run.input.hash === binding.inputHash
    && same(run.input, revision.document.input) && same(run.source, revision.document.source)
    && same(run.packs, revision.document.packs)
    && run.manifest.seed === binding.seed, 'Run inputs, packs or seed differ from campaign');
  for (const model of run.manifest.models) {
    check(binding.profile.dependencies.some(d => d.id === model.id && d.version === model.version && d.sha256 === model.sha256),
      'Run model differs from pinned dependencies');
  }
  return ref;
}
function advance(state: Ledger, event: Event, project: ProjectEnvelope): void {
  const last = state.events.at(-1)!;
  check(event.seq === last.seq + 1 && event.previous === last.hash && event.at >= last.at, 'Broken campaign chain');
  check(!['completed','exhausted','failed'].includes(state.status), 'Terminal campaign cannot reopen');
  if (event.action === 'exhaust') {
    fields(event.data, []); check(event.at >= state.pin.deadlineMs, 'Premature exhaustion'); state.status = 'exhausted';
  } else {
    check(event.at < state.pin.deadlineMs, 'Campaign deadline elapsed');
    switch (event.action) {
      case 'commit': {
        fields(event.data, ['batchId','idempotencyKey','requestHash','runId','runHash','artifacts']);
        id(event.data.batchId); id(event.data.runId); id(event.data.idempotencyKey); sha(event.data.requestHash);
        check(state.status === 'active' && !state.batches.has(event.data.batchId) && !state.runs.has(event.data.runId)
          && ![...state.batches.values()].some(e => e.data.idempotencyKey === event.data.idempotencyKey)
          && state.runs.size < state.pin.maxStudies, 'Invalid campaign batch');
        check(same(event.data, boundReference(project, state.pin, event.data.batchId, event.data.idempotencyKey, event.data.requestHash, event.data.runId)), 'Campaign run references changed');
        state.batches.set(event.data.batchId, event); state.runs.add(event.data.runId); break;
      }
      case 'pause': fields(event.data, []); check(state.status === 'active', 'Only active campaigns pause'); state.status = 'paused'; break;
      case 'interrupt': fields(event.data, []); check(state.status === 'active', 'Only active campaigns interrupt'); state.status = 'interrupted'; break;
      case 'resume': fields(event.data, []); check(state.status === 'paused' || state.status === 'interrupted', 'Campaign cannot resume'); state.status = 'active'; break;
      case 'finalize': bad('Finalization requires native scheduler quiescence proof and is unsupported');
      case 'fail': bad('Integrity failure requires native adjudication and is unsupported');
      default: bad('Unknown campaign action');
    }
  }
  state.events.push(event);
}
export class NativeCampaignLedger {
  private readonly session: WorkbenchProjectSession;
  private readonly host: CampaignHost;
  constructor(session: WorkbenchProjectSession, host: CampaignHost) { this.session = session; this.host = host; }
  private get project(): ProjectEnvelope { return this.session.state.project; }
  private async hash(value: unknown): Promise<string> {
    const result = await this.session.store.services.hash(JSON.stringify(value)); sha(result); return result;
  }
  private async read(campaignId: string, project: ProjectEnvelope): Promise<Ledger> {
    id(campaignId);
    // General project edits may replace authoredRecords. Retained revisions
    // must each preserve the entire earlier campaign prefix.
    let prefix: JsonRecord[] = [];
    for (const revision of project.revisions) {
      const history = revision.document.authoredRecords.filter(r => r.kind === kind && r.campaignId === campaignId);
      check(history.length >= prefix.length && prefix.every((row, i) => same(row, history[i])),
        'Campaign history was removed, reordered or replaced');
      prefix = history;
    }
    const doc = project.revisions.at(-1)!.document;
    const rows = doc.authoredRecords.filter(r => r.kind === kind && r.campaignId === campaignId);
    check(rows.length > 0 && rows.length <= 102, 'Missing or oversized campaign history');
    let state: Ledger | undefined;
    for (const row of rows) {
      fields(row, ['kind','projectId','campaignId','seq','previous','at','action','data','hash']);
      sha(row.hash); integer(row.seq, 1, 102); integer(row.at, 0, Number.MAX_SAFE_INTEGER);
      check(row.projectId === project.id && obj(row.data), 'Campaign project binding mismatch');
      const { hash, ...body } = row;
      check(await this.hash(body) === hash, 'Campaign event hash mismatch');
      const event = row as unknown as Event;
      if (!state) {
        check(event.seq === 1 && event.previous === null && event.action === 'create', 'Invalid campaign genesis');
        fields(event.data, ['pin']); pin(event.data.pin, project);
        check(event.at === event.data.pin.startedMs, 'Invalid campaign start');
        state = { pin: event.data.pin, status: 'active', events: [event], batches: new Map(), runs: new Set() };
      } else advance(state, event, project);
      if (event.action === 'commit') {
        const expected = await this.hash({ projectId: project.id, campaignId, expectedCheckpoint: event.seq - 1,
          batchId: event.data.batchId, idempotencyKey: event.data.idempotencyKey, runId: event.data.runId });
        check(expected === event.data.requestHash, 'Campaign request binding changed');
      }
    }
    return state!;
  }
  private now(last?: number): number {
    const value = this.host.nowMs(); integer(value, 0, Number.MAX_SAFE_INTEGER);
    check(last === undefined || value >= last, 'Campaign clock moved backwards'); return value;
  }
  private async append(project: ProjectEnvelope, campaignId: string, seq: number, previous: string | null, at: number, action: Action, data: JsonRecord, deadline: number) {
    check(seq <= 102 && (seq < 102 || ['finalize','exhaust','fail'].includes(action)), 'Campaign history capacity reached');
    const body = { kind, projectId: project.id, campaignId, seq, previous, at, action, data };
    const event = { ...body, hash: await this.hash(body) } as Event;
    // This is a sampled precommit boundary. The asynchronous store does not
    // guarantee persistence completion before the deadline.
    if (action !== 'exhaust') check(this.now(at) < deadline, 'Campaign deadline elapsed before checkpoint append');
    // appendAuthoredRecords serializes and atomically compares the entire project revision.
    const saved = await this.session.appendAuthoredRecords(project.revision, [event as unknown as JsonRecord]);
    return { event, projectRevision: saved.state.project.revision, accepted: saved.accepted };
  }
  async create(request: { profileId: string; profileVersion: string; profileHash: string; taskInputRevision: number; seed: number; wallTimeMs: number; maxStudies: number }) {
    const r = copy(request); fields(r, ['profileId','profileVersion','profileHash','taskInputRevision','seed','wallTimeMs','maxStudies']);
    sha(r.profileHash); integer(r.taskInputRevision, 0, Number.MAX_SAFE_INTEGER);
    id(r.profileId); integer(r.seed, 0, 0xffffffff);
    integer(r.wallTimeMs, 1, 86400000); integer(r.maxStudies, 1, 100);
    const project = this.project;
    const p = await this.host.resolveProfile(r.profileId, r.profileVersion);
    check(p, 'Native campaign profile unavailable'); const captured = copy(p); profile(captured);
    check(captured.id === r.profileId && captured.version === r.profileVersion && captured.sha256 === r.profileHash, 'Profile identity mismatch');
    const campaignId = this.host.newId(); id(campaignId);
    check(!project.revisions.some(revision => revision.document.authoredRecords.some(row => row.kind === kind && row.campaignId === campaignId)),
      'Campaign identity already exists in project history');
    const rev = project.revisions.at(-1)!; const startedMs = this.now();
    const binding: Pin = { profile: captured, projectRevision: rev.revision, revisionHash: rev.hash,
      inputHash: rev.document.input.hash, inputRevision: r.taskInputRevision, seed: r.seed, startedMs, deadlineMs: startedMs + r.wallTimeMs, maxStudies: r.maxStudies };
    pin(binding, project);
    return this.append(project, campaignId, 1, null, startedMs, 'create', { pin: binding as unknown as JsonRecord }, binding.deadlineMs);
  }
  async inspect(campaignId: string) {
    const project = this.project; const state = await this.read(campaignId, project);
    return copy({ campaignId, pin: state.pin, status: state.status, checkpoint: state.events.at(-1)!.seq,
      checkpointHash: state.events.at(-1)!.hash, committedRunCount: state.runs.size,
      candidateEvaluations: null, cpuTimeMs: null, scientificCoverage: null, dispatchSupported: false,
      elapsedWallMs: Math.max(0, this.now(state.events.at(-1)!.at) - state.pin.startedMs) });
  }
  async commit(campaignId: string, expectedCheckpoint: number, batchId: string, idempotencyKey: string, runId: string) {
    id(batchId); id(idempotencyKey); id(runId); integer(expectedCheckpoint, 1, 102);
    const project = this.project; const state = await this.read(campaignId, project);
    const requestHash = await this.hash({ projectId: project.id, campaignId, expectedCheckpoint, batchId, idempotencyKey, runId });
    const prior = state.batches.get(batchId);
    if (prior) {
      check(prior.data.requestHash === requestHash && prior.data.idempotencyKey === idempotencyKey, 'Conflicting batch identity');
      const saved = await this.session.appendAuthoredRecords(project.revision, []);
      return { event: prior, projectRevision: saved.state.project.revision, accepted: saved.accepted };
    }
    const last = state.events.at(-1)!;
    if (last.seq !== expectedCheckpoint) conflict('Campaign checkpoint changed');
    check(state.status === 'active' && !state.runs.has(runId) && state.runs.size < state.pin.maxStudies
      && ![...state.batches.values()].some(e => e.data.idempotencyKey === idempotencyKey), 'Campaign cannot commit this run');
    const at = this.now(last.at);
    check(at < state.pin.deadlineMs, 'Campaign deadline elapsed; transition to exhausted');
    const ref = boundReference(project, state.pin, batchId, idempotencyKey, requestHash, runId);
    return this.append(project, campaignId, last.seq + 1, last.hash, at, 'commit', ref as unknown as JsonRecord, state.pin.deadlineMs);
  }
  async transition(campaignId: string, expectedCheckpoint: number, action: 'pause' | 'interrupt' | 'resume' | 'finalize') {
    return this.#transition(campaignId, expectedCheckpoint, action);
  }
  /** Recover custody against a previously retained head. The digest is a consistency check, never execution authority. */
  async resumeCheckpoint(campaignId: string, expectedCheckpoint: number, checkpointHash: string) {
    sha(checkpointHash);
    return this.#transition(campaignId, expectedCheckpoint, 'resume', checkpointHash);
  }
  async #transition(campaignId: string, expectedCheckpoint: number, action: 'pause' | 'interrupt' | 'resume' | 'finalize', expectedHash?: string) {
    integer(expectedCheckpoint, 1, 102);
    const project = this.project; const state = await this.read(campaignId, project); const last = state.events.at(-1)!;
    if (last.seq !== expectedCheckpoint || (expectedHash !== undefined && last.hash !== expectedHash))
      conflict('Campaign checkpoint changed');
    check(['pause','interrupt','resume','finalize'].includes(action), 'Invalid campaign transition');
    check(action !== 'finalize', 'Finalization requires native scheduler quiescence proof and is unsupported');
    const at = this.now(last.at);
    let actual: Action = at >= state.pin.deadlineMs ? 'exhaust' : action;
    if (actual === 'resume') {
      const resolved = await this.host.resolveProfile(state.pin.profile.id, state.pin.profile.version);
      check(resolved && same(resolved, state.pin.profile), 'Campaign dependencies changed');
      // Recheck after asynchronous dependency resolution.
    }
    const commitAt = this.now(at);
    if (commitAt >= state.pin.deadlineMs) actual = 'exhaust';
    const preview: Event = { kind, projectId: project.id, campaignId, seq: last.seq + 1, previous: last.hash,
      at: commitAt, action: actual, data: {}, hash: '' };
    advance(state, preview, project);
    return this.append(project, campaignId, preview.seq, last.hash, commitAt, actual, {}, state.pin.deadlineMs);
  }
}
