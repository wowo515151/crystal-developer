import test from 'node:test';
import assert from 'node:assert/strict';
import { getDeclaredMgoRecoveryRoute, projectDeclaredMgoRecovery } from '../packages/sdk/src/mgo-recovery-projection-native.mjs';
import { dispatchMgoRecoveryProjectionAgent } from '../packages/sdk/src/mgo-recovery-projection-agent.mjs';

test('source-bound constituent projection remains conditional', async () => {
  const route = await getDeclaredMgoRecoveryRoute();
  const input = { routeReference: { id: route.id, bindingSHA256: route.bindingSHA256 },
    feed: { status: 'user-assumption', material: 'Teioualt dolomite ore', basis: 'MgO-mass-in-dolomite-ore',
      value: '100', unit: 'kg', rationale: 'Illustrative constituent mass only' },
    productBasis: 'MgO-mass-in-synthesized-powder' };
  const result = await projectDeclaredMgoRecovery(input);
  assert.deepEqual(result.modeledRecoveredMgO, { value: '97.2', unit: 'kg', basis: input.productBasis });
  assert.equal(result.reported.recoveryRate.value, '97.2');
  assert.equal(result.reported.source.license, 'CC BY-SA 4.0');
  assert.equal(result.acceptedProductMass, null);
  assert.equal(result.totalPowderMass, null);
  assert.equal(result.manufacturingCost, null);
  assert.equal(result.energy, null);
  assert.equal(result.physicalQualification, false);
  const grams = await projectDeclaredMgoRecovery({ ...input, feed: { ...input.feed, value: '100000', unit: 'g' } });
  assert.deepEqual(grams.modeledRecoveredMgO, result.modeledRecoveredMgO);
  const envelope = { protocolVersion: 1, requestId: 'request:projection', method: 'materials.mgoRecovery.project', arguments: [input] };
  const dispatched = JSON.parse(await dispatchMgoRecoveryProjectionAgent(JSON.stringify(envelope)));
  assert.equal(dispatched.ok, true);
  assert.deepEqual(dispatched.value, result);
  const routeReply = JSON.parse(await dispatchMgoRecoveryProjectionAgent(JSON.stringify({ ...envelope,
    method: 'materials.mgoRecovery.route', arguments: [] })));
  assert.equal(routeReply.value.bindingSHA256, route.bindingSHA256);
  for (const bad of [
    { ...input, routeReference: { ...input.routeReference, id: 'unknown' } },
    { ...input, routeReference: { ...input.routeReference, bindingSHA256: '0'.repeat(64) } },
    { ...input, productBasis: 'accepted-powder-mass' },
    ...[{ material: 'Mg(OH)2' }, { basis: 'total-ore-mass' }, { status: 'unknown' }, { unit: 'mol' },
      { value: '-1' }, { value: '0' }, { value: '1e3' }, { value: '1000000000001' },
      { rationale: '' }].map(change => ({ ...input, feed: { ...input.feed, ...change } })),
    { ...input, extra: true },
  ]) {
    await assert.rejects(projectDeclaredMgoRecovery(bad));
    const reply = JSON.parse(await dispatchMgoRecoveryProjectionAgent(JSON.stringify({ ...envelope, arguments: [bad] })));
    assert.equal(reply.ok, false);
    assert.equal(reply.error.code, 'VALIDATION_FAILED');
  }
  const controller = new AbortController(); controller.abort();
  await assert.rejects(projectDeclaredMgoRecovery(input, controller.signal), { code: 'CANCELLED' });
  const cancelled = JSON.parse(await dispatchMgoRecoveryProjectionAgent(JSON.stringify(envelope), controller.signal));
  assert.equal(cancelled.error.code, 'CANCELLED');
});
