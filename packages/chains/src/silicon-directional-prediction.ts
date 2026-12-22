import { inspectJson } from '../../contracts/src/json.ts';
import { evaluateSiliconCubicReference, siliconCubicReferenceSHA256 } from '../../ceramics/src/silicon-cubic-reference.ts';
import { deriveCubicDirectionalYoung } from '../../ceramics/src/cubic-directional.ts';
import { sha256Text } from './sha256.ts';

function reject(code: string): never { throw Object.assign(Error('Silicon directional prediction unavailable.'), { code }); }

/** Conditional linear-elastic prediction from the pinned single-crystal coefficients.
 * Directions are conventional cubic-axis integer triples. The existing solver normalizes
 * direction cosines internally. The source does not establish temperature or specimen.
 */
export async function predictSiliconDirection(text: string, request: unknown, signal?: AbortSignal) {
  if (signal?.aborted) reject('CANCELLED');
  inspectJson(request, { maxBytes: 256, maxDepth: 3, maxNodes: 8, maxArrayLength: 3, maxProperties: 1 });
  if (!request || typeof request !== 'object' || Array.isArray(request) || Object.keys(request).length !== 1 ||
      !Object.hasOwn(request, 'direction')) reject('VALIDATION_FAILED');
  const direction = (request as { direction: unknown }).direction;
  if (!Array.isArray(direction) || direction.length !== 3 ||
      !direction.every(x => Number.isSafeInteger(x) && Math.abs(x) <= 1000000) || direction.every(x => x === 0)) reject('VALIDATION_FAILED');
  const selected = direction.slice();
  const { reference } = await evaluateSiliconCubicReference(text, sha256Text);
  if (signal?.aborted) reject('CANCELLED');
  const c = reference.stiffnessGPa;
  const prediction = await deriveCubicDirectionalYoung({ schemaVersion: 1, frame: 'conventional-cubic-crystal-axes',
    stiffness: { c11: c.c11 * 1e9, c12: c.c12 * 1e9, c44: c.c44 * 1e9, unit: 'Pa' }, direction: selected,
    source: { id: reference.id, version: '2014-table-equations-transcription-1',
      sha256: siliconCubicReferenceSHA256, temperatureK: reference.source.temperatureK } }, sha256Text);
  if (signal?.aborted) reject('CANCELLED');
  return { kind: 'source-bound-silicon-directional-prediction' as const, direction: selected,
    source: reference.source, stiffnessGPa: c, prediction,
    scope: 'single-crystal-linear-elasticity-conditional' as const, scientificAdmission: false as const,
    experimentalValidation: false as const, specimenIdentity: 'unknown' as const,
    temperatureK: null, strength: 'not-predicted' as const, density: 'not-predicted' as const };
}
