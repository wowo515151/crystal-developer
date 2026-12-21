import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
let phase = 'BOOTSTRAP';
try {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(process.env.RUNNER_OS, 'Linux');
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
  assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
  assert.equal(process.version, 'v24.22.3');
  assert.ok(!process.env.NODE_OPTIONS && !process.env.NODE_PATH);
  const root = realpathSync(process.cwd());
  const bytes = readFileSync('solver-pipeline/hosted-ranking-workflow/runtime-graph.json');
  assert.equal(sha(bytes), process.env.PROFILE_SHA256);
  const graph = JSON.parse(bytes), allowed = new Map();
  assert.equal(graph.schema, 1);
  for (const [name, digest] of Object.entries(graph.files)) {
    assert.match(name, /^(packages|scripts|tests)\/[A-Za-z0-9_./-]+\.(ts|mjs)$/);
    assert.ok(!name.split('/').includes('..'));
    const file = path.join(root, name);
    assert.ok(lstatSync(file).isFile() && realpathSync(file) === file);
    assert.equal(sha(readFileSync(file)), digest);
    allowed.set(file, digest);
  }
  const builtins = new Set(['node:assert/strict','node:crypto','node:fs','node:module','node:path','node:url']);
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (specifier.startsWith('node:')) { assert.ok(builtins.has(specifier)); return next(specifier, context); }
      assert.ok(specifier.startsWith('.') || specifier.startsWith('file:'));
      const result = next(specifier, context);
      assert.ok(result.url.startsWith('file:') && allowed.has(path.resolve(fileURLToPath(result.url))));
      return result;
    },
    load(url, context, next) {
      if (url.startsWith('node:')) { assert.ok(builtins.has(url)); return next(url, context); }
      const file = path.resolve(fileURLToPath(url));
      assert.ok(allowed.has(file)); assert.equal(sha(readFileSync(file)), allowed.get(file));
      return next(url, context);
    }
  });
  try {
    const local = name => import(pathToFileURL(path.join(root, name)).href);
    const { rankNativeCandidates } = await local('packages/sdk/src/ranking-native.mjs');
    const { dispatchRankingAgent } = await local('packages/sdk/src/ranking-agent.mjs');
    const { request, minimum } = await local('tests/ranking/fixtures.ts');
    const call = async (q, signal) => JSON.parse(await dispatchRankingAgent(JSON.stringify({
      protocolVersion: 1, requestId: 'request:ranking', method: 'ranking.evaluate', arguments: [q],
    }), signal));
    phase = 'CONSTRAINTS';
    const q = request([[1], [3], [4]]);
    q.constraints = [minimum('2')];
    q.rows[2].properties[0].record.value = { kind: 'scalar', value: { status: 'unknown', reasons: ['No measurement'] } };
    const result = await rankNativeCandidates(q);
    assert.deepEqual(result.targets[0].rows.map(r => r.checks[0].check.status), ['fail','pass','unknown']);
    assert.deepEqual(result.targets[0].frontier, ['row:1']);
    phase = 'PARITY';
    const response = await call(q);
    assert.equal(response.ok, true); assert.deepEqual(response.value, result);
    phase = 'IMPOSSIBLE';
    const impossible = structuredClone(q); impossible.constraints = [minimum('100')];
    const none = await rankNativeCandidates(impossible);
    assert.deepEqual(none.targets[0].frontier, []);
    assert.deepEqual(none.targets[0].rows.map(r => r.checks[0].check.status), ['fail','fail','unknown']);
    phase = 'CONTEXT';
    const mismatch = request([[1]]); mismatch.metrics[0].query.unit = 'J';
    const incompatible = await rankNativeCandidates(mismatch);
    assert.equal(incompatible.targets[0].rows[0].category, 'incompatible');
    assert.deepEqual(incompatible.targets[0].frontier, []);
    phase = 'CANCEL';
    const abort = new AbortController(); abort.abort();
    const cancelled = await rankNativeCandidates(q, abort.signal);
    assert.equal(cancelled.state, 'cancelled'); assert.equal(cancelled.targets[0].frontier, null);
    assert.equal((await call(q, abort.signal)).error.code, 'CANCELLED');
    phase = 'REJECT';
    const invalid = structuredClone(q); invalid.maxWork = 0;
    assert.equal((await call(invalid)).ok, false);
    const forged = JSON.parse(await dispatchRankingAgent(JSON.stringify({
      protocolVersion: 1, requestId: 'request:ranking', method: 'ranking.execute', arguments: [q],
    })));
    assert.equal(forged.ok, false);
  } finally { hook.deregister(); }
  console.log('RANKING_WORKFLOW_PASSED');
} catch {
  console.log('RANKING_PHASE_' + phase + '_FAILED');
  process.exitCode = 1;
}
