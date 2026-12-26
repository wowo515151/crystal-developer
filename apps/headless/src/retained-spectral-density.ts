import { canonicalPackJson } from '../../../packages/data/src/pack.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { inspectDeclaredSpinorProjection } from '../../../packages/data/src/retained-cell-correspondence.ts';
import { inspectRetainedSpectralDensityMetadata } from '../../../packages/data/src/retained-spectral-density-metadata.ts';
import { inspectRetainedStructure } from './retained-structure-host.ts';

const fail = (code: string): never => { throw Object.assign(Error('Retained spectral-density inspection unavailable'), { code }); };
const exact = (value: unknown, fields: string) => !!value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).sort().join(',') === fields;

/** Fixed direct SDK entry: re-reads the retained selection, checks the v2 basis, then inspects supplied bins. */
export async function inspectRetainedSpectralDensity(request: unknown, signal?: AbortSignal) {
  if (signal?.aborted) fail('CANCELLED');
  inspectJson(request, { maxBytes: 4 * 1024 * 1024, maxDepth: 14, maxNodes: 320000, maxArrayLength: 10000 });
  if (!exact(request, 'assignments,externalCell,pack,product,projection,request,structureId,structureSHA256')) fail('VALIDATION_FAILED');
  const input = JSON.parse(JSON.stringify(request)) as Record<string, any>;
  if (typeof input.structureId !== 'string' || typeof input.structureSHA256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(input.structureSHA256) || !input.pack || typeof input.pack !== 'object' || Array.isArray(input.pack))
    fail('VALIDATION_FAILED');
  const selected = await inspectRetainedStructure({ operation: 'inspect', structureId: input.structureId }, signal);
  if (signal?.aborted) fail('CANCELLED');
  if (selected.structureSHA256 !== input.structureSHA256 || canonicalPackJson(selected.pack) !== canonicalPackJson(input.pack))
    fail('STALE_SELECTION');
  let projectionReport: unknown;
  try {
    projectionReport = inspectDeclaredSpinorProjection(selected.structure, selected, input.externalCell,
      input.assignments, input.projection, signal);
  } catch (error) {
    if (signal?.aborted) fail('CANCELLED');
    return Object.freeze({ schema: 'retained-spectral-density-inspection@1', status: 'withheld',
      projectionStatus: 'withheld', spectralDensityReport: { schema: 'retained-spectral-density-check@1', status: 'withheld',
        reasons: [`v2-projection-inspection-failed:${typeof error?.code === 'string' ? error.code : 'VALIDATION_FAILED'}`],
        declaration: 'user-declared', independentVerification: false, physicalQualification: false, modelAdmissionCount: 0 },
      modelAdmissionCount: 0 });
  }
  const spectralDensityReport = inspectRetainedSpectralDensityMetadata({
    selection: { structure: selected.structure, structureSHA256: selected.structureSHA256, pack: selected.pack },
    projectionReport, product: input.product, request: input.request
  });
  return Object.freeze({ schema: 'retained-spectral-density-inspection@1', status: spectralDensityReport.status,
    selection: Object.freeze({ structureId: selected.structure.id, structureSHA256: selected.structureSHA256, pack: selected.pack }),
    projectionReport, spectralDensityReport, modelAdmissionCount: 0,
    scope: 'The supplied v2 orbital evidence remains visible alongside this independent pre-binned interval check. No solver, interpolation, rights or physical qualification.' });
}
