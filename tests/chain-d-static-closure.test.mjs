import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createChainDServer, chainDStaticFiles, chainDContentSecurityPolicy } from '../scripts/serve-chain-d.mjs';

test('Chain D serves the fixed runtime module closure', async () => {
  const server = createChainDServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const allowed = new Set(chainDStaticFiles);
  try {
    for (const path of chainDStaticFiles) {
      const response = await fetch(origin + '/' + path);
      assert.equal(response.status, 200, path);
      assert.equal(response.headers.get('content-security-policy'), chainDContentSecurityPolicy);
      const body = await response.text();
      if (!/\.(mjs|ts)$/.test(path)) continue;
      for (const [, specifier] of body.matchAll(/^\s*(?:import|export)\s+(?:[^;]*?\sfrom\s+)?['"]([^'"]+)['"]/gm)) {
        assert.ok(specifier.startsWith('.'), path + ': external import');
        const target = new URL(specifier, origin + '/' + path).pathname.slice(1);
        assert.ok(allowed.has(target), path + ' -> ' + target);
      }
    }
    assert.equal((await fetch(origin + '/packages/data/src/not-allowed.mjs')).status, 404);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
