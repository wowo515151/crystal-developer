import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertPublicElectronicInventory, projectPublicElectronicBaseline } from '../scripts/public-electronic-rights-projection.mjs';

test('public electronic qualification rejects held or changed source identities', () => {
  const source = JSON.parse(readFileSync(new URL('../electronic-pipeline/fixtures/baseline-728871/library.json', import.meta.url), 'utf8'));
  const { datasets, withheld } = projectPublicElectronicBaseline(source);
  const manifest = { datasets: [...datasets, { id: 'cafes-fixture', providerId: 'cafes-qm9-spatial' }],
    publicAvailability: { profile: 'al-only-v1', withheld } };
  assert.doesNotThrow(() => assertPublicElectronicInventory(manifest));
  const changed = structuredClone(manifest);
  changed.datasets.push(source.datasets.find(item => item.id === 'materialscloud-nio-down-projectors'));
  assert.throws(() => assertPublicElectronicInventory(changed));
  const missing = structuredClone(manifest);
  missing.publicAvailability.withheld.pop();
  assert.throws(() => assertPublicElectronicInventory(missing));
});

test('both hosted workflows require controlled static checks before publication', () => {
  for (const file of ['dataviewer-pages.yml', 'dataviewer-public-full-verify.yml']) {
    const workflow = readFileSync(new URL('../.github/workflows/' + file, import.meta.url), 'utf8');
    const step = workflow.match(/- name: Qualify controlled DataViewer and electronic field controls[^\n]*\n([\s\S]*?)(?=      - name:)/u);
    assert.ok(step, file);
    assert.match(step[1], /DATAVIEWER_VERIFY_SCOPE: controlled-static/u);
    assert.match(step[1], /node --test tests\/public-controlled-browser-wiring\.test\.mjs/u);
    assert.match(step[1], /node scripts\/check-dataviewer\.mjs/u);
    assert.match(step[1], /node scripts\/check-lattice-electronic\.mjs/u);
    assert.ok(workflow.indexOf('node scripts/check-browser-solvers.mjs') < step.index);
  }
});

test('controlled browser outages cannot suppress subsequent PubChem fixtures', () => {
  const verifier = readFileSync(new URL('../scripts/check-lattice-electronic.mjs', import.meta.url), 'utf8');
  const empty = verifier.indexOf('const emptyFixtureUrl =');
  const outage = verifier.indexOf('const errorFixture =');
  const partial = verifier.indexOf('const partialPubChemCidsUrl =');
  const rateLimit = verifier.indexOf('const rateLimitCid =');
  const reload = verifier.indexOf('await page.reload(', rateLimit);
  assert.ok(empty >= 0 && outage > empty && partial > outage && rateLimit > partial && reload > rateLimit);
  assert.match(verifier.slice(outage, partial), /errorFixture = route => route\.fulfill\(\{ status: 500/u);
});
