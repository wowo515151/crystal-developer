import { createHash } from 'node:crypto';
import { searchCodCrystals, selectCodPeriodicGeometry } from '../packages/data/src/cod-crystal-lookup.mjs';

// Public inorganic formula only. Inspect at most five distinct returned IDs.
const rows = await searchCodCrystals('MgO');
const ids = [...new Set(rows.map(row => row.id))].sort().slice(0, 5);
const results = [];
for (const id of ids) {
  const { record, decision } = await selectCodPeriodicGeometry({ id, formula: 'MgO' });
  results.push({
    id, sourceUrl: record.sourceUrl, retrievedAt: record.retrievedAt,
    apiVersion: record.apiVersion, rightsStatus: 'provider-declared-review-required',
    eligible: decision.eligible, reasons: decision.reasons,
    representationSHA256: createHash('sha256').update(JSON.stringify(record.sourceFields)).digest('hex'),
    siteCount: decision.geometry?.elements.length ?? null,
  });
}
const evidence = { schema: 1, revision: process.env.GITHUB_SHA, formula: 'MgO',
  criterion: 'first five lexically sorted distinct returned COD IDs; full 3D ordered geometry',
  returned: rows.length, inspected: results.length, eligible: results.filter(row => row.eligible).length, results };
console.log(JSON.stringify(evidence));
if (!evidence.eligible) process.exitCode = 1;
