import { inspectJson } from '../../contracts/src/json.ts';
import { deriveIsotropicElasticity, type CeramicContext } from '../../ceramics/src/elastic.ts';
import { evaluateSiliconCubicReference, siliconCubicReferenceSHA256 } from '../../ceramics/src/silicon-cubic-reference.ts';
import { sha256Text } from './sha256.ts';

/** Ideal random-orientation aggregate estimates, not properties of a measured specimen.
 * NISTIR 6944 (2003), equations 20–22, https://nvlpubs.nist.gov/nistpubs/Legacy/IR/nistir6944.pdf
 * Hill arithmetic mean: Ledbetter and Reed, JPCRD 2 (1973), §5, doi:10.1063/1.3253127.
 */
export async function estimateSiliconAggregate(text: string, request: unknown, signal?: AbortSignal) {
  const reject = (code: string): never => { throw Object.assign(Error('Aggregate estimate unavailable.'), { code }); };
  if (signal?.aborted) reject('CANCELLED');
  inspectJson(request, { maxBytes: 128, maxDepth: 3, maxNodes: 5, maxProperties: 1 });
  if (!request || typeof request !== 'object' || Array.isArray(request) || Object.keys(request).length !== 1 ||
      !Object.hasOwn(request, 'averaging') || !['voigt','reuss','hill'].includes((request as { averaging: string }).averaging))
    reject('VALIDATION_FAILED');
  const averaging = (request as { averaging: 'voigt' | 'reuss' | 'hill' }).averaging;
  const { reference } = await evaluateSiliconCubicReference(text, sha256Text);
  if (signal?.aborted) reject('CANCELLED');
  const { c11, c12, c44 } = reference.stiffnessGPa;
  const mu1 = (c11 - c12) / 2, mu2 = c44, bulk = (c11 + 2 * c12) / 3;
  if (![mu1, mu2, bulk].every(x => Number.isFinite(x) && x > 0)) reject('VALIDATION_FAILED');
  const voigt = (2 * mu1 + 3 * mu2) / 5;
  const reuss = 5 / (2 / mu1 + 3 / mu2);
  const hill = (voigt + reuss) / 2;
  const context: CeramicContext = {
    subject: { kind: 'structure', id: 'ideal-random-aggregate:zhang-2014-silicon' },
    method: { id: 'cubic-voigt-reuss-hill', version: '1' },
    thermodynamic: { kind: 'temperature-unspecified' }, form: 'ideal-random-orientation-aggregate', averaging
  };
  const provenance = { origin: 'declared-model', sourceId: reference.id,
    sourceVersion: '2014-table-equations-transcription-1', sourceSHA256: siliconCubicReferenceSHA256 };
  const term = (id: string, value: number) => ({ id, version: '1', status: 'known', value: value * 1e9,
    unit: 'Pa', context, provenance, uncertainty: { kind: 'unknown' } });
  const shear = { voigt, reuss, hill }[averaging];
  const derived = await deriveIsotropicElasticity({ schemaVersion: 1, bulk: term('bulk', bulk),
    shear: term('shear', shear), density: null }, sha256Text);
  if (signal?.aborted) reject('CANCELLED');
  return { kind: 'source-bound-silicon-aggregate-estimate' as const, averaging, source: reference.source,
    sourceSHA256: siliconCubicReferenceSHA256, stiffnessGPa: reference.stiffnessGPa,
    estimatesGPa: { bulk, voigt, reuss, hill }, derived,
    assumption: 'ideal-random-orientation-aggregate' as const, temperatureK: null,
    specimenIdentity: 'unknown' as const, scientificAdmission: false as const, experimentalValidation: false as const,
    density: 'not-predicted' as const, strength: 'not-predicted' as const };
}
