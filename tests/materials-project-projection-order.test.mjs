import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { inspectProjectionOrder } from '../packages/sdk/src/materials-project-projection-order.mjs';

const example = new URL('../examples/materials-project-band-custody-synthetic/', import.meta.url);
const receipt = new URL('receipt.json', example);
const slice = readFileSync(new URL('slice.json', example), 'utf8');
const input = () => ({ ...JSON.parse(readFileSync(receipt, 'utf8')), sourceText:slice });
const repin = (request, edit) => {
  const data = JSON.parse(request.sourceText);
  edit(data);
  request.sourceText = JSON.stringify(data);
  request.expected.exportSHA256 = createHash('sha256').update(request.sourceText).digest('hex');
};
const report = orderCheck => ({
  orderCheck, sourceVerified:false, rightsVerified:false, modelAdmissionCount:0
});

test('command exposes the axis decision without publishing coordinates or weights', () => {
  const cli = fileURLToPath(new URL('../apps/headless/commands/materials-project-bands.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli,'check-order',fileURLToPath(receipt)], {
    input:slice, encoding:'utf8', timeout:5000
  });
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), report('transpose-distinguished'));
});

test('a saved diagonal agrees before and after transpose, a distinguishing witness rejects the swap', async () => {
  const request = input();
  const second = request.expected.sourceChecks[1];
  request.expected.sourceChecks[1] = {...second, orbital:'px',orbitalIndex:1,sourceOrbitalIndex:3,rawValue:0.9};
  assert.deepEqual(await inspectProjectionOrder(request), report('ambiguous-square'));
  repin(request, data => { data.projections[1][0][0] = [[0.2,0.1],[0.8,0.9]]; });
  assert.deepEqual(await inspectProjectionOrder(request), report('ambiguous-square'));
  request.expected.sourceChecks[1] = second;
  await assert.rejects(inspectProjectionOrder(request), {code:'STALE_SELECTION'});
});

test('missing comparisons and energy-only data remain distinct from unequal axes', async () => {
  const request = input();
  repin(request, data => {
    data.siteIds.push('c');
    data.sourceIndices.sites.push(12);
    for (const row of data.projections[1][0][0]) row.push(0);
  });
  assert.deepEqual(await inspectProjectionOrder(request), report('distinct-axis-lengths'));
  delete request.expected.sourceChecks;
  assert.deepEqual(await inspectProjectionOrder(request), report('missing-source-checks'));
  repin(request, data => {
    data.orbitals = data.projections = data.sourceIndices.orbitals = null;
    delete data.projectorDefinition;
  });
  delete request.expected.projectorDefinition;
  request.selection.siteId = request.selection.orbital = null;
  assert.deepEqual(await inspectProjectionOrder(request), report('energy-only'));
});

test('the diagnostic snapshots the slice before asynchronous digest work', async () => {
  const request = input();
  const inspection = inspectProjectionOrder(request);
  request.sourceText = '{}';
  assert.deepEqual(await inspection, report('transpose-distinguished'));
  await assert.rejects(inspectProjectionOrder(request, AbortSignal.abort()), {code:'CANCELLED'});
});
