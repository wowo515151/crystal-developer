import { readIssuedNativeCatalogueQuery } from './native-catalogue-query-issuance.mjs';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import { createOwnedProjectStore } from '../../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../../packages/projects/src/store.ts';
import { createProjectResearchPackage, inspectProjectResearchPackageArtifacts } from './project-research-package.ts';
import type { WorkbenchProjectSession } from './project-session.ts';
import type { JsonRecord } from '../../../packages/contracts/generated/dtos.js';

const kind = 'native-catalogue-query-evidence';
const hash = (value: unknown) => sha256Text(canonical(value));
const digest = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,159}$/.test(v);
function check(v: unknown): asserts v {
  if (!v) throw Object.assign(Error('Invalid catalogue evidence'), { code: 'VALIDATION_FAILED' });
}
function exact(v: any, keys: string[]) {
  check(v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length &&
    keys.every(key => Object.hasOwn(v, key)));
}
function bounded(v: unknown) {
  inspectJson(v, { maxBytes: 524288, maxDepth: 64, maxNodes: 100000, maxArrayLength: 10000, maxProperties: 128 });
}
async function verify(v: any) {
  bounded(v);
  exact(v, ['kind','version','projectId','baseRevision','executionKind','compiler','dependencies','parent','plan','result','sha256']);
  check(v.kind === kind && [1, 2].includes(v.version) && id(v.projectId) && Number.isSafeInteger(v.baseRevision) &&
    v.baseRevision >= 1 && v.executionKind === 'native' && v.compiler === null && digest(v.sha256));
  exact(v.dependencies, ['catalogueBodies','runtime','operatorClosure']);
  check(v.dependencies.catalogueBodies === 'not-embedded' && v.dependencies.runtime === 'not-embedded' &&
    v.dependencies.operatorClosure === (v.version === 1 ? 'unavailable' : 'source-closure-bound'));
  if (v.parent !== null) { exact(v.parent, ['projectId','sha256']); check(id(v.parent.projectId) && digest(v.parent.sha256)); }
  const p = v.plan, r = v.result;
  exact(p, v.version === 1 ? ['operator','host','request','catalogue','resources'] :
    ['operator','host','request','catalogue','resources','closure']);
  if (v.version === 2) {
    const c = p.closure;
    exact(c, ['format','sha256','manifest','runtime']);
    exact(c.manifest, ['format','files']);
    exact(c.runtime, ['id','version','engineVersion','binaryIdentity']);
    check(c.format === 'native-catalogue-source-closure@1' && c.manifest.format === c.format && digest(c.sha256) &&
      c.runtime.id === 'node' && /^v[0-9]+\.[0-9]+\.[0-9]+$/.test(c.runtime.version) &&
      typeof c.runtime.engineVersion === 'string' && c.runtime.engineVersion.length <= 80 && c.runtime.binaryIdentity === 'unavailable');
    check(c.manifest.files && typeof c.manifest.files === 'object' && !Array.isArray(c.manifest.files) &&
      Object.keys(c.manifest.files).length > 0 && Object.keys(c.manifest.files).length <= 128 &&
      Object.values(c.manifest.files).every(digest) && await hash(c.manifest) === c.sha256);
  }
  exact(p.operator, ['id','version']); exact(p.host, ['id','version','sourceSHA256']);
  check(p.operator.id === 'native-catalogue-query' && p.operator.version === '1' &&
    p.host.id === 'fixed-synthetic-tutorial-node' && p.host.version === '1' && digest(p.host.sourceSHA256));
  exact(p.request, ['alias','query']); check(p.request.alias === 'tutorial-solid-state@1');
  exact(p.catalogue, ['id','version','manifestSHA256','hash']);
  check(p.catalogue.id === 'crystal:synthetic:curated-v1' && digest(p.catalogue.manifestSHA256) && digest(p.catalogue.hash));
  check(Array.isArray(p.resources) && p.resources.length <= 256);
  for (const resource of p.resources) {
    exact(resource, ['id','path','sha256','bytes']);
    check(id(resource.id) && typeof resource.path === 'string' && resource.path.length <= 256 &&
      digest(resource.sha256) && Number.isSafeInteger(resource.bytes) && resource.bytes > 0);
  }
  exact(r, ['catalogue','result']);
  check(canonical(r.catalogue) === canonical(p.catalogue));
  const coverage = r.result?.coverage;
  check(coverage && coverage.packId === p.catalogue.id && coverage.version === p.catalogue.version &&
    coverage.manifestSHA256 === p.catalogue.manifestSHA256 && coverage.content === 'synthetic' &&
    Array.isArray(r.result.matches) && Array.isArray(r.result.unknown) &&
    [...r.result.matches, ...r.result.unknown].every(row => row.catalogHash === p.catalogue.hash));
  const { sha256, ...body } = v;
  check(await hash(body) === sha256);
  return freeze(JSON.parse(JSON.stringify(v)));
}
/** Inspection never issues a live handle, opens a catalogue or runs a query. */
export async function inspectNativeCatalogueEvidence(records: readonly unknown[]) {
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
export async function planNativeCatalogueEvidence(records: readonly unknown[], projectId: string, revision: number,
  result: unknown, parentSHA256: string | null = null) {
  const issued = readIssuedNativeCatalogueQuery(result);
  check(id(projectId) && Number.isSafeInteger(revision) && revision >= 1);
  const prior = await inspectNativeCatalogueEvidence(records);
  check(prior.entries.length < 32);
  let parent: { projectId: string; sha256: string } | null = null;
  if (parentSHA256 !== null) {
    check(digest(parentSHA256));
    const matches = prior.entries.filter((e: any) => e.status === 'integrity-checked-untrusted' && e.record.sha256 === parentSHA256);
    check(matches.length === 1);
    const record = (matches[0] as any).record;
    parent = { projectId: record.projectId, sha256: record.sha256 };
  }
  const body = { kind, version: 2, projectId, baseRevision: revision, executionKind: 'native',
    compiler: null, dependencies: { catalogueBodies: 'not-embedded', runtime: 'not-embedded', operatorClosure: 'source-closure-bound' },
    parent, plan: issued.plan, result: issued.result };
  bounded(body);
  const record = freeze({ ...body, sha256: await hash(body) });
  await verify(record);
  return record;
}
export async function saveNativeCatalogueEvidence(session: WorkbenchProjectSession, result: unknown,
  projectId: string, revision: number, parentSHA256: string | null, isSelected: () => boolean) {
  const current = () => isSelected() && session.state.project.id === projectId && session.state.project.revision === revision;
  check(current());
  const issued = readIssuedNativeCatalogueQuery(result);
  check(session.document.packs.some(pack => pack.id === issued.plan.catalogue.id &&
    pack.version === issued.plan.catalogue.version && pack.manifestSHA256 === issued.plan.catalogue.manifestSHA256));
  const record = await planNativeCatalogueEvidence(session.document.authoredRecords, projectId, revision, result, parentSHA256);
  check(current());
  const appended = await session.appendAuthoredRecords(revision, [record as unknown as JsonRecord]);
  const savedRevision = appended.state.project.revision;
  let readback: 'verified-untrusted' | 'unavailable' = 'unavailable';
  try {
    const row = appended.state.project.revisions.find(item => item.revision === savedRevision);
    if (row && (await inspectNativeCatalogueEvidence(row.document.authoredRecords)).entries.some(
      (entry: any) => entry.status === 'integrity-checked-untrusted' && entry.record.sha256 === record.sha256))
      readback = 'verified-untrusted';
  } catch { /* A committed write remains committed. */ }
  return { projectId: appended.state.project.id, revision: savedRevision, recordSHA256: record.sha256,
    accepted: appended.accepted, readback, publicationAllowed: isSelected() &&
      session.state.project.id === projectId && session.state.project.revision === savedRevision };
}
export async function exportNativeCatalogueResearchPackage(session: WorkbenchProjectSession, id: string,
  revision: number, isSelected: () => boolean) {
  const current = () => isSelected() && session.state.project.id === id && session.state.project.revision === revision;
  check(current());
  const sealed = await createProjectResearchPackage(session.store, id, {
    packageId: 'native-catalogue-project-package', createdAt: new Date().toISOString(),
    producer: { id: 'owned-workbench', version: '1' }, dependencyInventory: 'unknown'
  }, sha256Text);
  const native = sealed.manifest.entries.find(entry => entry.id === 'entry:native-project');
  check(native?.availability === 'included' && typeof native.data === 'string');
  const captured = JSON.parse(native.data);
  check(current() && captured.id === id && captured.revision === revision);
  return sealed.text;
}
export async function inspectNativeCatalogueResearchPackage(text: string) {
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const opened = await inspectProjectResearchPackageArtifacts(text, store.services, sha256Text);
  const latest = opened.original.revisions.at(-1); check(latest);
  return freeze({ packageSHA256: opened.manifest.integrity.sha256, originalProjectId: opened.original.id,
    revision: latest.revision, evidence: await inspectNativeCatalogueEvidence(latest.document.authoredRecords),
    imported: false as const, executed: false as const, authority: 'none' as const });
}
