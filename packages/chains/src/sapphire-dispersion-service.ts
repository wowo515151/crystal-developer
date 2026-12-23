import { evaluateSapphireDispersion } from '../../applications/src/sapphire-dispersion.ts';
import { sha256Text } from './sha256.ts';
import { inspectJson } from '../../contracts/src/json.ts';
export async function evaluateSapphireIndices(text: string, request: unknown, signal?: AbortSignal) {
  const active = () => { if (signal?.aborted) throw Object.assign(Error('Evaluation cancelled.'), { code: 'CANCELLED' }); };
  active(); const value = await evaluateSapphireDispersion(text, request, sha256Text); active(); return value;
}

/** Screen a requested use against the source's principal-index scope.
 * A matching nominal source context never establishes a specimen or device.
 */
export async function assessSapphireSourceUse(text: string, raw: unknown, signal?: AbortSignal) {
  inspectJson(raw, { maxBytes: 512, maxDepth: 3, maxNodes: 16, maxProperties: 8 });
  const fields = ['wavelengthNm', 'temperatureC', 'polarization', 'geometry', 'form', 'property'];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length !== fields.length ||
      !fields.every(key => Object.hasOwn(raw, key))) throw Object.assign(Error('Invalid sapphire use context.'), { code: 'VALIDATION_FAILED' });
  const request = { ...(raw as Record<string, unknown>) };
  const choice = (key: string, values: string[]) => typeof request[key] === 'string' && values.includes(request[key] as string);
  if (!choice('polarization', ['ordinary', 'extraordinary', 'unspecified']) ||
      !choice('geometry', ['propagation-perpendicular-to-c', 'arbitrary-angle', 'unspecified']) ||
      !choice('form', ['synthetic-sapphire', 'polycrystal', 'film', 'unspecified']) ||
      !choice('property', ['principal-index', 'extinction', 'damage-threshold', 'continuous-band'])) {
    throw Object.assign(Error('Invalid sapphire use context.'), { code: 'VALIDATION_FAILED' });
  }
  const indices = await evaluateSapphireIndices(text, { wavelengthNm: request.wavelengthNm, temperatureC: request.temperatureC }, signal);
  const reasons: string[] = [];
  if (request.polarization === 'unspecified') reasons.push('PRINCIPAL_POLARIZATION_REQUIRED');
  if (request.geometry !== 'propagation-perpendicular-to-c') reasons.push('PROPAGATION_GEOMETRY_UNMATCHED');
  if (request.form !== 'synthetic-sapphire') reasons.push('SOURCE_FORM_UNMATCHED');
  if (request.property !== 'principal-index') reasons.push('REQUESTED_PROPERTY_NOT_IN_SOURCE');
  const selectedIndex = reasons.length ? null : request.polarization === 'ordinary' ? indices.ordinary : indices.extraordinary;
  return { indices, use: Object.freeze(request), applicability: Object.freeze({
    status: reasons.length ? 'not-established' : 'nominal-source-only', reasons: Object.freeze(reasons), selectedIndex,
    specimenIdentity: 'unknown', deviceQualification: false, scientificAdmission: false,
  }) };
}
