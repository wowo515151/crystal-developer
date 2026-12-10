import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calculateFirstPartyFractionalPhaseSum } from '../dataviewer/solvers/adapters/first-party-fractional-phase-sum-core.mjs';
import { buildFirstPartyFractionalPhaseSumResult } from '../dataviewer/solvers/adapters/first-party-fractional-phase-sum-result.mjs';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';

const checker = readFileSync(new URL('../scripts/check-browser-solvers.mjs', import.meta.url), 'utf8').replace(/\r\n/gu, '\n');
const fixture = JSON.parse(readFileSync(new URL('./fixtures/first-party-fractional-phase-sum-reference.json', import.meta.url), 'utf8'));

function actualCheckerPredicates() {
  const declarations = Array.from(checker.matchAll(/^const fractionalPhaseSummaryPattern = (\/((?:\\.|[^/])+)\/[a-z]*);$/gmu));
  assert.equal(declarations.length, 1, 'extract exactly one literal checker predicate; do not evaluate checker source');
  assert.match(checker, /assert\.match\(human\.summary, fractionalPhaseSummaryPattern\)/u,
    'the actual route check must apply the extracted pattern to its produced summary');
  const tuplePredicateLines = checker.split('\n').filter(line => line.includes('assert.match(human.summary, new RegExp(')
    && line.includes('integer index') && line.includes("fixtureCase.input.millerIndices.join(', ')"));
  assert.equal(tuplePredicateLines.length, 1,
    'the actual route check must also apply one exact request-tuple predicate');
  const literal = declarations[0][1];
  const lastSlash = literal.lastIndexOf('/');
  const flags = literal.slice(lastSlash + 1);
  assert.equal(flags, 'u', 'checker predicate uses only the expected Unicode regular-expression flag');
  const shape = new RegExp(literal.slice(1, lastSlash), flags);
  return {
    shape,
    accepts(summary, millerIndices) {
      const exactTuple = new RegExp(`integer index \\(${millerIndices.join(', ')}\\)`, 'u');
      return shape.test(summary) && exactTuple.test(summary);
    },
  };
}

test('actual checker summary predicate accepts all five mapped producer outputs and rejects stale or unrelated text', () => {
  const predicate = actualCheckerPredicates();
  for (const item of fixture.cases) {
    const produced = calculateFirstPartyFractionalPhaseSum(item.input);
    const mapped = validateSolverResult(buildFirstPartyFractionalPhaseSumResult(item.input, produced));
    assert.equal(predicate.accepts(mapped.summary, item.input.millerIndices), true,
      `${item.id}: actual mapped producer summary matches both browser-checker assertions`);
    const tuple = `(${item.input.millerIndices.join(', ')})`;
    const changedTuple = `(${item.input.millerIndices[0] + 1}, ${item.input.millerIndices[1]}, ${item.input.millerIndices[2]})`;
    assert.equal(predicate.accepts(mapped.summary.replace(tuple, changedTuple), item.input.millerIndices), false,
      `${item.id}: wrong displayed index tuple is rejected by the complete checker predicate`);
  }
  const staleLowercase = /^finite dimensionless complex phase sum for \d+ caller-defined generic points at integer index \(-?\d+, -?\d+, -?\d+\)\.$/u;
  const actual = validateSolverResult(buildFirstPartyFractionalPhaseSumResult(fixture.cases[0].input,
    calculateFirstPartyFractionalPhaseSum(fixture.cases[0].input))).summary;
  assert.equal(staleLowercase.test(actual), false, 'stale lower-case predicate must not become the consumer contract');
  assert.equal(predicate.accepts(actual, [fixture.cases[0].input.millerIndices[0] + 1,
    ...fixture.cases[0].input.millerIndices.slice(1)]), false, 'a request with the wrong tuple is rejected');
  assert.equal(predicate.accepts('unrelated summary text', [0, 0, 0]), false);
  assert.equal(predicate.accepts(`${actual} trailing text`, fixture.cases[0].input.millerIndices), false);
});

