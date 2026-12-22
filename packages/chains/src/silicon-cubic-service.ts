import { inspectJson } from '../../contracts/src/json.ts';
import { evaluateSiliconCubicReference } from '../../ceramics/src/silicon-cubic-reference.ts';
import { sha256Text } from './sha256.ts';

export const siliconCubicDirections = Object.freeze(['100', '110', '111', '311'] as const);
export type SiliconCubicDirection = typeof siliconCubicDirections[number];
export interface SiliconCubicRequest { readonly direction: SiliconCubicDirection }
function reject(code: string): never { throw Object.assign(new Error('Silicon source comparison unavailable.'), { code }); }

/** Fixed source inspection. No caller-supplied stiffness, executable model or specimen authority. */
export async function inspectSiliconCubicReference(text: string, request: SiliconCubicRequest, signal?: AbortSignal) {
  if (signal?.aborted) reject('CANCELLED');
  inspectJson(request, { maxBytes: 128, maxDepth: 2, maxNodes: 4, maxProperties: 1 });
  if (!request || typeof request !== 'object' || Object.keys(request).length !== 1 ||
      !Object.hasOwn(request, 'direction') || !siliconCubicDirections.includes(request.direction)) reject('VALIDATION_FAILED');
  const direction = request.direction;
  const comparison = await evaluateSiliconCubicReference(text, sha256Text);
  if (signal?.aborted) reject('CANCELLED');
  const row = comparison.results.find(item => item.direction.join('') === direction);
  if (!row) reject('COVERAGE_UNAVAILABLE');
  return { kind: 'silicon-cubic-source-comparison' as const, direction, source: comparison.reference.source,
    stiffnessGPa: comparison.reference.stiffnessGPa, result: row,
    scope: comparison.scope, experimentalValidation: false as const, scientificAdmission: false as const };
}
