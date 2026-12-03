import test from 'node:test';
import assert from 'node:assert/strict';
import { formatRetryDelay, formatSourceFailure, formatSourceFailures, searchableSources, sourceQueryHint } from '../dataviewer/source-status.mjs';
import { DataSourceError } from '../dataviewer/clients/http.mjs';

const sources = [
  { id: 'pubchem', name: 'PubChem' },
  { id: 'rcsb-pdb', name: 'RCSB Protein Data Bank' },
  { id: 'optimade-aflow', name: 'AFLOW' },
];

test('only live supported providers remain selectable', () => {
  assert.deepEqual(searchableSources([
    { id: 'live' },
    { id: 'unsupported', supported: false },
    { id: 'unavailable', available: false },
    { id: 'both', supported: false, available: false },
  ]).map(source => source.id), ['live']);
});

test('source guidance gives provider-specific exact query types and examples', () => {
  assert.match(sourceQueryHint(sources[0]), /water, H2O, 2244/);
  assert.match(sourceQueryHint(sources[1]), /1CRN/);
  assert.match(sourceQueryHint(sources[1]), /switch to full-text mode/);
  assert.match(sourceQueryHint(sources[1], true), /listed separately/);
  assert.match(sourceQueryHint({ id: 'optimade-example', queryTypes: ['reduced formula'], examples: ['C', 'SiO2'] }), /C, SiO2/);
});

test('retry guidance is bounded and human readable', () => {
  assert.equal(formatRetryDelay(0), 'Retry is permitted now.');
  assert.equal(formatRetryDelay(1), 'Retry after about 1 second.');
  assert.equal(formatRetryDelay(90_000), 'Retry after about 2 minutes.');
  assert.equal(formatRetryDelay(7 * 24 * 60 * 60 * 1000), 'Retry after 24 hours or later.');
});

test('HTTP error kinds keep access, network, conformer, and rate-limit meanings distinct', () => {
  const rate = formatSourceFailure({ source: 'pubchem', error: { kind: 'rate-limit', retryAfterMs: 65_000 } }, sources);
  assert.match(rate, /PubChem: The provider rate-limited/);
  assert.match(rate, /Retry after about 2 minutes/);
  assert.match(rate, /No automatic retry was made/);

  const authentication = formatSourceFailure({ source: 'pubchem', error: { kind: 'authentication' } }, sources);
  assert.match(authentication, /does not collect credentials/);
  assert.doesNotMatch(authentication, /API key is missing/i);

  const denied = formatSourceFailure({ source: 'rcsb-pdb', error: { kind: 'access-denied' } }, sources);
  assert.match(denied, /denied access/);
  assert.doesNotMatch(denied, /API key is missing/i);

  const network = formatSourceFailure({ source: 'optimade-aflow', error: { kind: 'network' } }, sources);
  assert.match(network, /connectivity and CORS causes cannot be distinguished/);
  assert.doesNotMatch(network, /rate-limit|rate limit reached/i);

  const conformer = formatSourceFailure({ source: 'pubchem', error: { kind: 'missing-conformer' } }, sources);
  assert.match(conformer, /no 3D conformer/);
});

test('typed missing-representation errors retain their classification over an HTTP 404 cause', () => {
  const cause = new DataSourceError('pubchem', 'record or endpoint not found', { status: 404, kind: 'not-found' });
  const missingRepresentation = new DataSourceError('pubchem', '3D and 2D representations unavailable', {
    status: 404, kind: 'missing-conformer', cause,
  });
  const direct = formatSourceFailure(missingRepresentation, sources);
  assert.match(direct, /no 3D conformer and no usable 2D depiction/);
  assert.doesNotMatch(direct, /record or endpoint was not found/);

  const aggregate = formatSourceFailure({ source: 'pubchem', error: missingRepresentation }, sources);
  assert.match(aggregate, /no 3D conformer and no usable 2D depiction/);
  assert.doesNotMatch(aggregate, /record or endpoint was not found/);
});

test('multiple source failures are capped with an accurate remainder', () => {
  const errors = ['a', 'b', 'c', 'd'].map(source => ({ source, error: { kind: 'timeout', message: 'timeout' } }));
  const result = formatSourceFailures(errors, [], 2);
  assert.equal(result.messages.length, 2);
  assert.equal(result.remainder, 2);
  assert.match(result.text, /2 more source errors not shown/);
});
