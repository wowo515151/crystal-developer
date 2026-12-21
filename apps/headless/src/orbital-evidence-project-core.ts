import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import { createOwnedProjectStore } from '../../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../../packages/projects/src/store.ts';
import { createProjectResearchPackage, inspectProjectResearchPackageArtifacts } from './project-research-package.ts';
import type { WorkbenchProjectSession } from './project-session.ts';
import type { JsonRecord } from '../../../packages/contracts/generated/dtos.js';

export function createOrbitalEvidenceProject(readIssuedNativeOrbitalEvidence: (value: unknown) => any) {
const kind = 'native-orbital-source-evidence';
const hash = (v: unknown) => sha256Text(canonical(v));
const digest = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,159}$/.test(v);
function check(v: unknown): asserts v {
  if (!v) throw Object.assign(Error('Invalid orbital evidence'), { code: 'VALIDATION_FAILED' });
}
function exact(v: any, keys: string[]) {
  check(v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length
    && keys.every(k => Object.hasOwn(v, k)));
}
function bound(v: unknown) {
  inspectJson(v, { maxBytes: 524288, maxDepth: 64, maxNodes: 100000, maxArrayLength: 10000 });
}
async function verify(v: any) {
  bound(v);
  exact(v, ['kind','version','projectId','baseRevision','executionKind','compiler','dependencies','parent','plan','observation','sha256']);
  check(v.kind === kind && v.version === 1 && id(v.projectId) && Number.isSafeInteger(v.baseRevision)
    && v.baseRevision >= 1 && v.executionKind === 'native' && v.compiler === null && digest(v.sha256));
  exact(v.dependencies, ['fieldBytes','runtime','operatorClosure']);
  check(v.dependencies.fieldBytes === 'not-embedded' && v.dependencies.runtime === 'not-embedded'
    && v.dependencies.operatorClosure === 'source-closure-bound');
  if (v.parent !== null) { exact(v.parent, ['projectId','sha256']); check(id(v.parent.projectId) && digest(v.parent.sha256)); }
  const p = v.plan, o = v.observation, c = p?.dependencies;
  exact(p, ['request','definition','definitionSHA256','inputsSHA256','observationSHA256','dependencies']);
  exact(p.request, ['datasetId','fieldId','indices']);
  check(typeof p.request.datasetId === 'string' && typeof p.request.fieldId === 'string'
    && Array.isArray(p.request.indices) && p.request.indices.length <= 32
    && p.request.indices.every((i: unknown) => Number.isSafeInteger(i) && Number(i) >= 0)
    && new Set(p.request.indices).size === p.request.indices.length);
  exact(c, ['format','sha256','manifest','issuanceSHA256','runtime']);
  exact(c.manifest, c.format === 'owned-browser-build@1' ? ['format','files','buildIdentity'] : ['format','files']);
  if (c.format === 'owned-browser-build@1') check(digest(c.manifest.buildIdentity));
  exact(c.runtime, ['id','version','engineVersion','binaryIdentity']);
  check((c.format === 'native-orbital-source-closure@1' || c.format === 'owned-browser-build@1') && c.manifest.format === c.format && digest(c.sha256)
    && digest(c.issuanceSHA256) && ((c.runtime.id === 'node' && /^v[0-9]+\.[0-9]+\.[0-9]+$/.test(c.runtime.version)) || (c.runtime.id === 'browser' && c.runtime.version === 'unavailable'))
    && typeof c.runtime.engineVersion === 'string' && c.runtime.engineVersion.length <= 80
    && c.runtime.binaryIdentity === 'unavailable');
  check(c.manifest.files && typeof c.manifest.files === 'object' && !Array.isArray(c.manifest.files)
    && Object.keys(c.manifest.files).length > 0 && Object.keys(c.manifest.files).length <= 128
    && Object.values(c.manifest.files).every(digest) && await hash(c.manifest) === c.sha256);
  check(p.definition?.schemaVersion === 1 && p.definition.id === 'orbital-source-inspection'
    && p.definitionSHA256 === await hash(p.definition) && p.inputsSHA256 === await hash({ selection: p.request })
    && p.observationSHA256 === await hash(o));
  check(o?.kind === 'native-orbital-source-observation' && o.version === 1 && o.executionKind === 'native'
    && o.operator === 'orbital-source.inspect@1' && o.dataset?.id === p.request.datasetId && o.field?.id === p.request.fieldId
    && digest(o.manifest?.sha256) && digest(o.field?.compressedSHA256) && digest(o.field?.textSHA256)
    && o.representation === 'source-cube-parsed-float32' && o.grid?.coordinateUnits === 'angstrom'
    && o.limits?.physicalAccuracy === 'not-qualified' && o.limits?.wavefunction === 'not-reconstructed'
    && Array.isArray(o.samples) && o.samples.length === p.request.indices.length
    && o.samples.every((s: any, i: number) => s.linearIndex === p.request.indices[i] && Number.isFinite(s.value)));
  const { sha256, ...body } = v;
  check(await hash(body) === sha256);
  return freeze(JSON.parse(JSON.stringify(v)));
}
/** Bounded inert inspection. No source reads or execution occur here. */
async function inspectNativeOrbitalEvidence(records: readonly unknown[]) {
  inspectJson(records, { maxBytes: 8388608, maxDepth: 64, maxNodes: 200000, maxArrayLength: 10000 });
  check(Array.isArray(records) && records.length <= 1000);
  const selected = records.filter((r: any) => r && typeof r === 'object' && r.kind === kind);
  check(selected.length <= 32);
  const entries: any[] = [], seen = new Set<string>();
  for (const record of selected) {
    try {
      const verified = await verify(record);
      check(!seen.has(verified.sha256)); seen.add(verified.sha256);
      entries.push({ status: 'integrity-checked-untrusted', record: verified });
    } catch { entries.push({ status: 'invalid' }); }
  }
  return freeze({ entries, authority: 'none' as const, executed: false as const });
}
async function planNativeOrbitalEvidence(records: readonly unknown[], projectId: string, revision: number,
  result: unknown, parentSHA256: string | null = null) {
  const issued = readIssuedNativeOrbitalEvidence(result);
  check(id(projectId) && Number.isSafeInteger(revision) && revision >= 1);
  const prior = await inspectNativeOrbitalEvidence(records);
  check(prior.entries.length < 32);
  let parent: { projectId: string; sha256: string } | null = null;
  if (parentSHA256 !== null) {
    check(digest(parentSHA256));
    const matches = prior.entries.filter(e => e.status === 'integrity-checked-untrusted' && e.record.sha256 === parentSHA256);
    check(matches.length === 1);
    const record = (matches[0] as any).record;
    parent = { projectId: record.projectId, sha256: record.sha256 };
  }
  const plan = { request: issued.request, definition: issued.definition, definitionSHA256: await hash(issued.definition),
    inputsSHA256: await hash({ selection: issued.request }), observationSHA256: await hash(issued.observation),
    dependencies: issued.dependencies };
  const body = { kind, version: 1, projectId, baseRevision: revision, executionKind: 'native', compiler: null,
    dependencies: { fieldBytes: 'not-embedded', runtime: 'not-embedded', operatorClosure: 'source-closure-bound' },
    parent, plan, observation: issued.observation };
  bound(body);
  return verify({ ...body, sha256: await hash(body) });
}
async function saveNativeOrbitalEvidence(session: WorkbenchProjectSession, result: unknown,
  projectId: string, revision: number, parentSHA256: string | null, isSelected: () => boolean) {
  const current = () => isSelected() && session.state.project.id === projectId && session.state.project.revision === revision;
  check(current());
  const record = await planNativeOrbitalEvidence(session.document.authoredRecords, projectId, revision, result, parentSHA256);
  check(current());
  const appended = await session.appendAuthoredRecords(revision, [record as unknown as JsonRecord]);
  const savedRevision = appended.state.project.revision;
  let readback: 'verified-untrusted' | 'unavailable' = 'unavailable';
  try {
    const row = appended.state.project.revisions.find(item => item.revision === savedRevision);
    if (row && (await inspectNativeOrbitalEvidence(row.document.authoredRecords)).entries.some(
      (entry: any) => entry.status === 'integrity-checked-untrusted' && entry.record.sha256 === record.sha256))
      readback = 'verified-untrusted';
  } catch { /* A committed write remains committed. */ }
  return { projectId: appended.state.project.id, revision: savedRevision, recordSHA256: record.sha256,
    accepted: appended.accepted, readback, publicationAllowed: isSelected() && session.state.project.id === projectId
      && session.state.project.revision === savedRevision };
}
async function exportNativeOrbitalResearchPackage(session: WorkbenchProjectSession, id: string,
  revision: number, isSelected: () => boolean) {
  const current = () => isSelected() && session.state.project.id === id && session.state.project.revision === revision;
  check(current());
  let sealed: Awaited<ReturnType<typeof createProjectResearchPackage>>;
  try { sealed = await createProjectResearchPackage(session.store, id, {
    packageId: 'native-orbital-project-package', createdAt: new Date().toISOString(),
    producer: { id: 'owned-workbench', version: '1' }, dependencyInventory: 'unknown'
  }, sha256Text); }
  catch (error) {
    const code = (error as { code?: string })?.code;
    throw Object.assign(Error('Orbital package unavailable.'), {
      code: 'PACKAGE_BUILD_' + (['VALIDATION_FAILED','RESOURCE_LIMIT','INTEGRITY_MISMATCH','REFERENCE_UNRESOLVED'].includes(code ?? '') ? code : 'UNCLASSIFIED')
    });
  }
  const native = sealed.manifest.entries.find(entry => entry.id === 'entry:native-project');
  if (native?.availability !== 'included' || typeof native.data !== 'string')
    throw Object.assign(Error(), { code: 'PACKAGE_NATIVE_MISSING' });
  const captured = JSON.parse(native.data);
  if (!current() || captured.id !== id || captured.revision !== revision)
    throw Object.assign(Error(), { code: 'PACKAGE_REVISION_CHANGED' });
  return sealed.text;
}
async function inspectNativeOrbitalResearchPackage(text: string) {
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const opened = await inspectProjectResearchPackageArtifacts(text, store.services, sha256Text);
  const latest = opened.original.revisions.at(-1); check(latest);
  return freeze({ packageSHA256: opened.manifest.integrity.sha256, originalProjectId: opened.original.id,
    revision: latest.revision, evidence: await inspectNativeOrbitalEvidence(latest.document.authoredRecords),
    imported: false as const, executed: false as const, authority: 'none' as const });
}

return { inspectNativeOrbitalEvidence, planNativeOrbitalEvidence, saveNativeOrbitalEvidence, exportNativeOrbitalResearchPackage, inspectNativeOrbitalResearchPackage };
}
