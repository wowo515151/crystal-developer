import test from 'node:test';
import assert from 'node:assert/strict';
import { createOptimadeClient, optimadeProviders } from '../dataviewer/clients/optimade.mjs';
import { parseXYZ } from '../dataviewer/crystal/lattice.mjs';

const provider = optimadeProviders['optimade-mp'];
const cell = [[4, 0, 0], [0, 4, 0], [0, 0, 4]];
const positions = [[1.2345678901234567, 1.25e-7, '-NEGATIVE-ZERO'], [2, -1.23456789, Number.MIN_VALUE]];
function record() {
  return { data: { id: 'precise-entry', attributes: {
    chemical_formula_descriptive: 'Si2', chemical_formula_reduced: 'Si', nsites: 2,
    lattice_vectors: cell, dimension_types: [1, 1, 1], cartesian_site_positions: positions,
    species_at_sites: ['Si', 'Si'], species: [{ name: 'Si', chemical_symbols: ['Si'], concentration: [1] }],
  } } };
}
async function load(payload, requested = 'precise-entry', transform = text => text) {
  return createOptimadeClient(provider).load(requested, { fetchImpl: async url => {
    const parsed = new URL(url);
    assert.equal(parsed.origin, new URL(provider.base).origin);
    assert.equal(parsed.pathname, `/v1/structures/${requested}`);
    const json = JSON.stringify(payload).replace('"-NEGATIVE-ZERO"', '-0');
    return new Response(transform(json), { headers: { 'content-type': 'application/json' } });
  } });
}

test('normalized XYZ round-trips parsed finite Cartesian numbers with source context', async () => {
  const loaded = await load(record());
  const rows = loaded.data.trimEnd().split('\n').slice(2).map(row => row.split(' '));
  assert.deepEqual(rows.map(row => row[0]), ['Si', 'Si']);
  assert.deepEqual(rows.map(row => row.slice(1).map(Number)), [
    [1.2345678901234567, 1.25e-7, -0], [2, -1.23456789, Number.MIN_VALUE],
  ]);
  assert.equal(rows[1][1], '2.000000');
  assert.equal(loaded.id, 'precise-entry'); assert.equal(loaded.source, provider.id);
  assert.equal(loaded.license, provider.license); assert.equal(loaded.format, 'xyz');
  assert.equal(loaded.metadata.coordinateUnits, 'angstrom');
  assert.deepEqual(loaded.metadata.latticeVectors, cell); assert.deepEqual(loaded.metadata.dimensionTypes, [1, 1, 1]);
  assert.equal(loaded.metadata.retrievalMode, 'record-endpoint');
  assert.equal(new URL(loaded.sourceUrl).pathname, '/v1/structures/precise-entry');
  assert.match(loaded.metadata.description, /not the original provider JSON/u);
  // The owned XYZ grammar accepts the emitted decimal/exponent tokens. Its periodic
  // coordinate conversion is a separate operation and does not preserve raw tokens.
  assert.equal(parseXYZ(loaded.data, { latticeVectors: cell }).sites.length, 2);
});

test('exact identity, ordered species and finite-coordinate checks still reject invalid records', async () => {
  const wrong = record(); wrong.data.id = 'different-entry';
  await assert.rejects(load(wrong), /ID did not match/u);
  const disordered = record(); disordered.data.attributes.species[0].concentration = [0.5];
  await assert.rejects(load(disordered), /disordered or non-element/u);
  await assert.rejects(load(record(), 'precise-entry', text => text.replace('1.2345678901234567', '1e999')), /invalid or missing.*atom positions/u);
});

test('fractional positions retain the existing Cartesian conversion before serialization', async () => {
  const payload = record(); delete payload.data.attributes.cartesian_site_positions;
  payload.data.attributes.fractional_site_positions = [[0.123456789, 0, 0], [0.5, 0.25, 0]];
  const loaded = await load(payload);
  const firstX = Number(loaded.data.split('\n')[2].split(' ')[1]);
  assert.equal(firstX, 0.123456789 * 4);
  assert.match(loaded.metadata.description, /derived from fractional positions/u);
});
