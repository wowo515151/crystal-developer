import { createHash } from 'node:crypto';
import { canonical } from '../../../packages/imports/src/json.ts';
import { inspectPubChemMMFF94Study } from '../../../packages/chains/src/pubchem-mmff94-study.ts';
import { inspectMMFF94Descriptor } from '../../../packages/chains/src/pubchem-mmff94-descriptor.ts';
import { inspectPubChemMMFF94ReplayBaseline, inspectPubChemMMFF94ReplayResult } from '../../../packages/sdk/src/pubchem-mmff94-replay.mjs';
import { sealResearchPackage } from '../../../packages/projects/src/research-package.ts';
import { createProjectResearchPackage, inspectProjectResearchPackageArtifacts,
  assessResearchPackageReplayReadiness } from './project-research-package.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';

const fail = () => Object.assign(Error('Selected MMFF94 package binding is invalid.'), { code: 'VALIDATION_FAILED' });
const check = value => { if (!value) throw fail(); };
const bytes = value => new TextEncoder().encode(canonical(value)).length;
const hash = value => createHash('sha256').update(canonical(value)).digest('hex');
const inventoryId = 'entry:mmff94-selected-inventory';
const inventoryPath = 'evidence/mmff94-selected-inventory.json';
const kinds = ['pubchem-mmff94-caller-study','pubchem-mmff94-generated-distance-descriptor',
  'pubchem-mmff94-version-bound-study@1','pubchem-mmff94-replay-result@1'];
async function selected(records, selection) {
  check(selection && Object.keys(selection).length === 4 && ['study','descriptor','baseline','replay'].every(k =>
    typeof selection[k] === 'string' && /^[a-f0-9]{64}$/.test(selection[k])));
  const get = (kind, sha256) => {
    const matches = records.filter(r => r.kind === kind && r.sha256 === sha256);
    check(matches.length === 1); return matches[0];
  };
  const study = await inspectPubChemMMFF94Study(get(kinds[0], selection.study));
  const descriptor = await inspectMMFF94Descriptor(get(kinds[1], selection.descriptor), study);
  const baseline = await inspectPubChemMMFF94ReplayBaseline(get(kinds[2], selection.baseline));
  check(baseline.study.sha256 === study.sha256);
  const replay = await inspectPubChemMMFF94ReplayResult(get(kinds[3], selection.replay), baseline);
  return { study, descriptor, baseline, replay };
}
function inventory(selection, evidence) {
  const { study, descriptor, baseline, replay } = evidence;
  const runtime = baseline.runtime;
  const data = { kind: 'data', id: 'pubchem-identity-capture', version: '1',
    sha256: study.binding.captureSHA256, bytes: bytes(study.capture), availability: 'reference-only' };
  const model = { kind: 'model', id: 'openchemlib-mmff94-resource-bundle', version: '9.26.0',
    sha256: runtime.assets['resources.json'], bytes: 1351963, availability: 'reference-only' };
  const licenses = ['pubchem-item-rights','openchemlib-license-notice'].map(id => ({
    kind: 'license', id, version: '1', availability: 'unavailable', unavailableReason: 'rights-unresolved', rightsStatus: 'unresolved'
  }));
  return { format: 'mmff94-selected-package-inventory@1', selection: { ...selection },
    lineage: { cid: study.cid, captureSHA256: study.binding.captureSHA256, inputSHA256: study.binding.inputSHA256,
      propertiesSHA256: study.binding.propertiesSHA256, resultSHA256: study.binding.resultSHA256,
      descriptorSHA256: descriptor.sha256, geometrySHA256: descriptor.geometrySHA256, indices: descriptor.indices,
      baselineSHA256: baseline.sha256, replaySHA256: replay.sha256 },
    runtime: { identitySHA256: hash(runtime), node: runtime.node, nodeSHA256: runtime.nodeSHA256,
      openchemlibVersion: '9.26.0', moduleSHA256: runtime.assets['openchemlib.js'],
      resourceSHA256: runtime.assets['resources.json'], scope: runtime.scope },
    dependencies: [data, model, ...licenses],
    rights: { pubchem: 'item-specific-unresolved; captured body retained in private project evidence',
      openchemlib: 'BSD-3-Clause source declaration; license notice not embedded',
      executableBytes: 'not-included', redistributionPermission: 'not-assessed' },
    scientificQualification: false, executionAuthority: 'none' };
}
function asDraft(entry) {
  const { id, kind, path, required, availability } = entry;
  return { id, kind, path, required, availability,
    ...(kind === 'dependency' ? { dependencyKind: entry.dependencyKind } : {}),
    ...(availability === 'included' ? { data: entry.data } : availability === 'reference-only'
      ? { reference: entry.reference } : { unavailableReason: entry.unavailableReason }) };
}
function dependencyDraft(d) {
  const { kind, id, version, availability } = d;
  return { kind, id, version, availability, ...(availability === 'included' ? { entryId: d.entryId }
    : availability === 'reference-only' ? { sha256: d.sha256, bytes: d.bytes } : { unavailableReason: d.unavailableReason }),
    ...(kind === 'license' ? { rightsStatus: d.rightsStatus,
      ...(d.rightsStatus === 'evidence-recorded' ? { rightsEvidenceEntryId: d.rightsEvidenceEntryId } : {}) } : {}) };
}
function dedicated(project, selection) {
  const allowed = new Set(Object.values(selection));
  check(project.runs.length === 0 && project.revisions.every(r => r.document.packs.length === 0 &&
    r.document.authoredRecords.every(a => allowed.has(a.sha256))));
}
/** Export a dedicated selected project. The caller controls storage and any subsequent sharing. */
export async function exportPubChemMMFF94ResearchPackage(session, revision, selection) {
  check(session.state.project.revision === revision);
  const records = session.document.authoredRecords;
  const evidence = await selected(records, selection);
  // This bounded exporter must not silently include unrelated authored records or runs.
  dedicated(session.state.project, selection);
  const inv = inventory(selection, evidence);
  const base = await createProjectResearchPackage(session.store, session.state.project.id, {
    packageId: 'pubchem-mmff94-research', createdAt: new Date().toISOString(),
    producer: { id: 'owned-mmff94-project', version: '1' }, dependencyInventory: 'incomplete'
  }, sha256Text);
  check(session.state.project.revision === revision);
  const checked = await inspectProjectResearchPackageArtifacts(base.text, session.store.services, sha256Text);
  check(checked.original.id === session.state.project.id && checked.original.revision === revision);
  const p = base.manifest, entries = p.entries.map(asDraft), dependencies = p.dependencies.map(dependencyDraft);
  check(dependencies.length === 0);
  entries.push({ id: inventoryId, kind: 'evidence', path: inventoryPath, required: true, availability: 'included', data: inv });
  dependencies.push(...inv.dependencies.map(dependencyDraft));
  const rights = entries.find(e => e.id === 'entry:dependency-rights');
  check(rights?.availability === 'included' && rights.data && typeof rights.data === 'object');
  rights.data = { basis: 'exporter-disclosure-only', dependencies: dependencies.map(d => ({
    kind: d.kind, id: d.id, version: d.version, availability: d.availability,
    unavailableReason: d.unavailableReason ?? null, sourceDeclaredSHA256: [], rightsStatus: 'unresolved', basis: 'not-assessed'
  })) };
  return sealResearchPackage({ packageId: p.packageId, createdAt: p.createdAt, producer: p.producer,
    completeness: { requestedState: 'incomplete', dependencyInventory: 'incomplete',
      reasons: ['MMFF94_SELECTED_DEPENDENCIES_ONLY','RIGHTS_NOT_ASSESSED','RUNTIME_CLOSURE_UNBOUND'] },
    replayCompatibility: { state: 'requires-dependencies' }, entries, dependencies }, sha256Text);
}
/** Inert inspection checks selected evidence against the embedded native project. */
export async function inspectPubChemMMFF94ResearchPackage(text, services) {
  const opened = await inspectProjectResearchPackageArtifacts(text, services, sha256Text);
  const entry = opened.manifest.entries.find(e => e.id === inventoryId);
  check(entry?.kind === 'evidence' && entry.path === inventoryPath && entry.required &&
    entry.availability === 'included' && entry.data && typeof entry.data === 'object' && !Array.isArray(entry.data));
  const selection = entry.data.selection;
  dedicated(opened.original, selection);
  const allowedEntries = new Set(['entry:native-project','entry:source-snapshot','entry:input-snapshot',
    'entry:dependency-rights','entry:events','entry:artifact-index','entry:dependency-declarations', inventoryId]);
  check(opened.manifest.entries.length === allowedEntries.size && opened.manifest.entries.every(e => allowedEntries.has(e.id)));
  const records = opened.original.revisions.at(-1).document.authoredRecords;
  const evidence = await selected(records, selection), expected = inventory(selection, evidence);
  check(canonical(entry.data) === canonical(expected));
  check(canonical(opened.manifest.dependencies.map(dependencyDraft)) === canonical(expected.dependencies.map(dependencyDraft)));
  const readiness = assessResearchPackageReplayReadiness(opened.manifest, { state: 'unavailable', identities: [] });
  return { manifest: opened.manifest, inventory: expected, readiness, executed: false, authority: 'none',
    scientificQualification: false };
}
