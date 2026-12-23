import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calculateFirstPartyFractionalPhaseSum } from '../dataviewer/solvers/adapters/first-party-fractional-phase-sum-core.mjs';
import { buildFirstPartyFractionalPhaseSumResult } from '../dataviewer/solvers/adapters/first-party-fractional-phase-sum-result.mjs';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';

const checker = readFileSync(new URL('../scripts/check-browser-solvers.mjs', import.meta.url), 'utf8').replace(/\r\n/gu, '\n');
const fixture = JSON.parse(readFileSync(new URL('./fixtures/first-party-fractional-phase-sum-reference.json', import.meta.url), 'utf8'));
// Historical source-only predicate for the held prototype summary contract; it is not a browser qualification check.
const fractionalPhaseSummaryPattern = /^Finite dimensionless complex phase sum for \d+ caller-defined generic points at integer index \(-?\d+, -?\d+, -?\d+\)\.$/u;

function mappedSummary(item) {
  const produced = calculateFirstPartyFractionalPhaseSum(item.input);
  return validateSolverResult(buildFirstPartyFractionalPhaseSumResult(item.input, produced)).summary;
}

function matchesHeldSummaryContract(summary, millerIndices) {
  const exactTuple = new RegExp(`integer index \\(${millerIndices.join(', ')}\\)`, 'u');
  return fractionalPhaseSummaryPattern.test(summary) && exactTuple.test(summary);
}

test('held prototype literal summary contract accepts all five mapped producer outputs', () => {
  for (const item of fixture.cases) {
    const summary = mappedSummary(item);
    assert.equal(matchesHeldSummaryContract(summary, item.input.millerIndices), true,
      `${item.id}: mapped producer summary matches the retained literal source-only contract`);
  }
});

test('held prototype literal summary contract rejects stale, mismatched, or unrelated output', () => {
  for (const item of fixture.cases) {
    const summary = mappedSummary(item);
    const tuple = `(${item.input.millerIndices.join(', ')})`;
    const changedTuple = `(${item.input.millerIndices[0] + 1}, ${item.input.millerIndices[1]}, ${item.input.millerIndices[2]})`;
    assert.equal(matchesHeldSummaryContract(summary.replace(tuple, changedTuple), item.input.millerIndices), false,
      `${item.id}: wrong displayed index tuple is rejected`);
  }
  const staleLowercase = /^finite dimensionless complex phase sum for \d+ caller-defined generic points at integer index \(-?\d+, -?\d+, -?\d+\)\.$/u;
  const summary = mappedSummary(fixture.cases[0]);
  assert.equal(staleLowercase.test(summary), false, 'stale lower-case predicate is rejected');
  assert.equal(matchesHeldSummaryContract(summary, [fixture.cases[0].input.millerIndices[0] + 1,
    ...fixture.cases[0].input.millerIndices.slice(1)]), false, 'a request with the wrong tuple is rejected');
  assert.equal(matchesHeldSummaryContract('unrelated summary text', [0, 0, 0]), false);
  assert.equal(matchesHeldSummaryContract(`${summary} trailing text`, fixture.cases[0].input.millerIndices), false);
});

test('fractional phase browser checks stay typed held and absent from passed checks', () => {
  assert.doesNotMatch(checker, /fractionalPhaseSummaryPattern/u, 'the historical predicate is not an active browser-checker binding');
  assert.doesNotMatch(checker, /await openSolver\('first-party-fractional-phase-sum/u,
    'the inactive route is not opened by browser qualification');
  assert.doesNotMatch(checker, /check\('first-party-fractional-phase-sum-/u,
    'prototype qualification IDs are not recorded as passed checks');
  assert.doesNotMatch(checker, /capture\('first-party-fractional-phase-sum/u,
    'the inactive route has no browser screenshot capture');
  assert.match(checker, /assert\.equal\(evidence\.checks\.length, publicProfile \? 181 - OMITTED_CHECKS\.length \+ 2 : 181,/u,
    'held prototype checks do not inflate the passed-check count');
  const heldBlock = checker.match(/const HELD_SPEC_EXCLUDED_CHECK_IDS = new Set\(\[([\s\S]*?)\n\]\);/u)?.[1];
  assert.ok(heldBlock, 'the checker retains a separate typed Spec-held ID set');
  const heldIds = Array.from(heldBlock.matchAll(/'([^']+)'/gu), match => match[1]);
  assert.equal(heldIds.length, 12);
  assert.deepEqual(heldIds.filter(id => id.startsWith('first-party-fractional-phase-sum-')), [
    'first-party-fractional-phase-sum-five-frozen-inputs-exactly-bound',
    'first-party-fractional-phase-sum-five-cases-human-script-api-raw-export-and-scene-match-frozen-references',
    'first-party-fractional-phase-sum-cancel-invalid-after-success-clear-and-replacement',
    'first-party-fractional-phase-sum-same-origin-module-worker-strict-CSP-clean',
  ]);
  assert.match(checker, /for \(const id of HELD_SPEC_EXCLUDED_CHECK_IDS\) recordHeldSpecExcludedCheck\(id\)/u);
  assert.match(checker, /evidence\.heldChecks\.push\(\{ name: id, state: 'held'/u);
});

