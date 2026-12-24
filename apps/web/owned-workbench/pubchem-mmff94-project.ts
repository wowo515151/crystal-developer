import type { JsonRecord } from '../../../packages/contracts/generated/dtos.js';
import type { WorkbenchProjectSession } from '../../headless/src/project-session.ts';
import { createPubChemMMFF94Study, inspectPubChemMMFF94Studies } from '../../../packages/chains/src/pubchem-mmff94-study.ts';
import { createProjectResearchPackage, inspectProjectResearchPackageArtifacts } from '../../headless/src/project-research-package.ts';
import { createOwnedProjectStore } from '../../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../../packages/projects/src/store.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { createMMFF94Descriptor, inspectMMFF94Descriptors } from '../../../packages/chains/src/pubchem-mmff94-descriptor.ts';
import { canonical } from '../../../packages/imports/src/json.ts';
import { inspectPubChemMMFF94ReplayBaselines, inspectPubChemMMFF94ReplayResults } from '../../../packages/chains/src/pubchem-mmff94-replay-record.ts';

function check(value: unknown): asserts value {
  if (!value) throw Object.assign(new Error('Project or study changed, or retained binding is invalid.'), { code: 'VALIDATION_FAILED' });
}
export async function savePubChemMMFF94Study(session: WorkbenchProjectSession, study: any, isCurrent: () => boolean) {
  const { id, revision } = session.state.project;
  const current = () => isCurrent() && session.state.project.id === id && session.state.project.revision === revision;
  check(current());
  const record = await createPubChemMMFF94Study(study.capture, study.cid, study.input, study.result);
  const existing = await inspectPubChemMMFF94Studies(session.document.authoredRecords);
  check(existing.entries.length < 16 && current());
  const saved = await session.appendAuthoredRecords(revision, [record as unknown as JsonRecord]);
  const read = await inspectPubChemMMFF94Studies(session.document.authoredRecords);
  check(read.entries.some(e => e.status !== 'invalid' && e.record.sha256 === record.sha256));
  return { sha256: record.sha256, revision: saved.state.project.revision, accepted: saved.accepted };
}

export async function saveMMFF94Descriptor(session: WorkbenchProjectSession, descriptor: any, isCurrent: () => boolean) {
  const { id, revision } = session.state.project;
  const current = () => isCurrent() && session.state.project.id === id && session.state.project.revision === revision;
  check(current());
  const record = await createMMFF94Descriptor(descriptor.study, descriptor.indices, descriptor.execution);
  const studies = await inspectPubChemMMFF94Studies(session.document.authoredRecords);
  const descriptors = await inspectMMFF94Descriptors(session.document.authoredRecords);
  const original = studies.entries.find(e => e.status !== 'invalid' && e.record.sha256 === record.studySHA256);
  check(descriptors.entries.length < 16 && (original || studies.entries.length < 16) && current());
  const additions = original ? [record] : [descriptor.study, record];
  const saved = await session.appendAuthoredRecords(revision, additions as unknown as JsonRecord[]);
  const read = await inspectMMFF94Descriptors(session.document.authoredRecords);
  check(read.entries.some(e => e.status !== 'invalid' && e.record.sha256 === record.sha256));
  return { sha256: record.sha256, revision: saved.state.project.revision, accepted: saved.accepted };
}

export async function exportPubChemMMFF94Project(session: WorkbenchProjectSession, isCurrent: () => boolean) {
  const { id, revision } = session.state.project;
  const sealed = await createProjectResearchPackage(session.store, id, { packageId: 'pubchem-mmff94-project',
    createdAt: new Date().toISOString(), producer: { id: 'owned-workbench', version: '1' }, dependencyInventory: 'unknown' }, sha256Text);
  const native = sealed.manifest.entries.find(e => e.id === 'entry:native-project');
  check(native?.availability === 'included' && typeof native.data === 'string');
  const project = JSON.parse(native.data);
  check(isCurrent() && session.state.project.id === id && session.state.project.revision === revision && project.id === id && project.revision === revision);
  return sealed.text;
}

/** Inspect a package without executing or importing its contents into the active project. */
export async function inspectPubChemMMFF94ProjectPackage(text: string) {
  check(typeof text === 'string' && text.length <= 2097152);
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const opened = await inspectProjectResearchPackageArtifacts(text, store.services, sha256Text);
  const latest = opened.original.revisions.at(-1); check(latest);
  const { completeness, replayCompatibility, entries, dependencies } = opened.manifest;
  return { projectId: opened.original.id, revision: latest.revision, packageSHA256: opened.manifest.integrity.sha256,
    disclosure: {
      revisions: opened.original.revisions.length, records: latest.document.authoredRecords.length,
      completeness: completeness.state, inventory: completeness.dependencyInventory, reasons: completeness.reasons,
      declaredReplay: replayCompatibility.state, declaredBlockers: replayCompatibility.blockers,
      content: entries.map(({ id, kind, required, availability, unavailableReason, sha256, bytes }) =>
        ({ id, kind, required, availability, unavailableReason: unavailableReason ?? null, sha256, bytes })),
      declarations: opened.inventories.dependencyDeclarations,
      dependencies: dependencies.map(({ kind, id, version, availability, sha256, bytes, rightsStatus, unavailableReason }) =>
        ({ kind, id, version, availability, sha256, bytes, rightsStatus: rightsStatus ?? null,
          unavailableReason: unavailableReason ?? null })),
      redistributionAssessed: false, rawProviderBodiesDisplayed: false
    },
    studies: await inspectPubChemMMFF94Studies(latest.document.authoredRecords),
    descriptors: await inspectMMFF94Descriptors(latest.document.authoredRecords),
    replayBaselines: await inspectPubChemMMFF94ReplayBaselines(latest.document.authoredRecords),
    replayResults: await inspectPubChemMMFF94ReplayResults(latest.document.authoredRecords),
    imported: false as const, executed: false as const, authority: 'none' as const };
}
