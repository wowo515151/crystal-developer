import type * as DTO from '../packages/contracts/generated/dtos.js';
import * as validators from '../packages/contracts/generated/validators.mjs';
import { createWorkbenchSession, type WorkbenchSession } from '../apps/headless/src/workbench-session.ts';
import { createAutomation, installAutomation, AutomationFault, type InPageAutomation } from '../apps/headless/src/automation.ts';
import { AutomationLedger } from '../apps/headless/src/automation-state.ts';
import { inspectJson } from '../packages/contracts/src/json.ts';
import { canonicalJson } from '../packages/artifacts/src/store.ts';
import { limits } from '../apps/headless/src/automation-profile.mjs';
import type { WorkbenchBuildIdentity } from '../apps/headless/src/project-manifest.ts';
import reference from '../tests/contracts/r1-reference.ts?raw';

declare const __AUTOMATION_IDENTITY__: WorkbenchBuildIdentity;
const requestedMode = new URL(location.href).searchParams.get('mode');
if (requestedMode !== 'headless' && requestedMode !== 'standalone' && requestedMode !== 'monaco') throw new Error('FIXTURE_MODE');
const mode = requestedMode;
const simple = 'import type {StudyContext} from "@crystal/sdk";\nexport default async function main(ctx:StudyContext):Promise<void>{await ctx.output.json({name:"shared-output",value:{ok:true}});}\n';
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const hash = async (text: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(value => value.toString(16).padStart(2, '0')).join('');
let lastCheckpoint = 'NOT_STARTED';
let lastProtocolCode = 'UNCLASSIFIED';
const checkpointCounts: Record<string, number> = {};
function checkpoint(name: string, counts: Record<string, number> = {}): void {
  lastCheckpoint = name;
  for (const [key, value] of Object.entries(counts)) if (Number.isSafeInteger(value) && value >= 0) checkpointCounts[key] = value;
}
function assert(value: unknown, name: string): asserts value { checkpoint(name); if (!value) throw new Error(name); }
function record(value: unknown): value is DTO.JsonRecord { return validators.validateJsonRecord(value); }
let session: WorkbenchSession, api: InPageAutomation, remove: (() => void) | undefined;
let referenceRun: DTO.RunRecord, referenceRequest: DTO.SubmitRunRequest;
let researchPackageText: string | undefined;
let researchPackageValue: DTO.JsonRecord | undefined;
let researchPackageRunCount = 0;
let eventRunId: string | undefined;
async function rejected(work: () => Promise<unknown>, code: DTO.ProtocolError['code']): Promise<void> {
  let caught: unknown;
  try { await work(); } catch (error) { caught = error; }
  assert(caught instanceof AutomationFault && caught.code === code, 'EXPECTED_' + code);
}
async function ready(): Promise<void> {
  if (session) return;
  session = await createWorkbenchSession({ mode, profile: 'r1', r1: {
    baseURL: new URL('/crystal-developer/', location.href).href, identity: __AUTOMATION_IDENTITY__, allowLoopbackTestOrigin: true,
    project: { action: 'create', id: 'project:automation:' + mode + ':' + crypto.randomUUID(), title: 'Native shared automation fixture' },
  } });
  if (mode !== 'headless') {
    const editor = document.getElementById('editor'); assert(editor, 'EDITOR_CONTAINER');
    await session.bindEditor(editor);
  }
  remove = installAutomation(window, session);
  assert(window.crystalDeveloper, 'WINDOW_FACADE'); api = window.crystalDeveloper;
}
async function terminal(runId: string): Promise<DTO.RunRecord> {
  const deadline = performance.now() + 120000;
  while (performance.now() < deadline) {
    const run = await api.getRun({ runId });
    if (['succeeded', 'failed', 'cancelled', 'timed_out'].includes(run.state)) return run;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error('TERMINAL_DEADLINE');
}
async function replace(text: string): Promise<DTO.SourceSnapshot> {
  return api.setSource({ expectedRevision: (await api.getSource()).revision, source: text });
}
async function readJsonText(runId: string, artifactId: string): Promise<string> {
  let offset = 0, text = '';
  for (let part = 0; part < 2500; part++) {
    checkpoint('PROJECT_READ_CHUNK', { part, offset });
    const page = await api.readArtifact({ runId, artifactId, offset, limit: 1000 });
    const row = page.rows[0];
    assert(row?.format === 'json-text' && row.encoding === 'utf-16' && typeof row.text === 'string'
      && typeof row.nextOffset === 'number', 'JSON_CHUNK_FORMAT');
    text += row.text;
    if (!page.truncated) return text;
    assert(row.nextOffset > offset, 'JSON_CHUNK_PROGRESS'); offset = row.nextOffset;
  }
  throw new Error('JSON_CHUNK_BOUND');
}
async function readJson(runId: string, artifactId: string): Promise<unknown> { return JSON.parse(await readJsonText(runId, artifactId)); }
async function writePackageChunks(handle: string, text: string): Promise<DTO.WriteImportChunkResult> {
  let latest: DTO.WriteImportChunkResult | undefined;
  for (let offsetUTF16 = 0; offsetUTF16 < text.length; offsetUTF16 += 65_536) {
    const part = text.slice(offsetUTF16, offsetUTF16 + 65_536);
    latest = await api.writeImportChunk({ handle, offsetUTF16, text: part });
    assert(latest.nextOffsetUTF16 === offsetUTF16 + part.length, 'PACKAGE_CHUNK_OFFSET');
  }
  assert(latest, 'PACKAGE_HAS_CHUNKS');
  return latest;
}
function r1ProjectOptions(action: 'create' | 'open', id: string) {
  return { baseURL: new URL('/crystal-developer/', location.href).href, identity: __AUTOMATION_IDENTITY__, allowLoopbackTestOrigin: true,
    project: action === 'create' ? { action, id, title: 'Automation staging isolation fixture' } : { action, id } };
}
async function assertProjectNotFound(id: string): Promise<void> {
  let opened: WorkbenchSession | undefined, error: unknown;
  try { opened = await createWorkbenchSession({ mode: 'headless', profile: 'r1', r1: r1ProjectOptions('open', id) }); }
  catch (caught) { error = caught; }
  if (opened) { await opened.dispose(); assert(false, 'REJECTED_PACKAGE_WROTE_PROJECT'); }
  assert(Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'NOT_FOUND'), 'REJECTED_PACKAGE_WROTE_PROJECT');
}
const cases: Record<string, () => Promise<DTO.JsonRecord>> = {
  async discovery() {
    await ready();
    const capabilities = await api.getCapabilities();
    const packageMethods = ['exportResearchPackage', 'stageImport', 'writeImportChunk', 'importResearchPackage', 'readImportArchive'];
    const methods = capabilities.methods;
    assert(Array.isArray(methods) && methods.length === 25 && capabilities.profileVersion === 'crystal-in-page-r1/1.2.0'
      && packageMethods.every(name => methods.includes(name)) && capabilities.r2 === 'unavailable', 'CAPABILITIES');
    const docs = await api.getApiReference({ section: 'host' });
    const documented = docs.methods;
    assert(Array.isArray(documented) && packageMethods.every(name => documented.some(method => record(method) && method.name === name)), 'HOST_DOCUMENTATION');
    const source = await api.getSource(), input = await api.getInputs();
    assert(source.hash === await hash(source.source) && input.hash === await hash(JSON.stringify(input.inputs)), 'SNAPSHOT_HASHES');
    return { methods: methods.length, sourceHash: source.hash, inputHash: input.hash };
  },
  async sourceCas() {
    const before = await api.getSource();
    const results = await Promise.allSettled([
      api.setSource({ expectedRevision: before.revision, source: simple + '// a\n' }),
      api.setSource({ expectedRevision: before.revision, source: simple + '// b\n' }),
    ]);
    assert(results.filter(item => item.status === 'fulfilled').length === 1, 'ONE_SOURCE_CAS');
    const lost = results.find(item => item.status === 'rejected');
    assert(lost?.status === 'rejected' && lost.reason instanceof AutomationFault && lost.reason.code === 'REVISION_CONFLICT', 'SOURCE_CAS_CONFLICT');
    const current = await api.getSource();
    const delayed = api.setSource({ expectedRevision: current.revision, source: simple + '// delayed API\n' });
    session.setSource(simple + '// newer human edit\n');
    await rejected(() => delayed, 'REVISION_CONFLICT');
    assert((await api.getSource()).source === simple + '// newer human edit\n', 'HUMAN_EDIT_RETAINED');
    assert(session.latestResult === undefined, 'SOURCE_CAS_DID_NOT_RUN');
    return { sourceRevision: session.snapshot.revision, executed: false };
  },
  async inputCas() {
    const before = await api.getInputs();
    await rejected(() => api.setInputs({ expectedRevision: before.revision, inputs: { wrong: true } }), 'VALIDATION_FAILED');
    const bad = clone(before.inputs);
    assert(record(bad.costScenarios) && record(bad.costScenarios.baseline), 'SCENARIO_SHAPE');
    bad.costScenarios.baseline.currency = 'not-a-currency';
    await rejected(() => api.setInputs({ expectedRevision: before.revision, inputs: bad }), 'VALIDATION_FAILED');
    const results = await Promise.allSettled([
      api.setInputs({ expectedRevision: before.revision, inputs: before.inputs }),
      api.setInputs({ expectedRevision: before.revision, inputs: before.inputs }),
    ]);
    assert(results.filter(item => item.status === 'fulfilled').length === 1, 'ONE_INPUT_CAS');
    const current = await api.getInputs();
    assert(current.revision === before.revision + 1 && current.hash === await hash(JSON.stringify(current.inputs)), 'EXACT_INPUT_HASH');
    assert(session.snapshot.inputRevision === current.revision && session.snapshot.inputHash === current.hash, 'UI_INPUT_MARKERS');
    assert(session.latestResult === undefined, 'INPUT_CAS_DID_NOT_RUN');
    return { inputRevision: current.revision, inputHash: current.hash, executed: false };
  },
  async exactValidation() {
    const source = await replace(reference), input = await api.getInputs();
    const result = await api.validate({ sourceRevision: source.revision, inputRevision: input.revision });
    assert(result.accepted === true && result.executed === false && result.sourceHash === source.hash, 'EXACT_VALIDATION');
    assert(session.latestResult === undefined && session.snapshot.artifacts.length === 0, 'VALIDATION_HAS_NO_RUN');
    await rejected(() => api.validate({ sourceRevision: source.revision - 1, inputRevision: input.revision }), 'REVISION_CONFLICT');
    return { accepted: true, executed: false, sourceHash: source.hash };
  },
  async duplicateReference() {
    const source = await api.getSource(), input = await api.getInputs();
    referenceRequest = { sourceRevision: source.revision, inputRevision: input.revision, idempotencyKey: 'exact-reference', mode: 'headless' };
    const [first, second] = await Promise.all([api.submitRun(referenceRequest), api.submitRun(referenceRequest)]);
    assert(first.runId === second.runId && first.sourceHash === await hash(reference), 'SAME_IMMUTABLE_RUN');
    assert(first.state !== 'succeeded', 'PROMPT_SUBMIT');
    await replace(simple + '// editor changes after submission\n');
    await rejected(async () => api.validate({ sourceRevision: (await api.getSource()).revision,
      inputRevision: input.revision }), 'RESOURCE_LIMIT');
    const retry = await api.submitRun(referenceRequest);
    assert(retry.runId === first.runId, 'OLD_REVISION_RETRY');
    await rejected(() => api.submitRun({ ...referenceRequest, mode: 'visual' }), 'IDEMPOTENCY_CONFLICT');
    await rejected(() => api.submitRun({ ...referenceRequest, campaignId: 'campaign:unavailable' }), 'IDEMPOTENCY_CONFLICT');
    referenceRun = await terminal(first.runId);
    assert(referenceRun.state === 'succeeded', 'REFERENCE_SUCCEEDED');
    assert(session.latestResult?.run.runId === first.runId, 'ACTUAL_SHARED_CONTROLLER');
    const table = referenceRun.artifacts.find(item => item.name === 'evaluations'); assert(table, 'NAMED_EVALUATIONS');
    const page = await api.readArtifact({ runId: first.runId, artifactId: table.id, offset: 0, limit: 10 });
    const rows = page.rows.filter(validators.validateEvaluationRow);
    assert(rows.length === 2 && rows.every(row => row.properties.zt.status === 'known'), 'NATIVE_REFERENCE_ROWS');
    assert(rows.map(row => row.cost.perKgAccepted.status === 'known' ? row.cost.perKgAccepted.value : '?').sort().join(',') === '35,40', 'EXACT_NATIVE_MONEY');
    const values = rows.map(row => row.properties.zt.status === 'known' ? row.properties.zt.value : NaN).sort();
    assert(Math.abs(values[0] - 0.81) <= 1e-12 && Math.abs(values[1] - 1) <= 1e-12, 'NATIVE_PHYSICAL_TOLERANCE');
    assert(session.snapshot.source === simple + '// editor changes after submission\n', 'RUN_DID_NOT_OVERWRITE_EDIT');
    return { runId: first.runId, sourceHash: first.sourceHash, inputHash: first.inputHash, artifacts: referenceRun.artifacts.length, rows: rows.length };
  },
  async preservedArtifactsAndErrors() {
    const artifact = referenceRun.artifacts.find(item => item.name === 'study-summary'); assert(artifact, 'SUMMARY_RETAINED');
    const listed = await api.listArtifacts({ runId: referenceRun.runId });
    assert(Array.isArray(listed.artifacts) && listed.artifacts.length === referenceRun.artifacts.length, 'OLD_RUN_ARTIFACT_LIST');
    const page = await api.readArtifact({ runId: referenceRun.runId, artifactId: artifact.id, offset: 0, limit: 1 });
    assert(page.rows.length === 1, 'OLD_RUN_ARTIFACT_READ');
    await rejected(() => api.getRun({ runId: 'run:missing' }), 'RUN_NOT_FOUND');
    await rejected(() => api.readArtifact({ runId: referenceRun.runId, artifactId: 'artifact:missing', offset: 0, limit: 1 }), 'ARTIFACT_NOT_FOUND');
    const malformed = await api.dispatch({ protocolVersion: 1, requestId: 'bad:1', method: 'setSource', arguments: { source: 'inert' } });
    assert(!malformed.ok && malformed.error?.code === 'VALIDATION_FAILED', 'PER_METHOD_SCHEMA');
    assert(malformed.method === 'setSource' && record(malformed.error?.details)
      && malformed.error.details.method === 'setSource' && malformed.error.details.requestId === 'bad:1'
      && malformed.error.details.fieldPath === '/arguments/expectedRevision', 'METHOD_REQUEST_AND_JSON_FIELD_PATH');
    const future = await api.dispatch({ protocolVersion: 1, requestId: 'future:1', method: 'createCampaign', arguments: {} });
    assert(!future.ok && future.error?.code === 'UNAVAILABLE', 'R2_UNAVAILABLE');
    let getterReads = 0;
    const accessor = await api.dispatch({ protocolVersion: 1, requestId: 'getter:1', method: 'getInputs',
      get arguments() { getterReads++; return {}; } });
    assert(!accessor.ok && accessor.error?.code === 'SERIALIZATION_INVALID' && getterReads === 0, 'NO_ACCESSOR_EXECUTION');
    const inert = createAutomation({ automation: async () => { throw new Error('WITHHELD_PROGRAM_BODY'); } });
    const failure = await inert.dispatch({ protocolVersion: 1, requestId: 'safe:1', method: 'getCapabilities', arguments: {} });
    assert(!JSON.stringify(failure).includes('WITHHELD_PROGRAM_BODY'), 'ERROR_BODY_WITHHELD');
    return { artifacts: referenceRun.artifacts.length, errorProjection: true, r2Unavailable: true };
  },
  async eventCursor() {
    const source = await replace('import type {StudyContext} from "@crystal/sdk";\nexport default async function main(ctx:StudyContext):Promise<void>{for(let i=0;i<300;i++)await ctx.log({level:"info",message:"bounded-event"});}\n');
    const input = await api.getInputs();
    const submitted = await api.submitRun({ sourceRevision: source.revision, inputRevision: input.revision, idempotencyKey: 'event-ring', mode: 'headless' });
    const run = await terminal(submitted.runId); assert(run.state === 'succeeded', 'EVENT_RUN_SUCCEEDED');
    eventRunId = run.runId;
    const page = await api.readEvents({ runId: run.runId, after: 0, limit: 20 });
    assert(page.gap === true && page.truncated === true && Array.isArray(page.events), 'EVENT_GAP_AND_TRUNCATION');
    assert(page.events.length <= 20 && validators.validateRunEvent(page.events[0]) && page.events[0].type === 'gap', 'EXPLICIT_GAP_EVENT');
    assert(typeof page.nextAfter === 'number', 'EVENT_CURSOR');
    const nextAfter = page.nextAfter;
    const next = await api.readEvents({ runId: run.runId, after: nextAfter, limit: 20 });
    assert(Array.isArray(next.events) && next.events.every(item => validators.validateRunEvent(item) && item.sequence > nextAfter), 'CURSOR_NO_DUPLICATES');
    return { retained: page.retained, latestSequence: page.latestSequence, gap: true };
  },
  async cancelAndRecover() {
    const source = await replace('import type {StudyContext} from "@crystal/sdk";\nexport default async function main(ctx:StudyContext):Promise<void>{while(true){}}\n');
    const input = await api.getInputs();
    const submitted = await api.submitRun({ sourceRevision: source.revision, inputRevision: input.revision, idempotencyKey: 'cancel-me', mode: 'headless' });
    await Promise.all([api.cancelRun({ runId: submitted.runId }), api.cancelRun({ runId: submitted.runId })]);
    const cancelled = await terminal(submitted.runId); assert(cancelled.state === 'cancelled', 'IDEMPOTENT_CANCEL');
    await replace(simple); await session.run();
    assert(session.snapshot.runId && (await api.getRun({ runId: session.snapshot.runId })).state === 'succeeded', 'RECOVER_SHARED_UI_RUN');
    return { cancelled: true, recovered: true };
  },
  async rejectedPreparationRecovery() {
    checkpoint('PREPARATION_REJECTION_CAPTURE');
    const source = await api.getSource(), input = await api.getInputs();
    const previous = session.latestResult?.run.runId;
    const original = crypto.subtle.digest;
    try {
      crypto.subtle.digest = async () => { throw new Error('WITHHELD_HASH_FAILURE'); };
      checkpoint('PREPARATION_HASH_REJECTION');
      await rejected(() => api.submitRun({ sourceRevision: source.revision, inputRevision: input.revision,
        idempotencyKey: 'rejected-preparation', mode: 'headless' }), 'INTERNAL_ERROR');
    } finally { crypto.subtle.digest = original; }
    const rejectedSnapshot = session.snapshot;
    assert(!rejectedSnapshot.busy && rejectedSnapshot.state === 'failed', 'PREPARATION_UI_SETTLED');
    assert(session.latestResult?.run.runId === previous, 'PREPARATION_DID_NOT_START_SCIENCE');
    checkpoint('PREPARATION_RECOVERY_RUN');
    await session.run();
    assert(session.snapshot.state === 'succeeded' && session.latestResult?.run.runId !== previous, 'PREPARATION_RECOVERED');
    return { recovered: true, errorProjection: true };
  },
  async projectExportImport() {
    checkpoint('PROJECT_EXPORT_PREFLIGHT');
    const exported = await session.exportProject();
    const stats = inspectJson(JSON.parse(exported), { maxBytes: 8 * 1024 * 1024, maxNodes: 1000000, maxDepth: 64 });
    checkpoint('PROJECT_EXPORT_BOUNDED_COUNTS', { projectBytes: new TextEncoder().encode(exported).length,
      projectNodes: stats.nodes, projectDepth: stats.depth });
    checkpoint('PROJECT_STAGE_EXPORT');
    const staged = await api.exportProject();
    checkpoint('PROJECT_STAGE_RETURNED', { stagedBytes: staged.bytes });
    const envelope = await readJson(staged.runId, staged.id);
    assert(record(envelope) && envelope.format === 'crystal-project-text' && envelope.version === 1
      && envelope.encoding === 'utf-8' && typeof envelope.text === 'string' && typeof envelope.sha256 === 'string', 'STAGED_PROJECT_ENVELOPE');
    assert(envelope.text === exported && envelope.sha256 === await hash(exported)
      && envelope.bytes === new TextEncoder().encode(exported).length, 'EXACT_PORTABLE_TEXT_AND_HASH');
    const portable: unknown = JSON.parse(envelope.text); assert(record(portable), 'STAGED_PROJECT_VALUE');
    checkpoint('PROJECT_CURRENT_SNAPSHOTS');
    const before = await api.getSource(), input = await api.getInputs(), runId = session.snapshot.runId;
    checkpoint('PROJECT_IMPORT_NATIVE');
    const imported = await api.importProject({ data: envelope });
    assert(imported.executed === false && imported.activeProjectUnchanged === true, 'INERT_PROJECT_IMPORT');
    assert((await api.getSource()).hash === before.hash && (await api.getInputs()).hash === input.hash && session.snapshot.runId === runId, 'IMPORT_PRESERVES_ACTIVE_EDITS');
    assert(Array.isArray(portable.runs) && portable.runs.length >= 3, 'ACTUAL_PROJECT_RUN_HISTORY');
    assert(Array.isArray(portable.revisions), 'ACTUAL_PROJECT_REVISION_HISTORY');
    const runHashes: string[] = [], runInputHashes: string[] = [], revisionHashes: string[] = [], inputHashes: string[] = [];
    for (const run of portable.runs) {
      assert(record(run) && typeof run.hash === 'string' && record(run.input) && typeof run.input.hash === 'string', 'ORIGINAL_RUN_HASHES');
      runHashes.push(run.hash); runInputHashes.push(run.input.hash);
    }
    for (const revision of portable.revisions) {
      assert(record(revision) && typeof revision.hash === 'string' && record(revision.document)
        && record(revision.document.input) && typeof revision.document.input.hash === 'string', 'ORIGINAL_REVISION_HASHES');
      revisionHashes.push(revision.hash); inputHashes.push(revision.document.input.hash);
    }
    assert(imported.transferSHA256 === envelope.sha256 && imported.transferBytes === envelope.bytes
      && JSON.stringify(imported.runHashes) === JSON.stringify(runHashes)
      && JSON.stringify(imported.runInputHashes) === JSON.stringify(runInputHashes)
      && JSON.stringify(imported.revisionHashes) === JSON.stringify(revisionHashes)
      && JSON.stringify(imported.inputHashes) === JSON.stringify(inputHashes), 'ROUND_TRIP_ORIGINAL_HISTORY_HASHES');
    const latest = portable.runs.at(-1);
    assert(record(latest) && record(latest.input) && latest.input.hash === input.hash
      && latest.input.revision === input.revision, 'UPDATED_INPUT_CAPTURE_PERSISTED');
    checkpoint('PROJECT_REJECT_CORRUPT_TRANSPORT');
    await rejected(() => api.importProject({ data: { ...envelope, sha256: '0'.repeat(64) } }), 'VALIDATION_FAILED');
    await rejected(() => api.importProject({ data: { ...envelope, bytes: Number(envelope.bytes) + 1 } }), 'VALIDATION_FAILED');
    await rejected(() => api.importProject({ data: { ...envelope, unsupported: true } }), 'VALIDATION_FAILED');
    checkpoint('PROJECT_REJECT_CORRUPT_HISTORY');
    const damaged = clone(portable);
    assert(Array.isArray(damaged.runs) && record(damaged.runs[0]), 'DAMAGE_HISTORY_FIXTURE');
    damaged.runs[0].hash = '0'.repeat(64);
    const damagedText = JSON.stringify(damaged);
    const damagedEnvelope = { format: 'crystal-project-text', version: 1, encoding: 'utf-8', text: damagedText,
      sha256: await hash(damagedText), bytes: new TextEncoder().encode(damagedText).length };
    await rejected(() => api.importProject({ data: damagedEnvelope }), 'VALIDATION_FAILED');
    checkpoint('PROJECT_DIRECT_ORIGINAL_OBJECT_COMPATIBILITY');
    const direct = await api.importProject({ data: portable });
    assert(direct.executed === false && JSON.stringify(direct.runHashes) === JSON.stringify(runHashes), 'DIRECT_ORIGINAL_OBJECT_IMPORT');
    return { artifactHash: staged.hash, transferHash: envelope.sha256, importedInert: true, retainedRuns: portable.runs.length };
  },
  async researchPackageExport() {
    checkpoint('RESEARCH_PACKAGE_EXPORT');
    const activeSource = await api.getSource(), activeInput = await api.getInputs(), activeRunId = session.snapshot.runId;
    const staged = await api.exportResearchPackage({});
    assert(staged.status === 'complete' && staged.bytes <= limits.stagedExportBytes, 'RESEARCH_PACKAGE_ARTIFACT_BOUNDED');
    const text = await readJsonText(staged.runId, staged.id), value: unknown = JSON.parse(text);
    assert(record(value) && value.format === 'crystal-research-package' && value.packageVersion === 1
      && record(value.integrity) && typeof value.integrity.sha256 === 'string' && /^[a-f0-9]{64}$/.test(value.integrity.sha256), 'RESEARCH_PACKAGE_SHAPE');
    const transferBytes = new TextEncoder().encode(text).length, transferHash = await hash(text);
    // ArtifactSummary.hash binds the full native payload, including source and
    // provenance. The transfer hash binds only the JSON value read in chunks.
    assert(transferBytes <= 2 * 1024 * 1024 && transferBytes === staged.bytes, 'RESEARCH_PACKAGE_TRANSFER_BOUNDS');
    const entries = value.entries;
    assert(Array.isArray(entries) && entries.length > 0 && entries.some(item => record(item) && item.id === 'entry:native-project'
      && item.availability === 'included' && typeof item.data === 'string'), 'RESEARCH_PACKAGE_NATIVE_PROJECT_INCLUDED');
    const nativeEntry = entries.find(item => record(item) && item.id === 'entry:native-project');
    assert(record(nativeEntry) && typeof nativeEntry.data === 'string', 'NATIVE_PROJECT_TEXT');
    const native: unknown = JSON.parse(nativeEntry.data);
    assert(record(native) && Array.isArray(native.runs) && Array.isArray(native.revisions)
      && native.runs.length >= 3 && native.revisions.length >= 1, 'RESEARCH_PACKAGE_NATIVE_HISTORY');
    assert(record(value.completeness) && Array.isArray(value.completeness.reasons)
      && record(value.replayCompatibility) && Array.isArray(value.replayCompatibility.blockers), 'RESEARCH_PACKAGE_COMPLETENESS_SHAPE');
    const completenessReasons = value.completeness.reasons as unknown[], blockers = value.replayCompatibility.blockers as unknown[];
    const declarationEntry = entries.find(item => record(item) && item.id === 'entry:dependency-declarations');
    assert(record(declarationEntry) && typeof declarationEntry.data === 'string', 'RESEARCH_DEPENDENCY_DECLARATION');
    const declarations: unknown = JSON.parse(declarationEntry.data);
    assert(record(declarations) && declarations.runtime === null && declarations.rightsAssessment === 'unresolved'
      && declarations.dependencyInventory !== 'complete', 'RESEARCH_RUNTIME_AND_RIGHTS_UNASSESSED');
    assert(value.completeness.state !== 'complete' && value.replayCompatibility.state === 'requires-dependencies'
      && blockers.includes('RUNTIME_NOT_PINNED') && blockers.includes('LICENSE_INVENTORY_MISSING')
      && completenessReasons.includes('RIGHTS_NOT_ASSESSED'), 'RESEARCH_PACKAGE_NOT_QUALIFIED');

    const expectedSummary = referenceRun.artifacts.find(item => item.name === 'study-summary');
    assert(expectedSummary && expectedSummary.runId === referenceRun.runId, 'RETAINED_ARTIFACT_SUMMARY');
    const expectedValueText = await readJsonText(expectedSummary.runId, expectedSummary.id);
    const expectedValue: unknown = JSON.parse(expectedValueText);
    assert(canonicalJson(expectedValue) === expectedValueText
      && new TextEncoder().encode(expectedValueText).length === expectedSummary.bytes, 'RETAINED_ARTIFACT_VALUE_BYTES');
    const nativeRuns = native.runs as unknown[];
    const runIndex = nativeRuns.findIndex(item => record(item) && item.runId === expectedSummary.runId);
    assert(runIndex >= 0 && record(nativeRuns[runIndex]), 'RETAINED_ARTIFACT_NATIVE_BINDING');
    const nativeRun = nativeRuns[runIndex];
    assert(record(nativeRun) && Array.isArray(nativeRun.artifacts) && record(nativeRun.source), 'RETAINED_ARTIFACT_NATIVE_BINDING');
    const runArtifacts = nativeRun.artifacts as unknown[];
    const artifactIndex = runArtifacts.findIndex(item => record(item) && item.id === expectedSummary.id);
    assert(artifactIndex >= 0, 'RETAINED_ARTIFACT_ORDER');
    const artifactPath = `artifacts/run-${runIndex}/artifact-${artifactIndex}.json`;
    const retainedEntry = entries.find(item => record(item) && item.kind === 'artifact-data' && item.path === artifactPath);
    assert(record(retainedEntry) && retainedEntry.availability === 'included' && typeof retainedEntry.data === 'string', 'RETAINED_ARTIFACT_BODY_INCLUDED');
    const retainedPayload: unknown = JSON.parse(retainedEntry.data);
    assert(record(retainedPayload) && record(retainedPayload.summary) && record(retainedPayload.source)
      && record(retainedPayload.provenance) && retainedPayload.format === 'json' && retainedPayload.kind === expectedSummary.kind,
    'RETAINED_ARTIFACT_ENVELOPE');
    const capturedSummary = retainedPayload.summary;
    assert(capturedSummary.id === expectedSummary.id && capturedSummary.runId === expectedSummary.runId
      && capturedSummary.hash === expectedSummary.hash && capturedSummary.bytes === expectedSummary.bytes
      && canonicalJson(retainedPayload.source) === canonicalJson(nativeRun.source)
      && canonicalJson(retainedPayload.value) === expectedValueText, 'RETAINED_ARTIFACT_SUMMARY_AND_VALUE_PRESERVED');
    const payloadForHash = { format: retainedPayload.format, kind: retainedPayload.kind, rowType: retainedPayload.rowType,
      source: retainedPayload.source, provenance: retainedPayload.provenance, value: retainedPayload.value };
    assert(await hash(canonicalJson(payloadForHash)) === expectedSummary.hash
      && new TextEncoder().encode(canonicalJson(retainedPayload.value)).length === expectedSummary.bytes
      && typeof retainedPayload.durability === 'string' && ['memory', 'indexeddb'].includes(retainedPayload.durability),
    'RETAINED_ARTIFACT_PAYLOAD_HASH_AND_VALUE_BYTES');

    assert(eventRunId, 'RETAINED_EVENT_RUN');
    const expectedEventPage = await api.readEvents({ runId: eventRunId, after: 0, limit: limits.eventsPerRun });
    const eventEntry = entries.find(item => record(item) && item.id === 'entry:events');
    assert(record(eventEntry) && eventEntry.availability === 'included' && typeof eventEntry.data === 'string', 'RETAINED_EVENT_DATA_INCLUDED');
    const eventRows: unknown = JSON.parse(eventEntry.data);
    assert(Array.isArray(eventRows), 'RETAINED_EVENT_ROWS');
    const eventRow = eventRows.find(item => record(item) && item.runId === eventRunId);
    assert(record(eventRow) && eventRow.status === 'retained' && record(eventRow.events)
      && eventRow.events.scope === 'retained-live-session-ring' && typeof eventRow.events.history === 'string'
      && Array.isArray(eventRow.events.pages) && eventRow.events.pages.length > 0, 'RETAINED_EVENT_PAGE_SHAPE');
    const capturedEventPages = eventRow.events.pages as unknown[];
    assert(Array.isArray(expectedEventPage.events) && canonicalJson(capturedEventPages[0]) === canonicalJson(expectedEventPage)
      && expectedEventPage.gap === true && expectedEventPage.truncated === true
      && (expectedEventPage.events as unknown[]).some(item => record(item) && item.type === 'gap'), 'RETAINED_EVENT_GAP_AND_CURSOR_PRESERVED');
    assert(completenessReasons.includes('NATIVE_EVENT_HISTORY_PARTIAL_SCOPE')
      && completenessReasons.includes('NATIVE_EVENT_HISTORY_GAP'), 'RESEARCH_EVENT_HISTORY_LIMITATIONS_EXPLICIT');
    const coverageEntry = entries.find(item => record(item) && item.id === 'entry:retained-evidence-coverage');
    assert(record(coverageEntry) && coverageEntry.availability === 'included' && typeof coverageEntry.data === 'string', 'RETAINED_EVIDENCE_COVERAGE_ENTRY');
    const coverage: unknown = JSON.parse(coverageEntry.data);
    assert(record(coverage) && coverage.boundedCapture === true && coverage.eventBudgetBytes === 524_288
      && coverage.artifactBudgetBytes === 524_288 && Number.isSafeInteger(coverage.eventBytes)
      && Number.isSafeInteger(coverage.artifactBytes) && Number(coverage.eventBytes) <= 524_288
      && Number(coverage.artifactBytes) <= 524_288 && Array.isArray(coverage.runs), 'RETAINED_EVIDENCE_BUDGETS');
    const artifactCoverage = (coverage.runs as unknown[]).filter(item => record(item) && item.status === 'unavailable');
    if (artifactCoverage.length) assert(completenessReasons.some(reason => typeof reason === 'string'
      && (reason.startsWith('ARTIFACT_CAPTURE_') || reason === 'ARTIFACT_PAYLOADS_NOT_ACCESSIBLE')), 'ARTIFACT_OMISSION_EXPLICIT');
    assert((await api.getSource()).hash === activeSource.hash && (await api.getInputs()).hash === activeInput.hash
      && session.snapshot.runId === activeRunId, 'PACKAGE_EXPORT_DID_NOT_CHANGE_ACTIVE_SESSION');
    researchPackageText = text; researchPackageValue = value; researchPackageRunCount = native.runs.length;
    const retainedPayloads = entries.filter(item => record(item) && item.kind === 'artifact-data' && item.availability === 'included').length;
    const unavailablePayloads = entries.filter(item => record(item) && item.kind === 'artifact-data' && item.availability === 'unavailable').length;
    return { artifactHash: staged.hash, transferHash, transferBytes, packageEntries: entries.length,
      retainedRuns: native.runs.length, packageExported: true, retainedPayloads, unavailablePayloads, payloadHash: expectedSummary.hash,
      payloadValueBytes: expectedSummary.bytes, retainedEventPages: eventRow.events.pages.length, eventGap: true,
      historicalEventsPartial: true, rightsUnresolved: true, runtimeBlocked: true, replayBlocked: true };
  },
  async researchPackageImport() {
    assert(researchPackageText && researchPackageValue, 'RESEARCH_PACKAGE_EXPORT_PRECEDES_IMPORT');
    const packageEntries = researchPackageValue.entries;
    assert(Array.isArray(packageEntries), 'RESEARCH_PACKAGE_ENTRIES');
    const beforeSource = await api.getSource(), beforeInput = await api.getInputs(), beforeRun = session.snapshot.runId;
    await rejected(() => api.readImportArchive({ offsetUTF16: 0, limitUTF16: 16 }), 'UNAVAILABLE');
    const archiveText = ` \n${researchPackageText}\n `;
    const transferHash = await hash(archiveText), transferBytes = new TextEncoder().encode(archiveText).length;
    const newProjectId = 'project:research-import:' + mode + ':' + crypto.randomUUID();
    const staged = await api.stageImport({ format: 'crystal-research-package', version: 1, bytes: transferBytes, sha256: transferHash });
    assert(staged.nextOffsetUTF16 === 0 && staged.receivedBytes === 0 && staged.maxChunkUTF16 === 65_536, 'RESEARCH_IMPORT_STAGE_START');
    let isolated: WorkbenchSession | undefined;
    try {
      isolated = await createWorkbenchSession({ mode: 'headless', profile: 'r1', r1: r1ProjectOptions('create', 'project:import-isolation:' + crypto.randomUUID()) });
      const isolatedApi = createAutomation(isolated);
      await rejected(() => isolatedApi.writeImportChunk({ handle: staged.handle, offsetUTF16: 0, text: archiveText.slice(0, 1) }), 'HANDLE_INVALID');
    } finally { await isolated?.dispose(); }
    const completed = await writePackageChunks(staged.handle, archiveText);
    assert(completed.receivedBytes === transferBytes && completed.complete === true, 'RESEARCH_IMPORT_STAGE_COMPLETE');
    const imported = await api.importResearchPackage({ handle: staged.handle, newProjectId });
    assert(imported.projectId === newProjectId && imported.imported === true && imported.executed === false
      && imported.activeProjectUnchanged === true && imported.replayPerformed === false
      && imported.scientificQualification === 'not-assessed', 'RESEARCH_IMPORT_INERT_RESULT');
    assert(imported.transferSHA256 === transferHash && imported.transferBytes === transferBytes
      && imported.missingDependencyCount > 0 && imported.replayBlockers.length > 0, 'RESEARCH_IMPORT_BLOCKERS_AND_IDENTITY');
    assert(imported.replayBlockers.includes('RUNTIME_NOT_PINNED') && imported.replayBlockers.includes('LICENSE_INVENTORY_MISSING')
      && imported.replayBlockers.includes('PACKAGE_CONTENT_INCOMPLETE'), 'RESEARCH_IMPORT_BLOCKERS_PRESERVED');
    assert((await api.getSource()).hash === beforeSource.hash && (await api.getInputs()).hash === beforeInput.hash
      && session.snapshot.runId === beforeRun, 'RESEARCH_IMPORT_LEFT_ACTIVE_SESSION_UNCHANGED');
    assert(typeof imported.unsaved === 'boolean' && (imported.warning === null || typeof imported.warning === 'string'), 'RESEARCH_IMPORT_STORAGE_STATUS');
    let nativeHistoryVerified = false, archiveReadVerified = false, archiveWrongHashRejected = false;
    let archiveBytes = 0, archiveChunks = 0, archiveHash: string | undefined;
    if (!imported.unsaved && imported.durability === 'indexeddb') {
      let reopened: WorkbenchSession | undefined;
      try {
        reopened = await createWorkbenchSession({ mode: 'headless', profile: 'r1', r1: r1ProjectOptions('open', newProjectId) });
        assert(reopened.snapshot.project?.id === newProjectId, 'IMPORTED_PROJECT_REOPENED');
        const restored: unknown = JSON.parse(await reopened.exportProject());
        const entry = packageEntries.find(item => record(item) && item.id === 'entry:native-project');
        assert(record(entry) && typeof entry.data === 'string', 'IMPORTED_NATIVE_SOURCE_TEXT');
        const original: unknown = JSON.parse(entry.data);
        assert(record(restored) && record(original), 'IMPORTED_NATIVE_HISTORY_SHAPE');
        const restoredRuns = restored.runs, originalRuns = original.runs,
          restoredRevisions = restored.revisions, originalRevisions = original.revisions;
        assert(Array.isArray(restoredRuns) && Array.isArray(originalRuns) && Array.isArray(restoredRevisions) && Array.isArray(originalRevisions), 'IMPORTED_NATIVE_HISTORY_SHAPE');
        assert(JSON.stringify(restoredRuns.map(row => record(row) ? row.hash : null)) === JSON.stringify(originalRuns.map(row => record(row) ? row.hash : null))
          && JSON.stringify(restoredRevisions.map(row => record(row) ? row.hash : null)) === JSON.stringify(originalRevisions.map(row => record(row) ? row.hash : null)),
        'IMPORTED_NATIVE_HISTORY_HASHES');
        assert(reopened.snapshot.project?.durability === 'indexeddb' && reopened.snapshot.project.unsaved === false,
          'IMPORTED_ARCHIVE_REQUIRES_DURABLE_NATIVE_PROJECT');
        const reopenedApi = createAutomation(reopened);
        let archiveTextRead = '', archiveOffset = 0, archiveMetadata: DTO.ReadImportArchiveResult | undefined;
        for (;;) {
          assert(archiveChunks < 1000, 'IMPORTED_ARCHIVE_CHUNK_LIMIT');
          const chunk = await reopenedApi.readImportArchive({ offsetUTF16: archiveOffset,
            limitUTF16: 8192, expectedSHA256: transferHash });
          archiveChunks++;
          archiveMetadata ??= chunk;
          assert(chunk.projectId === newProjectId && chunk.packageId === researchPackageValue.packageId
            && chunk.sha256 === transferHash && chunk.bytes === transferBytes
            && chunk.totalUTF16 === archiveText.length && chunk.offsetUTF16 === archiveOffset
            && chunk.trust === 'inert-user-data' && chunk.complete === (chunk.nextOffsetUTF16 === chunk.totalUTF16),
          'IMPORTED_ARCHIVE_BINDING_AND_TRUST');
          archiveTextRead += chunk.text;
          assert(chunk.nextOffsetUTF16 === archiveOffset + chunk.text.length, 'IMPORTED_ARCHIVE_CHUNK_OFFSET');
          archiveOffset = chunk.nextOffsetUTF16;
          if (chunk.complete) break;
          assert(chunk.text.length > 0, 'IMPORTED_ARCHIVE_CHUNK_PROGRESS');
        }
        assert(archiveMetadata?.packageId === researchPackageValue.packageId && archiveTextRead === archiveText
          && await hash(archiveTextRead) === transferHash
          && new TextEncoder().encode(archiveTextRead).length === transferBytes, 'IMPORTED_ARCHIVE_EXACT_RAW_TEXT');
        await rejected(() => reopenedApi.readImportArchive({ offsetUTF16: 0, limitUTF16: 16,
          expectedSHA256: '0'.repeat(64) }), 'REVISION_CONFLICT');
        archiveBytes = new TextEncoder().encode(archiveTextRead).length;
        archiveHash = await hash(archiveTextRead);
        archiveReadVerified = archiveHash === transferHash;
        archiveWrongHashRejected = true;
        nativeHistoryVerified = true;
      } finally { await reopened?.dispose(); }
    }
    return { importedInert: true, nativeHistoryVerified, retainedRuns: researchPackageRunCount,
      transferHash: imported.transferSHA256, transferBytes: imported.transferBytes,
      packageBlockers: imported.replayBlockers.length, missingDependencies: imported.missingDependencyCount,
      archiveBytes, archiveChunks, ...(archiveHash ? { archiveHash } : {}), archiveExact: archiveReadVerified,
      archiveWrongHashRejected, archiveTrustInert: archiveReadVerified, archiveProjectBound: archiveReadVerified,
      archiveUnavailableOnSourceProject: true };
  },
  async researchPackageRejects() {
    assert(researchPackageText, 'RESEARCH_PACKAGE_EXPORT_PRECEDES_REJECTIONS');
    const beforeSource = await api.getSource(), beforeInput = await api.getInputs(), beforeRun = session.snapshot.runId;
    const expectedBytes = new TextEncoder().encode(researchPackageText).length;
    const invalidHashId = 'project:rejected-hash:' + mode + ':' + crypto.randomUUID();
    const wrongHash = await api.stageImport({ format: 'crystal-research-package', version: 1, bytes: expectedBytes, sha256: '0'.repeat(64) });
    await writePackageChunks(wrongHash.handle, researchPackageText);
    await rejected(() => api.importResearchPackage({ handle: wrongHash.handle, newProjectId: invalidHashId }), 'VALIDATION_FAILED');
    await assertProjectNotFound(invalidHashId);
    const invalidJSON = 'not a research package';
    const invalidJSONId = 'project:rejected-json:' + mode + ':' + crypto.randomUUID();
    const malformed = await api.stageImport({ format: 'crystal-research-package', version: 1,
      bytes: new TextEncoder().encode(invalidJSON).length, sha256: await hash(invalidJSON) });
    await writePackageChunks(malformed.handle, invalidJSON);
    await rejected(() => api.importResearchPackage({ handle: malformed.handle, newProjectId: invalidJSONId }), 'VALIDATION_FAILED');
    await assertProjectNotFound(invalidJSONId);
    assert((await api.getSource()).hash === beforeSource.hash && (await api.getInputs()).hash === beforeInput.hash
      && session.snapshot.runId === beforeRun, 'REJECTED_PACKAGES_PRESERVE_ACTIVE_SESSION');
    return { packageRejected: true, activeProjectUnchanged: true };
  },
  async retentionCapacity() {
    const ledger = new AutomationLedger();
    for (let index = 0; index < limits.maxRuns; index++) {
      await ledger.reserve('key:' + index, 'binding:' + index, async () => ({ record: { ...clone(referenceRun),
        runId: 'run:capacity:' + index, artifacts: [], diagnostics: [] }, start() {} }));
    }
    await rejected(() => ledger.reserve('extra', 'extra', async () => ({ record: referenceRun, start() {} })), 'RESOURCE_LIMIT');
    const duplicate = await ledger.lookup('key:0', 'binding:0');
    assert(duplicate?.runId === 'run:capacity:0', 'NO_IDEMPOTENCY_EVICTION');
    return { retainedRuns: limits.maxRuns, noEviction: true };
  },
  async sharedUIPath() {
    await ready(); session.setSource(simple);
    const work = session.run(), runId = session.snapshot.runId; assert(runId, 'UI_PROMPT_RUN_ID');
    await work;
    const polled = await api.getRun({ runId });
    assert(polled.state === 'succeeded' && session.latestResult?.run.runId === runId, 'UI_API_SAME_CONTROLLER');
    assert(session.latestResult.runtime?.stats.vmCreated === true, 'ACTUAL_WORKER_VM');
    assert(session.snapshot.runInputHash === (await api.getInputs()).hash, 'CAPTURED_INPUT_MARKER');
    return { runId, sourceHash: polled.sourceHash, inputHash: polled.inputHash, sharedController: true };
  },
  async selectedAdapterValidationAndApiModes() {
    await ready();
    const source = await replace(simple), input = await api.getInputs();
    for (let attempt = 0; attempt < 2; attempt++) {
      checkpoint('SELECTED_ADAPTER_VALIDATE', { attempt });
      const validation = await api.validate({ sourceRevision: source.revision, inputRevision: input.revision });
      assert(validation.accepted === true && validation.executed === false
        && validation.sourceHash === source.hash, 'SELECTED_ADAPTER_VALIDATION_SUCCEEDED');
      assert((await api.getSource()).source === simple, 'VALIDATION_PRESERVES_EDITOR');
    }
    for (const executionMode of ['headless', 'visual'] as const) {
      checkpoint('SELECTED_ADAPTER_API_SUBMISSION');
      const submitted = await api.submitRun({ sourceRevision: source.revision, inputRevision: input.revision,
        idempotencyKey: 'selected-adapter-' + mode + '-' + executionMode, mode: executionMode });
      const result = await terminal(submitted.runId);
      assert(result.state === 'succeeded' && result.mode === executionMode, 'SELECTED_ADAPTER_RUN_SUCCEEDED');
      assert(session.latestResult?.run.runId === result.runId && session.latestResult.runtime?.stats.vmCreated === true,
        'SELECTED_ADAPTER_ACTUAL_CONTROLLER_VM');
      assert((await api.getSource()).source === simple, 'SELECTED_ADAPTER_RUN_PRESERVES_EDITOR');
      // UI adapter restart/ownership may still be settling after the terminal
      // controller metadata; run completion includes the actual editor cleanup.
      const readyDeadline = performance.now() + 30000;
      while (session.snapshot.busy || !session.snapshot.ready) {
        assert(performance.now() < readyDeadline, 'SELECTED_ADAPTER_READY_DEADLINE');
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    }
    return { accepted: true, executed: true, sharedController: true };
  },
};
window.automationProbe = {
  run: async name => {
    const work = cases[name]; assert(work, 'KNOWN_FIXTURE_CASE'); lastProtocolCode = 'UNCLASSIFIED';
    try { return await work(); }
    catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
      const projected = { code, message: 'Native operation failed.', diagnostics: [] };
      if (validators.validateProtocolError(projected)) lastProtocolCode = projected.code;
      throw error;
    }
  },
  failureMetadata: () => ({ checkpoint: lastCheckpoint, code: lastProtocolCode, counts: { ...checkpointCounts } }),
  close: async () => { remove?.(); await session?.dispose(); },
};
declare global {
  interface Window { automationProbe: { run(name: string): Promise<DTO.JsonRecord>; close(): Promise<void>;
    failureMetadata(): { checkpoint: string; code: string; counts: Record<string, number> } } }
}
