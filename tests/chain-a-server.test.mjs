import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createChainAServer } from '../scripts/serve-chain-a.mjs';

test('fixed local routes serve the same first-party browser modules', async () => {
  const server = await createChainAServer(JSON.stringify({ schemaVersion: 1, records: [
    { cid: '962', unavailable: { code: 'SYNTHETIC', message: 'Synthetic server test' } },
    { cid: '241', unavailable: { code: 'SYNTHETIC', message: 'Synthetic server test' } }
  ] }));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    for (const route of ['/', '/apps/web/chain-a/entry.mjs', '/retained-cohort.json', '/packages/chains/src/chain-a-controller.ts',
      '/packages/chains/src/chain-a-study.ts', '/packages/chains/src/chain-a.ts', '/packages/chains/src/chain-executor.ts', '/packages/chains/src/sha256.ts',
      '/packages/contracts/src/json.ts', '/packages/imports/src/json.ts', '/packages/runner/src/scheduler.ts',
      '/packages/projects/src/owned-project-contracts.ts', '/packages/projects/src/store.ts',
      '/packages/projects/src/research-package.ts',
      '/dataviewer/solvers/adapters/first-party-pair-distance-histogram-core.mjs',
      '/dataviewer/solvers/adapters/first-party-pair-distance-histogram-contract.mjs',
      '/dataviewer/solvers/adapter-contract.mjs', '/dataviewer/solvers/adapters/molstar-view-contract.mjs']) {
      const response = await fetch(base + route);
      assert.equal(response.status, 200, route);
      assert.ok((await response.text()).length > 0);
    }
    assert.equal((await fetch(base + '/README.md')).status, 404);
    assert.equal((await fetch(base + '/', { method: 'POST' })).status, 404);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
