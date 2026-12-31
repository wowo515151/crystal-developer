import test from 'node:test';
import { search } from '../dataviewer/clients/pubchem.mjs';
import { withPendingLookup, requireCancelledSearch } from '../scripts/controlled-cancellation.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertPublicElectronicInventory, projectPublicElectronicBaseline } from '../scripts/public-electronic-rights-projection.mjs';

test('controlled cancellation holds exactly one local fixture until the UI cancels', async () => {
  const url = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/controlled-cancel-fixture/cids/JSON';
  const events = [];
  let handler;
  const page = {
    url: () => 'http://localhost:8080/dataviewer/',
    async route(matches, callback) {
      assert.equal(matches(new URL(this.url())), false);
      assert.equal(matches(new URL(url)), true);
      handler = callback;
    },
    async unroute(matches, callback) {
      assert.equal(callback, handler);
      handler = null;
      events.push('removed');
    }
  };
  const lookup = address => handler({
    request: () => ({ url: () => address, method: () => 'GET' }),
    abort: async reason => { events.push(reason); }
  });
  await withPendingLookup(page, async wait => {
    await lookup(url);
    await wait();
    assert.deepEqual(events, []);
    events.push('cancel');
  });
  assert.deepEqual(events, ['cancel', 'aborted', 'removed']);
  await assert.rejects(withPendingLookup(page, async wait => {
    await lookup(url + '?unexpected');
    await wait();
  }), /Unexpected controlled cancellation request/);
  assert.deepEqual(events.slice(-2), ['blockedbyclient', 'removed']);
  await assert.rejects(withPendingLookup(page, async wait => {
    await lookup(url);
    await lookup(url);
    await wait();
  }), /Unexpected controlled cancellation request/);
  assert.deepEqual(events.slice(-3), ['blockedbyclient', 'aborted', 'removed']);
  await assert.rejects(withPendingLookup(page, async wait => {
    await lookup(url);
    await wait();
    throw new Error('cancel button unavailable');
  }), /cancel button unavailable/);
  assert.deepEqual(events.slice(-2), ['aborted', 'removed']);
  await assert.rejects(withPendingLookup(page, wait => wait(), 10), /Missing controlled cancellation lookup/);
  assert.equal(handler, null);
});

test('controlled search must settle promptly after Cancel while the request is still held', async () => {
  const ready = { evaluate: fn => fn({ settled:Promise.resolve() }) };
  await requireCancelledSearch(ready);
  const stalled = { evaluate: () => new Promise(() => {}) };
  await assert.rejects(requireCancelledSearch(stalled, 10), { name:'TimeoutError' });
  const failed = { evaluate: async () => { throw new Error('lost browser context'); } };
  await assert.rejects(requireCancelledSearch(failed), /lost browser context/);
});

test('the real name adapter reaches the controlled route and aborts without a response', async () => {
  const controller = new AbortController();
  const lookup = Promise.withResolvers();
  const fetchImpl = (url, init) => {
    lookup.resolve({ url, signal:init.signal });
    return new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason), { once:true });
    });
  };
  const settled = assert.rejects(search('controlled-cancel-fixture', { signal:controller.signal, fetchImpl }),
    error => error.kind === 'aborted');
  try {
    const { url, signal } = await Promise.race([lookup.promise, settled.then(() => assert.fail('No lookup'))]);
    assert.equal(url, 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/controlled-cancel-fixture/cids/JSON');
    assert.equal(signal.aborted, false);
    controller.abort();
    await requireCancelledSearch({ evaluate: fn => fn({ settled }) });
    assert.equal(signal.aborted, true);
  } finally {
    controller.abort();
    await settled;
  }
});

test('the desktop verifier waits for search completion before releasing the controlled route', () => {
  const source = readFileSync(new URL('../scripts/check-dataviewer.mjs', import.meta.url), 'utf8');
  const click = source.indexOf("page.locator('#cancel-search').click(");
  const settled = source.indexOf('await requireCancelledSearch(search);', click);
  const dispose = source.indexOf('await search.dispose()', click);
  assert.ok(click >= 0 && settled > click && dispose > settled);
});

test('both controlled Pages verifiers wait for the lookup before clicking Cancel', () => {
  for (const file of ['check-dataviewer.mjs', 'check-lattice-electronic.mjs']) {
    const source = readFileSync(new URL('../scripts/' + file, import.meta.url), 'utf8');
    const start = source.indexOf('await withPendingLookup(page, async waitForLookup => {');
    const query = source.indexOf("'controlled-cancel-fixture'", start);
    const held = source.indexOf('await waitForLookup();', query);
    const click = source.indexOf("page.locator('#cancel-search').click(", held);
    assert.ok(start >= 0 && query > start && held > query && click > held, file);
    assert.doesNotMatch(source.slice(start, click), /setTimeout|waitForTimeout|route\.fulfill/u);
  }
});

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

test('controlled partial failures and live searches select the all-source button rendered by the viewer', () => {
  const viewer = readFileSync(new URL('../dataviewer/app.mjs', import.meta.url), 'utf8');
  const label = viewer.match(/allName\.textContent = '([^']+)'/u)?.[1];
  assert.equal(label, 'All searchable sources');
  for (const [name, count] of [['lattice-electronic', 2], ['electronic-ui-matrix', 1], ['molecule-matrix', 1]]) {
    const verifier = readFileSync(new URL(`../scripts/check-${name}.mjs`, import.meta.url), 'utf8');
    const selections = [...verifier.matchAll(/page\.locator\('#source-list \.source-row'\)\.filter\(\{ hasText: '([^']+)' \}\)/gu)];
    assert.deepEqual(selections.map(match => match[1]), Array(count).fill(label), name);
    if (name === 'lattice-electronic') assert.ok(verifier.includes(`sourceSelection: '${label}'`));
  }
});
