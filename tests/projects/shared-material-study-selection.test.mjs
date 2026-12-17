import test from 'node:test';
import assert from 'node:assert/strict';
import { currentFlowSelection } from '../../apps/web/src/shared-material-study-selection.ts';

test('committed input selection waits for matching project readback and rejects collisions', () => {
  const selection = { projectId: 'project:a', revision: 8, id: 'input:a', bindingSHA256: 'a'.repeat(64),
    routeId: 'route:a', routeBindingSHA256: 'b'.repeat(64) };
  const route = { id: selection.routeId, bindingSHA256: selection.routeBindingSHA256 };
  const input = { id: selection.id, projectId: selection.projectId, bindingSHA256: selection.bindingSHA256,
    routeReference: { ...route } };
  const resolve = (project, revision, routeId, routes, inputs) => currentFlowSelection(selection, project, revision, routeId, routes, inputs);
  assert.equal(resolve('project:a', 7, 'route:a', [route], []), undefined);
  assert.equal(resolve('project:a', 8, 'route:a', [route], [input]), input);
  assert.equal(resolve('project:b', 8, 'route:a', [route], [input]), undefined);
  assert.equal(resolve('project:a', 9, 'route:a', [route], [input]), undefined);
  assert.equal(resolve('project:a', 8, 'route:b', [route], [input]), undefined);
  const conflict = { ...input, bindingSHA256: 'c'.repeat(64) };
  assert.equal(resolve('project:a', 8, 'route:a', [route], [conflict]), undefined);
  assert.equal(resolve('project:a', 8, 'route:a', [route], [{ ...input, projectId: 'project:b' }]), undefined);
  for (const inputs of [[conflict, input], [input, conflict], [{ ...input, projectId: 'project:b' }, input]])
    assert.equal(resolve('project:a', 8, 'route:a', [route], inputs), undefined);
  assert.equal(resolve('project:a', 8, 'route:a', [route, { ...route }], [input]), undefined);
  assert.equal(resolve('project:a', 8, 'route:a', [{ ...route, bindingSHA256: 'c'.repeat(64) }], [input]), undefined);
  assert.equal(resolve('project:a', 8, 'route:a', [route], [{ ...input, routeReference: { ...route, bindingSHA256: 'c'.repeat(64) } }]), undefined);
});
