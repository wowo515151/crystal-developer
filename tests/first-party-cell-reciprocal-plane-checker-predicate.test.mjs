import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calculateFirstPartyCellReciprocalPlane } from '../dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-core.mjs';
import { buildFirstPartyCellReciprocalPlaneResult } from '../dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-result.mjs';
import { validateFirstPartyCellReciprocalPlaneInput } from '../dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-contract.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/first-party-cell-reciprocal-plane-reference.json', import.meta.url), 'utf8'));
const checkerSource = readFileSync(new URL('../scripts/check-browser-solvers.mjs', import.meta.url), 'utf8');

test('browser checker summary predicate matches actual results for all frozen cell inputs', () => {
  const predicateCalls = [...checkerSource.matchAll(/assert\.match\(human\.summary,\s*new RegExp\(`([^`]+)`\s*,\s*'u'\)\);/gu)];
  assert.equal(predicateCalls.length, 1, 'extract exactly one bounded cell summary predicate from the checker');
  const template = predicateCalls[0][1];
  const tuplePlaceholder = '${fixtureCase.input.millerIndices.join(\', \')}';
  const expectedTemplate = 'Primitive Miller indices \\\\(' + tuplePlaceholder + '\\\\)';
  assert.equal(template, expectedTemplate, 'the checker uses only the expected literal summary prefix, tuple interpolation, and escaped parentheses');

  for (const fixtureCase of fixture.cases) {
    const request = validateFirstPartyCellReciprocalPlaneInput(fixtureCase.input);
    const result = buildFirstPartyCellReciprocalPlaneResult(request, calculateFirstPartyCellReciprocalPlane(request));
    const tuple = request.millerIndices.join(', ');
    const checkerPatternText = template.replace(tuplePlaceholder, tuple).replaceAll('\\\\', '\\');
    const checkerPredicate = new RegExp(checkerPatternText, 'u');
    const staleLowercasePredicate = new RegExp(`primitive Miller indices \\(${tuple}\\)`, 'u');

    assert.match(result.summary, checkerPredicate, `${fixtureCase.id}: actual checker predicate matches the producer summary`);
    assert.doesNotMatch(result.summary, staleLowercasePredicate, `${fixtureCase.id}: old case-sensitive predicate is rejected`);

    const wrongIndices = [...request.millerIndices];
    wrongIndices[0]++;
    const wrongTuplePredicate = new RegExp(`Primitive Miller indices \\(${wrongIndices.join(', ')}\\)`, 'u');
    assert.doesNotMatch(result.summary, wrongTuplePredicate, `${fixtureCase.id}: wrong Miller tuple is rejected`);
    assert.doesNotMatch('Unrelated summary text with no Miller tuple.', checkerPredicate,
      `${fixtureCase.id}: unrelated text is rejected`);
  }
});
