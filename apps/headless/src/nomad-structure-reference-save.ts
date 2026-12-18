import type { JsonRecord } from '../../../packages/contracts/generated/dtos.js';
import { createExternalStructureReference, exactExternalStructureReference, externalStructureCaptureIsCurrent, resolveExternalStructureReferences, sameExternalStructureRepresentation } from '../../../packages/data/src/external-periodic-structure.ts';

export interface NomadStructureCapture {
  readonly projectId: string; readonly revision: number; readonly recordId: string;
  readonly capturedAt: string; readonly record: unknown; readonly licenseEligible: boolean;
}
export type NomadStructureState = { readonly project: { readonly id: string; readonly revision: number } };
export interface NomadStructureSavePort<State extends NomadStructureState> {
  readonly captureId: string; readonly projectId: string; readonly expectedRevision: number;
  readonly getCapture: (id: string) => NomadStructureCapture | undefined;
  readonly consumeCapture: (id: string) => void;
  readonly getState: () => State;
  readonly getAuthoredRecords: () => readonly JsonRecord[];
  readonly appendAuthoredRecords: (revision: number, records: readonly JsonRecord[]) => Promise<{ state: State }>;
  readonly refreshReadback: () => Promise<readonly JsonRecord[]>;
  readonly hashText: (text: string) => Promise<string>;
}
function mismatch(message: string): never { throw Object.assign(new Error(message), { code: 'DEPENDENCY_UNAVAILABLE' }); }

/** Save only the current native capture; an append that succeeds is never represented as rolled back. */
export async function saveNomadStructureReference<State extends NomadStructureState>(port: NomadStructureSavePort<State>): Promise<{ record: JsonRecord; state: State; created: boolean }> {
  const { captureId, projectId, expectedRevision } = port;
  const capture = port.getCapture(captureId);
  const currentCapture = () => {
    if (!capture || port.getCapture(captureId) !== capture || !externalStructureCaptureIsCurrent(capture, projectId, expectedRevision, port.getState().project)) mismatch('Structure capture is stale or belongs to another active project revision.');
    return capture;
  };
  const selectedCapture = currentCapture();
  if (!selectedCapture.licenseEligible) mismatch('No recognized source-declared CC BY 4.0 basis; structure remains transient and was not retained.');
  const proposed = await createExternalStructureReference({ projectId, expectedRevision, capturedAt: selectedCapture.capturedAt,
    clientRecord: selectedCapture.record, hashText: port.hashText });
  currentCapture();
  const existing = port.getAuthoredRecords().filter(value => value.kind === 'external-periodic-structure-reference');
  if (existing.filter(value => value.id === proposed.id).length > 1) mismatch('Duplicate NOMAD references are present; stored bytes were preserved without repair.');
  const same = exactExternalStructureReference(existing, proposed);
  if (same) {
    const readback = await resolveExternalStructureReferences([same], projectId, port.hashText);
    currentCapture();
    if (readback.references.length !== 1 || !sameExternalStructureRepresentation(same, proposed)) mismatch('Existing NOMAD reference conflicts with the captured source representation.');
    return { record: same, state: port.getState(), created: false };
  }
  if (existing.some(value => value.providerRecordId === selectedCapture.recordId)) mismatch('A different retained representation for this NOMAD entry already exists; stored bytes were not changed.');
  const appended = await port.appendAuthoredRecords(expectedRevision, [proposed]);
  if (appended.state.project.id !== projectId || appended.state.project.revision !== expectedRevision + 1 || port.getCapture(captureId) !== capture) mismatch('Project changed during NOMAD reference append; retained bytes require readback.');
  const references = await port.refreshReadback();
  const afterReadback = port.getState().project;
  if (afterReadback.id !== projectId || afterReadback.revision !== expectedRevision + 1 || port.getCapture(captureId) !== capture) mismatch('Project changed during NOMAD reference readback.');
  if (!references.some(value => value.id === proposed.id && value.recordSHA256 === proposed.recordSHA256)) mismatch('Saved NOMAD reference failed project readback validation.');
  port.consumeCapture(captureId);
  return { record: proposed, state: appended.state, created: true };
}
