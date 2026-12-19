import test from 'node:test';
import assert from 'node:assert/strict';
import { completeCurrentProjectRead, isRenderedProjectCurrent } from '../../apps/headless/src/project-caller-context.ts';

function deferredRead() {
  let finish;
  const promise = new Promise(resolve => { finish = resolve; });
  return { promise, finish };
}

test('a pending project read publishes once when its context remains current', async () => {
  const deferred = deferredRead();
  let published = 0;
  const result = completeCurrentProjectRead(() => true, () => deferred.promise, () => { published++; });
  assert.equal(published, 0);
  const structure = { id: 'structure:one' };
  deferred.finish(structure);
  assert.equal(await result, structure);
  assert.equal(published, 1);
});

test('disposal or revision change withholds a pending study result and publication', async () => {
  for (const change of ['dispose', 'revision', 'project']) {
    const deferred = deferredRead();
    let disposed = false, id = 'project:one', revision = 1, published = 0;
    const current = () => !disposed && isRenderedProjectCurrent('project:one', 1, id, revision);
    const result = completeCurrentProjectRead(current, () => deferred.promise, () => { published++; });
    if (change === 'dispose') disposed = true;
    if (change === 'revision') revision = 2;
    if (change === 'project') id = 'project:two';
    deferred.finish({ id: 'structure:old' });
    await assert.rejects(result, { code: 'REVISION_CONFLICT' });
    assert.equal(published, 0);
  }
});

test('an already stale caller never starts a read or publishes', async () => {
  let started = 0, published = 0;
  await assert.rejects(completeCurrentProjectRead(() => false, async () => { started++; }, () => { published++; }),
    { code: 'REVISION_CONFLICT' });
  assert.equal(started, 0);
  assert.equal(published, 0);
});

test('a failed read never publishes', async () => {
  let published = 0;
  await assert.rejects(completeCurrentProjectRead(() => true, async () => { throw new Error('source unavailable'); }, () => { published++; }),
    /source unavailable/);
  assert.equal(published, 0);
});
