import { inspectJson } from '../../contracts/src/json.ts';
import { canonical, freeze, fail } from '../../imports/src/json.ts';
import type { HashText } from './elastic.ts';

/** Linear cubic elasticity in conventional crystal axes. No aggregate or specimen inference.
 * Zhang et al. (2014), doi:10.1107/S1600577514004962, equations (2), (3), (5b), (6).
 */
export async function deriveCubicDirectionalYoung(raw: unknown, hash: HashText) {
  inspectJson(raw, { maxBytes: 4096, maxDepth: 5, maxNodes: 64, maxArrayLength: 3, maxProperties: 8 });
  const input = freeze(JSON.parse(JSON.stringify(raw))) as {
    schemaVersion: number; frame: string; stiffness: { c11: number; c12: number; c44: number; unit: string };
    direction: number[]; source: { id: string; version: string; sha256: string; temperatureK: number | null };
  };
  const fields = (value: unknown, keys: string[]) => {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) fail('cubic.fields');
  };
  fields(input, ['schemaVersion','frame','stiffness','direction','source']);
  if (input.schemaVersion !== 1 || input.frame !== 'conventional-cubic-crystal-axes') fail('cubic.frame', 'UNSUPPORTED_CAPABILITY');
  fields(input.stiffness, ['c11','c12','c44','unit']); fields(input.source, ['id','version','sha256','temperatureK']);
  const { c11, c12, c44, unit } = input.stiffness;
  if (unit !== 'Pa') fail('cubic.unit', 'UNSUPPORTED_CAPABILITY');
  // Restrict numerical range and require positive-definite cubic stiffness.
  if (![c11,c12,c44].every(x => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= 1e20) ||
      c11 <= 0 || c44 <= 0 || c11 - c12 <= 0 || c11 + 2*c12 <= 0) fail('cubic.stability');
  if (!Array.isArray(input.direction) || input.direction.length !== 3 ||
      !input.direction.every(x => Number.isSafeInteger(x) && Math.abs(x) <= 1000000) || input.direction.every(x => x === 0)) fail('cubic.direction');
  const source = input.source;
  if (typeof source.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,159}$/.test(source.id) ||
      typeof source.version !== 'string' || !source.version.trim() || source.version.length > 160 ||
      typeof source.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(source.sha256) ||
      !(source.temperatureK === null || typeof source.temperatureK === 'number' && Number.isFinite(source.temperatureK) && source.temperatureK > 0)) fail('cubic.source');
  const [h,k,l] = input.direction, norm2 = h*h+k*k+l*l;
  const invariant = (h*h*k*k+k*k*l*l+l*l*h*h)/(norm2*norm2);
  const denominator = (c11-c12)*(c11+2*c12);
  const s11 = (c11+c12)/denominator, s12 = -c12/denominator, s44 = 1/c44;
  const compliance = s11-2*(s11-s12-s44/2)*invariant;
  const youngPa = 1/compliance;
  if (!Number.isFinite(youngPa) || youngPa <= 0) fail('cubic.numeric', 'RESOURCE_LIMIT');
  const inputSHA256 = await hash(canonical(input));
  if (typeof inputSHA256 !== 'string' || !/^[a-f0-9]{64}$/.test(inputSHA256)) fail('cubic.hash');
  return freeze({ method: 'cubic-directional-young-v1', input, inputSHA256, youngPa,
    evidence: 'derived-from-declared-inputs-unverified', scientificAdmission: false, experimentalValidation: false });
}
