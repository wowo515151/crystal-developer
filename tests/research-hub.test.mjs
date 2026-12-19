import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createResearchHubServer } from '../scripts/serve-research-hub.mjs';
import { createStaticModuleHandler } from '../scripts/local-static-host.mjs';

const capture = JSON.stringify({ schemaVersion: 1, records: [
  { cid: '962', unavailable: { code: 'SYNTHETIC', message: 'Offline test fixture' } },
  { cid: '241', unavailable: { code: 'SYNTHETIC', message: 'Offline test fixture' } }
] });
async function withHub(input, check) {
  const server = await createResearchHubServer(input); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  try { await check('http://127.0.0.1:' + server.address().port); }
  finally { await new Promise(resolve => server.close(resolve)); }
}
test('fixed host rejects arbitrary paths and unsupported homes', () => {
  for (const file of ['../private.ts','packages/../private.ts','packages/private.exe','/etc/passwd','packages/data.json'])
    assert.throws(() => createStaticModuleHandler([file]), /Invalid fixed/);
  assert.throws(() => createStaticModuleHandler(['packages/example.ts'], 'packages/missing.ts'), /Home/);
});
test('hub without a capture exposes focused views and denies acquisition or private paths', async () => {
  await withHub(undefined, async base => {
    const page = await fetch(base + '/'); assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /connect-src 'self'/);
    assert.match(await page.text(), /Local research hub/);
    assert.equal((await fetch(base + '/chain-a')).status, 503);
    for (const route of ['/retained-cohort.json','/apps/web/chain-a/index.html','/README.md','/proxy','/packages/../../.git/config','/?path=README.md'])
      assert.equal((await fetch(base + route)).status, 404, route);
    assert.equal((await fetch(base + '/', { method: 'POST' })).status, 404);
    for (const route of ['/apps/web/chain-e/index.html','/apps/web/chain-campaign/index.html']) assert.equal((await fetch(base + route)).status, 200);
  });
  await assert.rejects(() => createResearchHubServer('{"schemaVersion":1,"records":[]}'));
});
test('explicit offline cohort and all three browser module graphs use the fixed host', async () => {
  await withHub(capture, async base => {
    const redirect = await fetch(base + '/chain-a', { redirect: 'manual' });
    assert.equal(redirect.status, 302); assert.equal(redirect.headers.get('location'), '/apps/web/chain-a/index.html');
    assert.deepEqual(await (await fetch(base + '/retained-cohort.json')).json(), JSON.parse(capture));
    const queue = ['chain-a','chain-e','chain-campaign'].map(view => base + '/apps/web/' + view + '/entry.mjs');
    const visited = new Set();
    while (queue.length) {
      const url = queue.shift(); if (visited.has(url)) continue; visited.add(url);
      const response = await fetch(url); assert.equal(response.status, 200, url);
      for (const match of (await response.text()).matchAll(/(?:\bfrom\s*|\bimport\s*)['"]([^'"]+)['"]/g)) {
        assert.ok(match[1].startsWith('.'), match[1]);
        const next = new URL(match[1], url); assert.equal(next.origin, base); queue.push(next.href);
      }
    }
    assert.ok(visited.size >= 20);
  });
});
