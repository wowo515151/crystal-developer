import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runOpenChemLibMMFF94 } from '../dataviewer/solvers/adapters/openchemlib-adapter.mjs';

test('parallel adapter remains reachable and honors pre-abort without a solver', async () => {
  const signal = AbortSignal.abort();
  await assert.rejects(runOpenChemLibMMFF94({ parallelCaptures: [{}, {}] }, { signal }),
    error => error.name === 'AbortError');
  await assert.rejects(runOpenChemLibMMFF94({ parallelCaptures: [{}] }), TypeError);
});

test('DataViewer copy policy retains the parallel module and fixed host', () => {
  const builder = readFileSync(new URL('../scripts/build-dataviewer-site.mjs', import.meta.url), 'utf8');
  const held = builder.match(/const HELD_SOURCE_PROTOTYPE_FILES = Object\.freeze\(\[([\s\S]*?)\]\);/);
  assert.ok(held);
  assert.match(builder, /cpSync\(path\.join\(root, 'dataviewer'\), path\.join\(dist, 'dataviewer'\)/);
  for (const name of ['openchemlib-adapter.mjs', 'openchemlib-captured-parallel.mjs', 'chain-b-captured-browser-host.mjs']) {
    const relative = 'solvers/adapters/' + name;
    assert.ok(readFileSync(new URL('../dataviewer/' + relative, import.meta.url)).length);
    assert.ok(!held[1].includes("'" + relative + "'"));
  }
});
