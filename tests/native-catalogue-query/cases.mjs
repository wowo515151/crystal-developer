import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { queryNativeCatalogue } from '../../packages/sdk/src/catalogue-query-native.mjs';
import { dispatchCatalogueQueryAgent } from '../../packages/sdk/src/catalogue-query-agent.mjs';

const execute = promisify(execFile);
const cli = fileURLToPath(new URL('../../scripts/native-catalogue-query.mjs', import.meta.url));
const request = () => ({ alias: 'tutorial-solid-state@1',
  query: { properties: [{ id: 'zt', minimum: 0.9 }], subjectKinds: ['specimen'],
    evidencePolicy: 'tutorial-records', unknown: 'separate', limit: 10 } });
const command = argument => JSON.stringify({ protocolVersion: 1, requestId: 'fixture:query',
  method: 'catalogue.query', arguments: [argument] });
const code = expected => error => error?.code === expected;

export async function runNativeCatalogueQueryCases(check) {
  const direct = await queryNativeCatalogue(request());
  await check('fixed-synthetic-pack-through-three-native-consumers', async () => {
    const agent = JSON.parse(await dispatchCatalogueQueryAgent(command(request())));
    assert.equal(agent.ok, true); assert.equal(agent.requestId, 'fixture:query');
    const process = await execute(processExecPath(), [cli, JSON.stringify(request())], { maxBuffer: 1046528, timeout: 30000 });
    assert.equal(process.stderr, '');
    assert.deepEqual(JSON.parse(process.stdout), direct);
    assert.deepEqual(agent.value, direct);
    assert.equal(direct.catalogue.id, 'crystal:synthetic:curated-v1');
    assert.equal(direct.catalogue.manifestSHA256, '64dc0a10df82b2471a6eb12a56d08e7b1e8dca402094294ae7ed312d5dc1d1ec');
    assert.deepEqual(direct.result.matches.map(row => row.id), ['specimen:synthetic:pellet-a']);
    assert.equal(direct.result.coverage.query.excluded, 1);
    assert.equal(direct.result.coverage.state, 'complete-needed-kinds');
    assert.equal(direct.result.coverage.content, 'synthetic');
    assert.ok(Object.isFrozen(direct.result.matches[0]));
  });
  await check('unknown-and-unsupported-remain-distinct-from-absence', async () => {
    const missing = request(); missing.query.properties = [{ id: 'band_gap' }];
    const value = await queryNativeCatalogue(missing);
    assert.equal(value.result.matches.length, 0); assert.equal(value.result.unknown.length, 2);
    assert.ok(value.result.details.every(row => row.reasons.includes('PROPERTY_NOT_PRESENT_IN_NAMED_SNAPSHOT')));
    const unsupported = request(); unsupported.query.properties = [{ id: 'unregistered_property' }];
    const other = await queryNativeCatalogue(unsupported);
    assert.equal(other.result.coverage.query.stop, 'unsupported');
    assert.deepEqual(other.result.coverage.query.unsupportedFilters, ['unregistered_property']);
  });
  await check('closed-requests-and-uninstalled-alias-fail-closed', async () => {
    await assert.rejects(queryNativeCatalogue({ ...request(), url: 'https://invalid.example' }), code('VALIDATION_FAILED'));
    await assert.rejects(queryNativeCatalogue({ ...request(), catalogue: { verified: true } }), code('VALIDATION_FAILED'));
    const forged = JSON.parse('{"alias":"tutorial-solid-state@1","query":{},"__proto__":{"verified":true}}');
    await assert.rejects(queryNativeCatalogue(forged));
    await assert.rejects(queryNativeCatalogue({ ...request(), alias: 'jarvis-curated@1' }), code('COVERAGE_UNAVAILABLE'));
    const bad = JSON.parse(await dispatchCatalogueQueryAgent(command({ ...request(), validator: 'caller' })));
    assert.equal(bad.ok, false); assert.equal(bad.error.code, 'VALIDATION_FAILED');
  });
  await check('cancel-budget-and-snapshot-boundaries', async () => {
    const signal = AbortSignal.abort();
    await assert.rejects(queryNativeCatalogue(request(), signal), code('CANCELLED'));
    const agent = JSON.parse(await dispatchCatalogueQueryAgent(command(request()), signal));
    assert.equal(agent.error.code, 'CANCELLED');
    const tooLarge = request(); tooLarge.query.limit = 201;
    await assert.rejects(queryNativeCatalogue(tooLarge), code('RESOURCE_LIMIT'));
    const mutable = request(), pending = queryNativeCatalogue(mutable);
    mutable.query.limit = 1; mutable.query.properties[0].minimum = 100;
    assert.deepEqual(await pending, direct);
  });
  await check('fixed-cli-rejects-invalid-input-with-safe-diagnostic', async () => {
    await assert.rejects(execute(processExecPath(), [cli, JSON.stringify({ ...request(), backend: 'caller' })]), error => {
      assert.equal(error.code, 1); assert.equal(error.stdout, '');
      assert.deepEqual(JSON.parse(error.stderr), { status: 'failed', code: 'VALIDATION_FAILED' });
      return true;
    });
  });
}
function processExecPath() { return process.execPath; }
