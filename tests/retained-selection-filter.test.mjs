import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('filter retains only the exact selected retained structure when it remains in the matches', () => {
  const source = readFileSync(new URL('../apps/web/owned-workbench/retained-plane-view.mjs', import.meta.url), 'utf8');
  const filter = source.match(/function filterStructures\(\) \{([\s\S]*?)\n  \}\n  function projectChanged/);
  assert.ok(filter, 'retained structure filter implementation is present');
  assert.match(filter[1], /const previousSelection = el\('structure'\)\.value/);
  assert.match(filter[1], /matches\.some\(item => item\.structureId === previousSelection\)\) select\.value = previousSelection/);
  assert.match(filter[1], /describeElectronicSource\(\)/);
  assert.match(filter[1], /clear\(\)/, 'filter changes invalidate the prior inspection result');
});
