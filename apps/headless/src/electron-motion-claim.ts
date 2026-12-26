import { canonicalPackJson } from '../../../packages/data/src/pack.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { inspectDeclaredBandRows, inspectDeclaredSpinorProjection } from '../../../packages/data/src/retained-cell-correspondence.ts';
import { inspectElectronMotionClaimMetadata, matchElectronMotionClaimToProjection } from '../../../packages/data/src/electron-motion-claim-metadata.ts';
import { inspectRetainedStructure } from './retained-structure-host.ts';

function fail(code: string): never { throw Object.assign(Error('Electron motion claim inspection unavailable'), { code }); }
const exact = (value: unknown, fields: string) => !!value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).sort().join(',') === fields;

/** Selection-bound optional metadata inspection. An invalid comparison never removes projection evidence. */
export async function inspectRetainedElectronMotionClaim(request: unknown, signal?: AbortSignal) {
  if (signal?.aborted) fail('CANCELLED');
  inspectJson(request, { maxBytes: 196608, maxDepth: 14, maxNodes: 15000 });
  if (!exact(request, 'claim,pack,structureId,structureSHA256') &&
      !exact(request, 'claim,pack,projectionInput,structureId,structureSHA256')) fail('VALIDATION_FAILED');
  const input = JSON.parse(JSON.stringify(request)) as Record<string, any>;
  if (typeof input.structureId !== 'string' || !input.structureId || typeof input.structureSHA256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(input.structureSHA256) || !input.pack || typeof input.pack !== 'object' || Array.isArray(input.pack))
    fail('VALIDATION_FAILED');
  const selected = await inspectRetainedStructure({ operation: 'inspect', structureId: input.structureId }, signal);
  if (signal?.aborted) fail('CANCELLED');
  if (selected.structureSHA256 !== input.structureSHA256 || canonicalPackJson(selected.pack) !== canonicalPackJson(input.pack))
    fail('STALE_SELECTION');
  const claim = inspectElectronMotionClaimMetadata(input.claim);
  const context = input.claim && typeof input.claim === 'object' && !Array.isArray(input.claim)
    ? (input.claim as Record<string, any>).context : undefined;
  const structureMatch = context && context.crystalId === selected.structure.id &&
    context.crystalSHA256 === selected.structureSHA256
    ? { status: 'matched' as const, reasons: [] as string[] }
    : { status: 'withheld' as const, reasons: ['claim-crystal-or-structure-hash-mismatch'] };
  let projectionReport: unknown = null;
  let projectionMatch: unknown = { status: 'not-provided', reasons: [] };
  if (input.projectionInput !== undefined) {
    const projectionInput = input.projectionInput;
    if (!exact(projectionInput, 'assignments,externalCell,projection')) {
      projectionMatch = { status: 'withheld', reasons: ['projection-input-fields-invalid'] };
    } else {
      try {
        const draft = projectionInput.projection;
        projectionReport = draft && typeof draft === 'object' && !Array.isArray(draft) &&
          draft.convention === 'spinor-total-fractions@2'
          ? inspectDeclaredSpinorProjection(selected.structure, selected, projectionInput.externalCell,
            projectionInput.assignments, draft, signal)
          : inspectDeclaredBandRows(selected.structure, selected, projectionInput.externalCell,
            projectionInput.assignments, draft, signal);
        projectionMatch = matchElectronMotionClaimToProjection(context, projectionReport, selected.structure,
          selected.structureSHA256);
      } catch (error) {
        if (signal?.aborted) fail('CANCELLED');
        projectionMatch = { status: 'withheld', reasons: ['projection-inspection-failed',
          typeof error?.code === 'string' ? error.code : 'VALIDATION_FAILED'] };
      }
    }
  }
  const matchedProjection = (projectionMatch as { status?: string }).status;
  const complete = claim.status === 'arithmetic-consistent' && structureMatch.status === 'matched' &&
    (input.projectionInput === undefined || matchedProjection === 'matched');
  return {
    schema: 'retained-electron-motion-inspection@1', status: complete ? 'arithmetic-consistent' : 'withheld',
    declaration: 'user-declared', structure: { id: selected.structure.id, structureSHA256: selected.structureSHA256,
      pack: selected.pack }, structureMatch, claim, projectionReport, projectionMatch,
    modelAdmissionCount: 0,
    scope: 'Selection-bound metadata and arithmetic only. Projection data remains independently inspectable when the optional comparison is withheld. No solver, interpolation, transport or physical qualification.'
  };
}
