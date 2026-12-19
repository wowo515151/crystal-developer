import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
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
    const html = await page.text();
    assert.match(html, /Local research hub/);
    assert.match(html, /href="\/pubchem-picker"/);
    assert.match(html, /href="\/apps\/web\/chain-f\/index.html"/);
    const picker = await fetch(base + '/pubchem-picker', { redirect: 'manual' });
    assert.equal(picker.status, 302);
    assert.equal(picker.headers.get('location'), '/apps/web/pubchem-picker/index.html');
    assert.deepEqual(await (await fetch(base + '/picker-capabilities')).json(), { stageChainA: true });
    assert.equal((await fetch(base + '/apps/web/pubchem-picker/index.html')).status, 200);
    assert.equal((await fetch(base + '/apps/web/chain-f/index.html')).status, 200);
    const cases = await fetch(base + '/chain-f/cases');
    assert.equal(cases.status, 200);
    const choices = await cases.json();
    assert.deepEqual(choices.map(choice => choice.source.studyId),
      ['synthetic:reference:pellet-a','synthetic:reference:pellet-b']);
    assert.ok(choices.every(choice => Array.isArray(choice.unknowns)));
    const deniedRun = await fetch(base + '/chain-f/run', { method: 'POST',
      headers: { origin: 'https://example.test', 'content-type': 'application/json' },
      body: JSON.stringify({ studyId: choices[0].source.studyId, unknowns: [] }) });
    assert.equal(deniedRun.status, 400);
    assert.equal((await fetch(base + '/chain-a')).status, 503);
    for (const route of ['/retained-cohort.json','/apps/web/chain-a/index.html','/README.md','/proxy','/packages/../../.git/config','/?path=README.md'])
      assert.equal((await fetch(base + route)).status, 404, route);
    assert.equal((await fetch(base + '/', { method: 'POST' })).status, 404);
    for (const route of ['/apps/web/chain-e/index.html','/apps/web/chain-campaign/index.html']) assert.equal((await fetch(base + route)).status, 200);
  });
  await assert.rejects(() => createResearchHubServer('{"schemaVersion":1,"records":[]}'));
});
test('a superseded live stage ends with 409 and cannot replace the newer capture', { timeout: 8000 }, async () => {
  const server = await createResearchHubServer();
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const received = once(server, 'request');
  let first;
  try {
    const firstResult = new Promise((resolve, reject) => {
      first = httpRequest(origin + '/stage-chain-a', { method: 'POST',
        headers: { origin, 'content-type': 'application/json' }, signal: AbortSignal.timeout(5000) }, response => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', chunk => { text += chunk; });
        response.on('end', () => resolve({ status: response.statusCode, text }));
        response.on('error', reject);
      });
      first.on('error', reject);
      first.write(capture.slice(0, 1));
    });
    firstResult.catch(() => {});
    await received;
    const newer = JSON.parse(capture);
    newer.records[0].unavailable.message = 'Newer synthetic capture';
    const response = await fetch(origin + '/stage-chain-a', { method: 'POST',
      headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(newer), signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 200);
    first.end(capture.slice(1));
    const older = await firstResult;
    assert.equal(older.status, 409);
    assert.match(older.text, /superseded/);
    assert.deepEqual(await (await fetch(origin + '/retained-cohort.json')).json(), newer);
  } finally {
    first?.destroy();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test('explicit offline cohort and focused browser module graphs use the fixed host', async () => {
  await withHub(capture, async base => {
    const redirect = await fetch(base + '/chain-a', { redirect: 'manual' });
    assert.equal(redirect.status, 302); assert.equal(redirect.headers.get('location'), '/apps/web/chain-a/index.html');
    assert.deepEqual(await (await fetch(base + '/retained-cohort.json')).json(), JSON.parse(capture));
    const denied = await fetch(base + '/stage-chain-a', { method: 'POST',
      headers: { origin: 'https://example.test', 'content-type': 'application/json' }, body: capture });
    assert.equal(denied.status, 403);
    assert.deepEqual(await (await fetch(base + '/retained-cohort.json')).json(), JSON.parse(capture));
    const queue = ['chain-a','chain-e','chain-f','chain-campaign','pubchem-picker'].map(view => base + '/apps/web/' + view + '/entry.mjs');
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
