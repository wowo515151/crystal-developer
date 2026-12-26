import { readIssuedGeneratedDiscovery } from '../../../packages/chains/src/generated-discovery-campaign.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import { createOwnedProjectStore } from '../../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../../packages/projects/src/store.ts';
import { sealResearchPackage, type ResearchPackage, type ResearchEntryDraft,
  type ResearchDependencyDraft, type ResearchPackageDraft } from '../../../packages/projects/src/research-package.ts';
import { createProjectResearchPackage, inspectProjectResearchPackageArtifacts } from './project-research-package.ts';
import type { WorkbenchProjectSession } from './project-session.ts';
import type { JsonRecord } from '../../../packages/contracts/generated/dtos.js';

export function createGeneratedDiscoveryProject(sourceIdentity: () => Promise<unknown>,
  projectCoverage?: (payload: unknown, project: { id:string; revision:number }, inspection: unknown) => unknown) {
const kind = 'generated-discovery-evidence';
const hash = (v: unknown) => sha256Text(canonical(v));
const digest = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,159}$/.test(v);
const disclosureId = 'entry:generated-discovery-disclosure';
const coverageId = 'entry:generated-discovery-coverage';
const coveragePath = 'evidence/generated-discovery-coverage.json';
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
  if (source.runtime.id === 'node') {
    exact(source.runtime, ['id','version','engineVersion','binaryIdentity']);
    check(/^v\d+\.\d+\.\d+$/.test(source.runtime.version) &&
      typeof source.runtime.engineVersion === 'string' && source.runtime.engineVersion.length <= 80 &&
      source.runtime.binaryIdentity === 'unavailable');
  } else {
    exact(source.runtime, ['id','version','engineVersion','binaryIdentity','build']);
    check(source.runtime.id === 'browser' && source.runtime.version === 'unavailable' &&
      source.runtime.engineVersion === 'unavailable' && source.runtime.binaryIdentity === 'unavailable');
    exact(source.runtime.build, ['format','sha256']);
    check(source.runtime.build.format === 'owned-workbench-build@1' && digest(source.runtime.build.sha256));
  }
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

async function inspectGeneratedDiscoveryEvidence(records: readonly unknown[]) {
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
async function planGeneratedDiscoveryEvidence(records: readonly unknown[], projectId: string, revision: number,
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
async function saveGeneratedDiscoveryEvidence(session: WorkbenchProjectSession, handle: unknown,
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

// This describes recorded identities only. No model body, version, size, rights
// admission or replay capability can be inferred from a retained hash.
async function dependencyDisclosure(records: readonly unknown[]) {
  const inspected = await inspectGeneratedDiscoveryEvidence(records);
  check(inspected.entries.length > 0 && inspected.entries.every((e: any) => e.status === 'integrity-checked-untrusted'));
  return freeze({ format: 'generated-discovery-dependency-disclosure@1', authority: 'none',
    externalBodies: 'not-embedded', modelVersions: 'unavailable', bodySizes: 'unavailable', rights: 'unresolved',
    records: inspected.entries.map((entry: any) => {
      const r = entry.record, e = r.evidence;
      return { projectId: r.projectId, baseRevision: r.baseRevision, recordSHA256: r.sha256,
        evidenceSHA256: e.evidenceSHA256, requestSHA256: e.requestSHA256,
        sourceInventorySHA256: r.dependencies.source.sha256, executionKind: r.executionKind, compiler: r.compiler,
        pvBinding: e.pvBinding, teBinding: e.teBinding, ceramicBinding: e.ceramicBinding,
        ...(Object.hasOwn(e, 'terminalBinding') ? { terminalBinding: e.terminalBinding } : {}) };
    }) });
}

// Reseal through the existing package service. Keep every original entry and
// dependency; the additional evidence is a checked projection, never a body.
async function sealWithDisclosure(manifest: ResearchPackage, disclosure: unknown, coverage: unknown) {
  check(manifest.replayCompatibility.state === 'requires-dependencies' &&
    !manifest.entries.some(e => e.id === disclosureId || e.id === coverageId || e.path === coveragePath));
  const entries: ResearchEntryDraft[] = manifest.entries.map(e => {
    const base = { id: e.id, kind: e.kind, path: e.path, required: e.required,
      ...(e.dependencyKind ? { dependencyKind: e.dependencyKind } : {}) };
    if (e.availability === 'included') { check(e.data !== undefined); return { ...base, availability: 'included', data: e.data }; }
    if (e.availability === 'reference-only') { check(e.reference); return { ...base, availability: 'reference-only', reference: e.reference }; }
    check(e.unavailableReason);
    return { ...base, availability: 'unavailable', unavailableReason: e.unavailableReason };
  });
  entries.push({ id: disclosureId, kind: 'evidence', path: 'evidence/generated-discovery-dependencies.json',
    required: true, availability: 'included', data: disclosure as any });
  if (coverage !== null) entries.push({ id: coverageId, kind: 'evidence', path: coveragePath,
    required: true, availability: 'included', data: coverage as any });
  const dependencies: ResearchDependencyDraft[] = manifest.dependencies.map(d => {
    const base = { kind: d.kind, id: d.id, version: d.version,
      ...(d.kind === 'license' ? { rightsStatus: d.rightsStatus!,
        ...(d.rightsStatus === 'evidence-recorded' ? { rightsEvidenceEntryId: d.rightsEvidenceEntryId! } : {}) } : {}) };
    if (d.availability === 'included') { check(d.entryId); return { ...base, availability: 'included', entryId: d.entryId }; }
    if (d.availability === 'reference-only') { check(d.sha256 && d.bytes !== null); return { ...base, availability: 'reference-only', sha256: d.sha256, bytes: d.bytes }; }
    check(d.unavailableReason);
    return { ...base, availability: 'unavailable', unavailableReason: d.unavailableReason };
  });
  const draft: ResearchPackageDraft = { packageId: manifest.packageId, createdAt: manifest.createdAt,
    producer: manifest.producer, completeness: { requestedState: manifest.completeness.requestedState,
      dependencyInventory: manifest.completeness.dependencyInventory, reasons: [...manifest.completeness.reasons] },
    replayCompatibility: { state: 'requires-dependencies' }, entries, dependencies };
  return sealResearchPackage(draft, sha256Text);
}
async function exportGeneratedDiscoveryPackage(session: WorkbenchProjectSession, id: string, revision: number, isSelected: () => boolean, selection: unknown = null) {
  const current = () => isSelected() && session.state.project.id === id && session.state.project.revision === revision;
  check(current());
  const sealed = await createProjectResearchPackage(session.store, id, { packageId: 'generated-discovery-project-package',
    createdAt: new Date().toISOString(), producer: { id: 'owned-workbench', version: '1' }, dependencyInventory: 'unknown' }, sha256Text);
  const native = sealed.manifest.entries.find(entry => entry.id === 'entry:native-project');
  check(native?.availability === 'included' && typeof native.data === 'string');
  const captured = JSON.parse(native.data);
  check(current() && captured.id === id && captured.revision === revision);
  const project = JSON.parse(native.data);
  const disclosure = await dependencyDisclosure(project.revisions.at(-1).document.authoredRecords);
  let coverage: unknown = null;
  if (selection !== null) {
    check(projectCoverage && current());
    const reviewed = await inspectGeneratedDiscoveryEvidence(project.revisions.at(-1).document.authoredRecords);
    check(current());
    coverage = projectCoverage(selection, { id, revision }, reviewed);
    check(coverage);
  }
  const disclosed = await sealWithDisclosure(sealed.manifest, disclosure, coverage);
  check(current());
  return disclosed.text;
}
async function inspectGeneratedDiscoveryPackage(text: string) {
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const opened = await inspectProjectResearchPackageArtifacts(text, store.services, sha256Text);
  const latest = opened.original.revisions.at(-1); check(latest);
  const evidence = await inspectGeneratedDiscoveryEvidence(latest.document.authoredRecords);
  const entry = opened.manifest.entries.find(e => e.id === disclosureId);
  let disclosure: unknown = { status: 'not-recorded', authority: 'none' };
  if (entry) {
    check(entry.kind === 'evidence' && entry.required && entry.availability === 'included' && entry.data !== undefined);
    const expected = await dependencyDisclosure(latest.document.authoredRecords);
    check(canonical(entry.data) === canonical(expected));
    disclosure = { status: 'integrity-checked-untrusted', value: expected, authority: 'none' };
  }
  const reports = opened.manifest.entries.filter(item => item.id === coverageId || item.path === coveragePath);
  let conditionHistory: unknown = null;
  if (reports.length) {
    const report = reports[0];
    check(projectCoverage && reports.length === 1 && !!entry && report.id === coverageId &&
      report.path === coveragePath && report.kind === 'evidence' && report.required &&
      report.availability === 'included' && report.data !== undefined);
    conditionHistory = projectCoverage(report.data, { id: opened.original.id, revision: latest.revision }, evidence);
    check(conditionHistory);
  }
  return freeze({ packageSHA256: opened.manifest.integrity.sha256, originalProjectId: opened.original.id,
    revision: latest.revision, evidence, dependencyDisclosure: disclosure, ...(conditionHistory ? { conditionHistory } : {}),
    imported: false as const, executed: false as const, authority: 'none' as const });
}

return { inspectGeneratedDiscoveryEvidence, planGeneratedDiscoveryEvidence, saveGeneratedDiscoveryEvidence, exportGeneratedDiscoveryPackage, inspectGeneratedDiscoveryPackage };
}
