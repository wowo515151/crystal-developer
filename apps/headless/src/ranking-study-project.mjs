import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { readIssuedRankingStudy } from '../../../packages/sdk/src/ranking-study-native.mjs';
import { createOwnedProjectStore } from '../../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../../packages/projects/src/store.ts';
import { createProjectResearchPackage, inspectProjectResearchPackageArtifacts } from './project-research-package.ts';

const kind = 'native-ranking-study';
const hash = value => sha256Text(canonical(value));
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,159}$/.test(value);
const check = condition => {
  if (!condition) throw Object.assign(Error('Invalid native ranking study'), { code: 'VALIDATION_FAILED' });
};
const bounded = value => inspectJson(value, { maxBytes: 524288, maxDepth: 64, maxNodes: 100000, maxArrayLength: 10000, maxProperties: 128 });
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
function checkInventory(manifest) {
  check(exact(manifest, ['format','files']) && manifest.format === 'ranking-study-source-inventory@1'
    && manifest.files && typeof manifest.files === 'object' && !Array.isArray(manifest.files)
    && Object.keys(manifest.files).length > 0 && Object.keys(manifest.files).length <= 128);
  for (const [path, expected] of Object.entries(manifest.files)) {
    check(/^(packages|apps\/headless\/src)\/[A-Za-z0-9_./-]+\.(ts|mjs)$/.test(path) && !path.includes('..') && digest(expected));
  }
}

// This declared source subset is not a runtime-binary or external-data attestation.
async function sourceIdentity() {
  const bytes = await readFile(new URL('./ranking-study-source-inventory.json', import.meta.url));
  check(bytes.length <= 65536);
  const manifest = JSON.parse(bytes.toString('utf8'));
  checkInventory(manifest);
  for (const [path, expected] of Object.entries(manifest.files)) {
    check(/^(packages|apps\/headless\/src)\/[A-Za-z0-9_./-]+\.(ts|mjs)$/.test(path) && !path.includes('..') && digest(expected));
    const source = await readFile(new URL('../../../' + path, import.meta.url));
    check(createHash('sha256').update(source).digest('hex') === expected);
  }
  return { format: manifest.format, sha256: await hash(manifest), manifest,
    runtime: { id: 'node', version: process.version, binaryIdentity: 'unavailable' } };
}

async function verify(record) {
  bounded(record);
  check(exact(record, ['kind','version','projectId','baseRevision','source','evidence','sha256'])
    && record.kind === kind && record.version === 1 && id(record.projectId)
    && Number.isSafeInteger(record.baseRevision) && record.baseRevision >= 1 && digest(record.sha256));
  const s = record.source, e = record.evidence;
  checkInventory(s?.manifest);
  check(exact(s, ['format','sha256','manifest','runtime']) && s.format === 'ranking-study-source-inventory@1'
    && digest(s.sha256) && await hash(s.manifest) === s.sha256
    && exact(s.runtime, ['id','version','binaryIdentity']) && s.runtime.id === 'node'
    && typeof s.runtime.version === 'string' && /^v\d+\.\d+\.\d+$/.test(s.runtime.version)
    && s.runtime.binaryIdentity === 'unavailable');
  check(exact(e, ['request','result','requestSHA256','resultSHA256','executionKind','compiler'])
    && e.executionKind === 'native' && e.compiler === null
    && digest(e.requestSHA256) && digest(e.resultSHA256)
    && await hash(e.request) === e.requestSHA256 && await hash(e.result) === e.resultSHA256
    && e.result.requestId === e.request.id && canonical(e.result.method) === canonical(e.request.method)
    && ['complete','incomplete','cancelled'].includes(e.result.state));
  const { sha256, ...body } = record;
  check(await hash(body) === sha256);
  return freeze(JSON.parse(JSON.stringify(record)));
}

export async function inspectRankingStudyRecords(records) {
  inspectJson(records, { maxBytes: 8388608, maxDepth: 64, maxNodes: 200000, maxArrayLength: 10000, maxProperties: 1024 });
  check(Array.isArray(records) && records.length <= 1000);
  const selected = records.filter(r => r && typeof r === 'object' && r.kind === kind);
  check(selected.length <= 32);
  const entries = [], seen = new Set();
  for (const record of selected) {
    try {
      const value = await verify(record);
      check(!seen.has(value.sha256)); seen.add(value.sha256);
      entries.push({ status: 'integrity-checked-untrusted', record: value });
    } catch { entries.push({ status: 'invalid' }); }
  }
  return freeze({ entries, authority: 'none', executed: false });
}

export async function saveRankingStudy(session, handle, projectId, revision, isSelected) {
  const evidence = readIssuedRankingStudy(handle);
  const current = () => isSelected() && session.state.project.id === projectId && session.state.project.revision === revision;
  check(id(projectId) && Number.isSafeInteger(revision) && revision >= 1 && current());
  const previous = await inspectRankingStudyRecords(session.document.authoredRecords);
  check(previous.entries.length < 32 && !previous.entries.some(entry => entry.status === 'integrity-checked-untrusted'
    && entry.record.evidence.requestSHA256 === evidence.requestSHA256 && entry.record.evidence.resultSHA256 === evidence.resultSHA256));
  const body = { kind, version: 1, projectId, baseRevision: revision, source: await sourceIdentity(), evidence };
  const record = await verify({ ...body, sha256: await hash(body) });
  check(current());
  const appended = await session.appendAuthoredRecords(revision, [record]);
  const savedRevision = appended.state.project.revision;
  const row = appended.state.project.revisions.find(item => item.revision === savedRevision);
  const readback = row && (await inspectRankingStudyRecords(row.document.authoredRecords)).entries
    .some(entry => entry.status === 'integrity-checked-untrusted' && entry.record.sha256 === record.sha256);
  return { projectId, revision: savedRevision, recordSHA256: record.sha256, accepted: appended.accepted,
    readback: readback ? 'verified-untrusted' : 'unavailable',
    publicationAllowed: isSelected() && session.state.project.id === projectId && session.state.project.revision === savedRevision };
}

export async function exportRankingStudy(session, projectId, revision, isSelected) {
  const current = () => isSelected() && session.state.project.id === projectId && session.state.project.revision === revision;
  check(current());
  const sealed = await createProjectResearchPackage(session.store, projectId, {
    packageId: 'ranking-study-package', createdAt: new Date().toISOString(),
    producer: { id: 'owned-workbench', version: '1' }, dependencyInventory: 'unknown',
  }, sha256Text);
  const entry = sealed.manifest.entries.find(item => item.id === 'entry:native-project');
  check(current() && entry?.availability === 'included' && typeof entry.data === 'string');
  const project = JSON.parse(entry.data);
  check(project.id === projectId && project.revision === revision);
  return sealed.text;
}

export async function inspectRankingStudyPackage(text) {
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const opened = await inspectProjectResearchPackageArtifacts(text, store.services, sha256Text);
  const latest = opened.original.revisions.at(-1);
  check(latest);
  return freeze({ packageSHA256: opened.manifest.integrity.sha256, projectId: opened.original.id,
    revision: latest.revision, evidence: await inspectRankingStudyRecords(latest.document.authoredRecords),
    imported: false, executed: false, authority: 'none' });
}
