import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { getCuratedExample, publicSolverList } from '../dataviewer/solvers/registry.mjs';

const fixture = (path, expectedSha256) => {
  const bytes = readFileSync(new URL(path, import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expectedSha256);
  return JSON.parse(bytes.toString('utf8'));
};
const huckel = fixture('./fixtures/huckel-analytic-reference.json', '7eb7010c75245975a308371a6315303c15c95428a4ddfb1b8f5ddd3f7a5483ac');
const gnm = fixture('./fixtures/first-party-gnm-cube-reference.json', '729f70f4059ad2b1a4f65917de302507404dd018f25e62931ef8215d38a1354a');
const anmBytes = readFileSync(new URL('./fixtures/first-party-anm-tetrahedron-reference.json', import.meta.url));
assert.equal(createHash('sha256').update(anmBytes).digest('hex'), '91c84fb9700f0a151305a8c60eda1948cacd6145d5351fd3ff9297d397cbf4f1');
const anm = JSON.parse(anmBytes.toString('utf8'));
const distanceBytes = readFileSync(new URL('./fixtures/first-party-distance-geometry-reference.json', import.meta.url));
assert.equal(createHash('sha256').update(distanceBytes).digest('hex'), '7e84e828c01534609edacc3fbe7c7bc6167480ec438fae4f59eec335306efb44');
const distance = JSON.parse(distanceBytes.toString('utf8'));

test('script list exposes exactly the ten curated inputs matching frozen references', () => {
  const routes = new Map(publicSolverList().map(entry => [entry.id, entry]));
  const expected = [
    ['huckel-pi', huckel.cases.filter(item => ['benzene-c6-cycle', 'open-c6-zigzag-chain'].includes(item.input.name))],
    ['first-party-gnm', gnm.cases.filter(item => ['cube-edges-cutoff-4-1', 'cube-distance-1-or-2-cutoff-5-5'].includes(item.input.name))],
    ['first-party-anm', anm.positiveCases],
    ['first-party-distance-geometry', distance.positiveCases],
  ];
  let count = 0;
  for (const [routeId, cases] of expected) {
    const route = routes.get(routeId);
    assert.ok(route, `route ${routeId} is registered`);
    assert.equal(route.examples.length, cases.length);
    for (const fixtureCase of cases) {
      const listed = route.examples.find(item => item.id === fixtureCase.input.name);
      assert.ok(listed, `${routeId} lists ${fixtureCase.input.name}`);
      assert.deepEqual(listed.input, fixtureCase.input);
      count++;
    }
  }
  assert.equal(count, 10);
  const allListed = publicSolverList().flatMap(route => route.examples.map(item => `${route.id}:${item.id}`)).sort();
  assert.deepEqual(allListed, [
    'first-party-anm:anm-tetrahedron-full-gamma1', 'first-party-anm:anm-tetrahedron-full-gamma2',
    'first-party-gnm:cube-distance-1-or-2-cutoff-5-5', 'first-party-gnm:cube-edges-cutoff-4-1',
    'first-party-distance-geometry:regular-tetrahedron', 'first-party-distance-geometry:planar-square',
    'first-party-distance-geometry:collinear-three', 'first-party-distance-geometry:regular-tetrahedron-scale2',
    'huckel-pi:benzene-c6-cycle', 'huckel-pi:open-c6-zigzag-chain',
  ].sort(), 'only the ten explicitly reviewed examples are listed');
  assert.deepEqual(routes.get('huckel-pi').inputExample, routes.get('huckel-pi').examples[0].input);
  assert.deepEqual(routes.get('first-party-gnm').inputExample, routes.get('first-party-gnm').examples[0].input);
  assert.deepEqual(routes.get('first-party-anm').inputExample, routes.get('first-party-anm').examples[0].input);
  assert.deepEqual(routes.get('first-party-distance-geometry').inputExample, routes.get('first-party-distance-geometry').examples[0].input);
  routes.get('huckel-pi').examples[0].input.coordinatesAngstrom[0][0] = 999;
  assert.equal(publicSolverList().find(entry => entry.id === 'huckel-pi').examples[0].input.coordinatesAngstrom[0][0], 1.4,
    'mutating script-list output must not change the registry example');
});

test('getCuratedExample returns fresh input copies and rejects unknown IDs', () => {
  const first = getCuratedExample('first-party-gnm', 'cube-distance-1-or-2-cutoff-5-5');
  assert.equal(first.label, 'Cube · 24 contacts (5.5 Å cutoff)');
  first.input.coordinatesAngstrom[0][0] = 999;
  first.input.cutoffAngstrom = 99;
  const second = getCuratedExample('first-party-gnm', 'cube-distance-1-or-2-cutoff-5-5');
  assert.equal(second.input.coordinatesAngstrom[0][0], -2.711136697446);
  assert.equal(second.input.cutoffAngstrom, 5.5);
  assert.equal(getCuratedExample('unknown-route', 'benzene-c6-cycle'), null);
  assert.equal(getCuratedExample('huckel-pi', 'not-curated'), null);
});
