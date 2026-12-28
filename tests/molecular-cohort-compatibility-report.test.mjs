import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const inventory = JSON.parse(readFileSync(new URL('./fixtures/molecular-selection-cohorts.json', import.meta.url), 'utf8'));
const reportPath = new URL('../docs/verification/molecular-cohort-compatibility-20261227.json', import.meta.url);
const commandPath = new URL('../scripts/report-molecular-compatibility-cohorts.mjs', import.meta.url);

test('existing ordered molecular cohorts reproduce count-only SDK and headless results', () => {
  const run = spawnSync(process.execPath, [fileURLToPath(commandPath)], { cwd: fileURLToPath(new URL('..', import.meta.url)),
    encoding: 'utf8', timeout: 10000, windowsHide: true });
  assert.equal(run.status, 0, run.stderr);
  const generated = JSON.parse(run.stdout);
  const retained = JSON.parse(readFileSync(reportPath, 'utf8'));
  assert.deepEqual(generated, retained);
  assert.deepEqual(generated.orderedCohorts.map(group => group.cohortClass), ['discovery', 'holdout']);
  assert.deepEqual(generated.queryCohorts.map(group => [group.cohortClass, group.queryCount, group.compatibilityRequests]), [
    ['discovery', 16, 0], ['holdout', 16, 0]
  ]);
  for (const group of generated.orderedCohorts) {
    assert.equal(group.requestCount, 3);
    assert.equal(group.counts.retrieved, 0);
    assert.equal(group.counts.eligible, 0);
    assert.equal(group.counts.attempted, 0);
    assert.equal(group.counts.completed, 0);
    assert.deepEqual(group.counts.dispositions, { completed: 0, duplicate: 0, unavailable: 3,
      ineligible: 0, 'identity-conflict': 0, unsupported: 0, 'software-failure': 0, cancelled: 0, pending: 0 });
    assert.deepEqual(group.counts.firstFailures, { SOURCE_RECORD_UNAVAILABLE: 3 });
    assert.deepEqual(group.interfaces, ['sdk.planMolecularCompatibility', 'headless.molecular-compatibility.inspect']);
    assert.equal(group.interfaces.length, 2, 'report denominator is SDK plus headless');
    assert.equal(group.sdkHeadlessParity, true);
  }
  const requested = generated.orderedCohorts.reduce((total, group) => total + group.requestCount, 0);
  const unavailable = generated.orderedCohorts.reduce((total, group) => total + group.counts.dispositions.unavailable, 0);
  assert.ok(generated.limitations.includes(`${unavailable} of ${requested} existing retained-CID requests are unavailable in the pinned summary; this is local summary coverage, not a claim that a provider has no matching record.`));
  const normalizeQuery = value => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en-US');
  const discoveryQueries = new Set(inventory.queryGroups[0].queries.map(query => normalizeQuery(query.text)));
  assert.equal(inventory.queryGroups[1].queries.some(query => discoveryQueries.has(normalizeQuery(query.text))), false,
    'holdout query text must not repeat discovery text, including case or whitespace variants');
  const text = JSON.stringify(generated);
  for (const group of inventory.retainedCIDBaseline.groups) {
    for (const record of group.records) assert.equal(text.includes(record.label), false);
  }
  for (const group of inventory.queryGroups) {
    for (const query of group.queries) assert.equal(text.includes(query.text), false);
  }
  assert.equal(Object.hasOwn(generated, 'rows'), false);
});
