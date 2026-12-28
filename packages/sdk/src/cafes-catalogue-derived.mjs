export { listNativeCafesCatalogueFields, inspectNativeCafesCatalogueField, inspectNativeCafesCatalogueFieldParity }
  from '../../../apps/headless/src/native-cafes-catalogue-derived.mjs';
import { buildNativeCafesCatalogueParityPlan } from '../../../apps/headless/src/native-cafes-catalogue-derived.mjs';
import { reduceCafesParityReceipts } from '../../data/src/cafes-parity-reduction.mjs';
export async function reduceNativeCafesCatalogueParityReceipts(receipts, signal) {
  return reduceCafesParityReceipts(await buildNativeCafesCatalogueParityPlan(signal), receipts);
}
import { listNativeCafesCatalogueFields } from '../../../apps/headless/src/native-cafes-catalogue-derived.mjs';
import { matchCafesFields } from '../../data/src/cafes-catalogue-selection.mjs';

export async function findNativeCafesCatalogueFields(query, signal) {
  if (signal?.aborted) throw Object.assign(Error('Cancelled'), { code: 'CANCELLED' });
  matchCafesFields([], query);
  const selection = { ...query };
  const rows = await listNativeCafesCatalogueFields(signal);
  if (signal?.aborted) throw Object.assign(Error('Cancelled'), { code: 'CANCELLED' });
  const { matches, compatible } = matchCafesFields(rows, selection);
  return { total: rows.length, matched: matches.length, compatible, availability: 'metadata-only' };
}
