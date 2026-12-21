import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { readIssuedGeneratedDiscovery } from '../../../packages/chains/src/generated-discovery-campaign.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import { createOwnedProjectStore } from '../../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../../packages/projects/src/store.ts';
import { createProjectResearchPackage, inspectProjectResearchPackageArtifacts } from './project-research-package.ts';
import type { WorkbenchProjectSession } from './project-session.ts';
import type { JsonRecord } from '../../../packages/contracts/generated/dtos.js';

const kind = 'generated-discovery-evidence';
const hash = (v: unknown) => sha256Text(canonical(v));
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const digest = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,159}$/.test(v);
function check(v: unknown): asserts v {
  if (!v) throw Object.assign(Error('Invalid generated discovery evidence'), { code: 'VALIDATION_FAILED' });
}
function exact(v: any, keys: string[]) {
  check(v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length &&
    keys.every(k => Object.hasOwn(v, k)));
}
function bounded(v: unknown) {
  inspectJson(v, { maxBytes: 524288, maxDepth: 64, maxNodes: 100000, maxArrayLength: 10000, maxProperties: 128 });
}
// Source inventory is a declared, checked subset. Runtime and external data
// are not embedded and this identity does not establish replay authority.
async function sourceIdentity() {
  const bytes = await readFile(new URL('./generated-discovery-source-inventory.json', import.meta.url));
  check(bytes.length <= 65536);
  const manifest = JSON.parse(bytes.toString('utf8'));
  exact(manifest, ['format','files']);
  check(manifest.format === 'generated-discovery-source-inventory@1' && manifest.files &&
    Object.keys(manifest.files).length > 0 && Object.keys(manifest.files).length <= 128);
  for (const [path, expected] of Object.entries(manifest.files)) {
    check(/^(packages|apps\/headless\/src)\/[A-Za-z0-9_./-]+\.(ts|mjs)$/.test(path) && !path.includes('..') && digest(expected));
    const source = await readFile(new URL('../../../' + path, import.meta.url));
    check(sha(source) === expected);
  }
  return { format: manifest.format, sha256: await hash(manifest), manifest,
    runtime: { id: 'node', version: process.version, engineVersion: process.versions.v8, binaryIdentity: 'unavailable' } };
}
async function verify(v: any) {
  bounded(v);
  exact(v, ['kind','version','projectId','baseRevision','executionKind','compiler','dependencies','parent','evidence','sha256']);
  check(v.kind === kind && v.version === 1 && id(v.projectId) && Number.isSafeInteger(v.baseRevision) &&
    v.baseRevision >= 1 && v.executionKind === 'native' && v.compiler === null && digest(v.sha256));
  exact(v.dependencies, ['source','externalBodies']);
  const source = v.dependencies.source;
  exact(source, ['format','sha256','manifest','runtime']);
  check(v.dependencies.externalBodies === 'not-embedded' &&
    source.format === 'generated-discovery-source-inventory@1' && digest(source.sha256) &&
    await hash(source.manifest) === source.sha256);
  exact(source.runtime, ['id','version','engineVersion','binaryIdentity']);
  check(source.runtime.id === 'node' && /^v\d+\.\d+\.\d+$/.test(source.runtime.version) &&
    typeof source.runtime.engineVersion === 'string' && source.runtime.engineVersion.length <= 80 &&
    source.runtime.binaryIdentity === 'unavailable');
  exact(source.manifest, ['format','files']);
  check(source.manifest.format === source.format && source.manifest.files &&
    Object.keys(source.manifest.files).length > 0 && Object.keys(source.manifest.files).length <= 128 &&
    Object.entries(source.manifest.files).every(([p,h]) => /^(packages|apps\/headless\/src)\/[A-Za-z0-9_./-]+\.(ts|mjs)$/.test(p) && !p.includes('..') && digest(h)));
  if (v.parent !== null) { exact(v.parent, ['projectId','sha256']); check(id(v.parent.projectId) && digest(v.parent.sha256)); }
  const e = v.evidence;
  exact(e, ['method','scope','request','requestSHA256','pvBinding','teBinding','ceramicBinding',
    ...(Object.hasOwn(e, 'terminalBinding') ? ['terminalBinding'] : []), 'rows','accounting','evidenceSHA256']);
  if (Object.hasOwn(e, 'terminalBinding')) {
    exact(e.terminalBinding, ['method','templatePackSHA256','templatePackKind','indexPolicy','configuration','configurationSHA256']);
    check(e.terminalBinding.method === 'candidate-terminal-issued@1' && digest(e.terminalBinding.templatePackSHA256) &&
      e.terminalBinding.templatePackKind === 'synthetic-fixture' && e.terminalBinding.indexPolicy === 'demo-empty-precursor-coverage@2' &&
      digest(e.terminalBinding.configurationSHA256) &&
      await hash(e.terminalBinding.configuration) === e.terminalBinding.configurationSHA256);
  }
  const { evidenceSHA256, ...eBody } = e;
  check(e.method === 'generated-discovery-campaign@1' && e.scope === 'hypothetical-unqualified' &&
    digest(evidenceSHA256) && await hash(eBody) === evidenceSHA256 &&
    digest(e.requestSHA256) && await hash(e.request) === e.requestSHA256 &&
    Array.isArray(e.rows) && e.rows.length <= 12 && e.rows.length === e.request.entries.length);
  const { sha256, ...body } = v;
  check(await hash(body) === sha256);
  return freeze(JSON.parse(JSON.stringify(v)));
}

export async function inspectGeneratedDiscoveryEvidence(records: readonly unknown[]) {
  inspectJson(records, { maxBytes: 8388608, maxDepth: 64, maxNodes: 200000, maxArrayLength: 10000, maxProperties: 1024 });
  check(Array.isArray(records) && records.length <= 1000);
  const selected = records.filter((r: any) => r && typeof r === 'object' && r.kind === kind);
  check(selected.length <= 32);
  const entries = [], seen = new Set<string>();
  for (const record of selected) {
    try {
      const verified = await verify(record);
      check(!seen.has(verified.sha256)); seen.add(verified.sha256);
      entries.push({ status: 'integrity-checked-untrusted' as const, record: verified });
    } catch { entries.push({ status: 'invalid' as const }); }
  }
  return freeze({ entries, authority: 'none' as const, executed: false as const });
}
export async function planGeneratedDiscoveryEvidence(records: readonly unknown[], projectId: string, revision: number,
  handle: unknown, parentSHA256: string | null = null) {
  const evidence = readIssuedGeneratedDiscovery(handle);
  check(id(projectId) && Number.isSafeInteger(revision) && revision >= 1);
  const prior = await inspectGeneratedDiscoveryEvidence(records);
  check(prior.entries.length < 32);
  let parent: { projectId: string; sha256: string } | null = null;
  if (parentSHA256 !== null) {
    check(digest(parentSHA256));
    const matches = prior.entries.filter((e: any) => e.status === 'integrity-checked-untrusted' && e.record.sha256 === parentSHA256);
    check(matches.length === 1);
    const record = (matches[0] as any).record;
    parent = { projectId: record.projectId, sha256: record.sha256 };
  }
  const body = { kind, version: 1, projectId, baseRevision: revision, executionKind: 'native', compiler: null,
    dependencies: { source: await sourceIdentity(), externalBodies: 'not-embedded' }, parent, evidence };
  bounded(body);
  const record = freeze({ ...body, sha256: await hash(body) });
  await verify(record);
  return record;
}
export async function saveGeneratedDiscoveryEvidence(session: WorkbenchProjectSession, handle: unknown,
  projectId: string, revision: number, parentSHA256: string | null, isSelected: () => boolean) {
  const current = () => isSelected() && session.state.project.id === projectId && session.state.project.revision === revision;
  check(current());
  const record = await planGeneratedDiscoveryEvidence(session.document.authoredRecords, projectId, revision, handle, parentSHA256);
  check(current());
  const appended = await session.appendAuthoredRecords(revision, [record as unknown as JsonRecord]);
  const savedRevision = appended.state.project.revision;
  let readback: 'verified-untrusted' | 'unavailable' = 'unavailable';
  try {
    const row = appended.state.project.revisions.find(item => item.revision === savedRevision);
    if (row && (await inspectGeneratedDiscoveryEvidence(row.document.authoredRecords)).entries.some(
      (e: any) => e.status === 'integrity-checked-untrusted' && e.record.sha256 === record.sha256)) readback = 'verified-untrusted';
  } catch { /* The committed target remains the actual save target. */ }
  return { projectId: appended.state.project.id, revision: savedRevision, recordSHA256: record.sha256,
    accepted: appended.accepted, readback, publicationAllowed: isSelected() && session.state.project.id === projectId &&
      session.state.project.revision === savedRevision };
}
export async function exportGeneratedDiscoveryPackage(session: WorkbenchProjectSession, id: string, revision: number, isSelected: () => boolean) {
  const current = () => isSelected() && session.state.project.id === id && session.state.project.revision === revision;
  check(current());
  const sealed = await createProjectResearchPackage(session.store, id, { packageId: 'generated-discovery-project-package',
    createdAt: new Date().toISOString(), producer: { id: 'owned-workbench', version: '1' }, dependencyInventory: 'unknown' }, sha256Text);
  const native = sealed.manifest.entries.find(entry => entry.id === 'entry:native-project');
  check(native?.availability === 'included' && typeof native.data === 'string');
  const captured = JSON.parse(native.data);
  check(current() && captured.id === id && captured.revision === revision);
  return sealed.text;
}
export async function inspectGeneratedDiscoveryPackage(text: string) {
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const opened = await inspectProjectResearchPackageArtifacts(text, store.services, sha256Text);
  const latest = opened.original.revisions.at(-1); check(latest);
  return freeze({ packageSHA256: opened.manifest.integrity.sha256, originalProjectId: opened.original.id,
    revision: latest.revision, evidence: await inspectGeneratedDiscoveryEvidence(latest.document.authoredRecords),
    imported: false as const, executed: false as const, authority: 'none' as const });
}
