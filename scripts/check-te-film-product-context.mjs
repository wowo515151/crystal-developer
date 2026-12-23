import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { canonical } from '../packages/imports/src/json.ts';
import { compareTeBi2Te3FilmProductContext } from '../packages/sdk/src/te-film-product-context.ts';

assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.RUNNER_OS, 'Linux');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.equal(process.env.GITHUB_WORKFLOW_REF,
  'wowo515151/crystal-developer/.github/workflows/te-film-product-context.yml@refs/heads/main');
assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
assert.match(process.env.EXPECTED_SHA || '', /^[a-f0-9]{40}$/);
assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
assert.equal(process.version, 'v24.22.3');
const match = await compareTeBi2Te3FilmProductContext({ form: 'thin-film', direction: 'out-of-plane', temperatureK: 300 });
assert.equal(match.status, 'source-context-match-only');
assert.equal(match.source.doi, '10.1038/srep19129');
assert.equal(match.source.license, 'CC BY 4.0');
assert.equal(match.manufacturingRoute, 'unknown');
assert.equal(match.acceptedCost, 'unknown');
const mismatch = await compareTeBi2Te3FilmProductContext({ form: 'thermoelectric-leg', direction: 'in-plane', temperatureK: 350 });
assert.equal(mismatch.status, 'abstained');
assert.deepEqual(mismatch.checks, { form: 'mismatch', direction: 'mismatch', temperature: 'unreported' });
await assert.rejects(compareTeBi2Te3FilmProductContext({ form: 'thin-film', direction: 'out-of-plane', temperatureK: -1 }),
  { code: 'VALIDATION_FAILED' });
await assert.rejects(compareTeBi2Te3FilmProductContext({ form: 'thin-film', direction: 'out-of-plane', temperatureK: 300, source: 'caller' }),
  { code: 'VALIDATION_FAILED' });
const hash = v => createHash('sha256').update(canonical(v)).digest('hex');
console.log('TE_FILM_CONTEXT_SUMMARY=' + JSON.stringify({ sourceCommit: process.env.EXPECTED_SHA,
  source: match.source, matched: match.checks, unmatched: mismatch.checks,
  matchSHA256: hash(match), mismatchSHA256: hash(mismatch), invalidRejected: true,
  scientificAdmission: false, productQualification: match.productQualification,
  uniqueSpecimen: match.uniqueSpecimen, manufacturingRoute: match.manufacturingRoute, acceptedCost: match.acceptedCost }));
