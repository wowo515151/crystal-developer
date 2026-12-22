import { parseJSON, fail, freeze } from '../../imports/src/json.ts';
import { deriveCubicDirectionalYoung } from './cubic-directional.ts';
import type { HashText } from './elastic.ts';

/** Identity of the attributed JSON transcription, not a hash of the article. */
export const siliconCubicReferenceSHA256 = '065bee2d02b3bf201ce483ea9bc2dedf9488dd42ca3ead1c389df22e367369c8';

interface Reference {
  id: string; source: { temperatureK: number | null }; stiffnessGPa: { c11: number; c12: number; c44: number };
  publishedYoungGPa: { direction: number[]; value: number }[];
}

/** Evaluate the published silicon inputs, retaining the source's rounded comparison values.
 * The caller supplies exact UTF-8 text and a SHA-256 function. No experimental admission.
 */
export async function evaluateSiliconCubicReference(text: string, hash: HashText) {
  if (typeof text !== 'string' || text.length > 4096 || await hash(text) !== siliconCubicReferenceSHA256) fail('silicon.referenceIdentity');
  const reference = parseJSON(text) as Reference;
  const { c11, c12, c44 } = reference.stiffnessGPa;
  const results = [];
  for (const reported of reference.publishedYoungGPa) {
    const derived = await deriveCubicDirectionalYoung({ schemaVersion: 1, frame: 'conventional-cubic-crystal-axes',
      stiffness: { c11: c11 * 1e9, c12: c12 * 1e9, c44: c44 * 1e9, unit: 'Pa' }, direction: reported.direction,
      source: { id: reference.id, version: '2014-table-equations-transcription-1', sha256: siliconCubicReferenceSHA256,
        temperatureK: reference.source.temperatureK } }, hash);
    results.push({ direction: reported.direction, publishedGPa: reported.value, derived,
      differenceGPa: derived.youngPa / 1e9 - reported.value });
  }
  return freeze({ reference, results, scope: 'published-calculation-comparison-only', experimentalValidation: false, scientificAdmission: false });
}
