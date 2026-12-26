import { canonicalPackJson } from '../../../packages/data/src/pack.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { inspectDeclaredBandRows, inspectDeclaredSpinorProjection } from '../../../packages/data/src/retained-cell-correspondence.ts';
import { inspectRetainedStateDensityMetadata } from '../../../packages/data/src/retained-state-density-metadata.ts';
import { inspectRetainedStructure } from './retained-structure-host.ts';

const fail = (code: string): never => { throw Object.assign(Error('Retained state-density inspection unavailable'), { code }); };
const exact = (value: unknown, fields: string): value is Record<string, any> => !!value && typeof value === 'object' &&
  !Array.isArray(value) && Object.keys(value).sort().join(',') === fields;

/** Fixed SDK entry. Re-reads only the named retained structure and compares metadata; no density solver is called. */
export async function inspectRetainedStateDensity(request: unknown, signal?: AbortSignal) {
  if (signal?.aborted) fail('CANCELLED');
  inspectJson(request, { maxBytes: 4 * 1024 * 1024, maxDepth: 12, maxNodes: 320000, maxArrayLength: 262144 });
  if (!exact(request, 'assignments,externalCell,pack,product,projection,request,structureId,structureSHA256')) fail('VALIDATION_FAILED');
  const input = JSON.parse(JSON.stringify(request)) as Record<string, any>;
  if (typeof input.structureId !== 'string' || typeof input.structureSHA256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(input.structureSHA256) || !input.pack || typeof input.pack !== 'object' || Array.isArray(input.pack))
    fail('VALIDATION_FAILED');
  const selected = await inspectRetainedStructure({ operation: 'inspect', structureId: input.structureId }, signal);
  if (signal?.aborted) fail('CANCELLED');
  if (selected.structureSHA256 !== input.structureSHA256 || canonicalPackJson(selected.pack) !== canonicalPackJson(input.pack))
    fail('STALE_SELECTION');
  return inspectRetainedStateDensityForSelected(selected, input, signal);
}

/** Pure selection-bound core, also used by inert controls with an authored synthetic selection. */
export async function inspectRetainedStateDensityForSelected(selected: {
  structure: any; structureSHA256: string; pack: unknown; sources?: unknown;
}, input: unknown, signal?: AbortSignal) {
  let projectionReport: unknown = null;
  const withheld = (reason: string) => ({ schema: 'retained-state-density-inspection@1', status: 'withheld' as const,
    reason, selection: { structureId: selected.structure.id, structureSHA256: selected.structureSHA256, pack: selected.pack },
    projectionReport, densityReport: { schema: 'retained-state-density-check@1', status: 'withheld', reasons: [reason],
      declaration: 'user-declared', independentVerification: false, physicalQualification: false, modelAdmissionCount: 0 },
    modelAdmissionCount: 0, scope: 'Supplied metadata only; no physical qualification or model admission.' });
  if (signal?.aborted) fail('CANCELLED');
  if (!exact(input, 'assignments,externalCell,pack,product,projection,request,structureId,structureSHA256')) return withheld('request-fields-invalid');
  if (input.structureId !== selected.structure.id || input.structureSHA256 !== selected.structureSHA256 ||
      canonicalPackJson(input.pack) !== canonicalPackJson(selected.pack)) fail('STALE_SELECTION');
  try {
    if (input.projection && typeof input.projection === 'object' && !Array.isArray(input.projection) &&
        input.projection.convention === 'spinor-total-fractions@2') {
      projectionReport = inspectDeclaredSpinorProjection(selected.structure, selected, input.externalCell,
        input.assignments, input.projection, signal);
    } else {
      projectionReport = inspectDeclaredBandRows(selected.structure, selected, input.externalCell,
        input.assignments, input.projection, signal);
    }
  } catch (error) {
    if (signal?.aborted) fail('CANCELLED');
    return withheld(`projection-inspection-failed:${typeof error?.code === 'string' ? error.code : 'VALIDATION_FAILED'}`);
  }
  try {
    const densityReport = await inspectRetainedStateDensityMetadata({
      selection: { structure: selected.structure, structureSHA256: selected.structureSHA256, pack: selected.pack },
      projectionReport, product: input.product, request: input.request
    }, signal);
    return { schema: 'retained-state-density-inspection@1', status: densityReport.status,
      selection: { structureId: selected.structure.id, structureSHA256: selected.structureSHA256, pack: selected.pack },
      projectionReport, densityReport, modelAdmissionCount: 0,
      scope: 'The supplied v2 orbital report remains separately visible if the scalar state-density comparison is withheld. No solver, phase/current, dynamics, transport, or physical qualification.' };
  } catch (error) {
    if (signal?.aborted) fail('CANCELLED');
    return withheld(`density-inspection-failed:${typeof error?.code === 'string' ? error.code : 'VALIDATION_FAILED'}`);
  }
}
