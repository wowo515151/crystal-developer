import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkNist3452TableFitConsistency, nist3452PrintedConsistencyTolerance } from '../packages/chains/src/nist-srm3452-table-fit-check.ts';

const text = readFileSync('packages/thermoelectric/data/nist-srm3452-2021.json', 'utf8');
const result = await checkNist3452TableFitConsistency(text);
assert.equal(result.rows.length, 13);
assert.equal(result.rows[0].temperatureK, 295);
assert.equal(result.rows.at(-1).temperatureK, 900);
assert.equal(result.toleranceMicroVPerK, nist3452PrintedConsistencyTolerance);
assert.equal(result.independentValidation, false);
assert.equal(result.scientificAdmission, false);
for (const row of result.rows) {
  assert.equal(row.certified.coverageFactor, 2);
  assert.ok(row.certified.expanded > 0);
}
await assert.rejects(checkNist3452TableFitConsistency('{}'), {code:'DATA_CORRUPT'});
const cancelled = new AbortController(); cancelled.abort();
await assert.rejects(checkNist3452TableFitConsistency(text, cancelled.signal), {code:'CANCELLED'});
console.log(JSON.stringify({sourceSHA256:result.sourceSHA256, scope:result.scope,
  toleranceMicroVPerK:result.toleranceMicroVPerK, consistent:result.consistent,
  rows:result.rows.map(({temperatureK,differenceMicroVPerK,sameTable,withinPrintedRounding}) =>
    ({temperatureK,differenceMicroVPerK,sameTable,withinPrintedRounding})), scientificAdmission:false}));
assert.equal(result.consistent, true, 'Printed table and fit exceed the predeclared rounding bound');
