import test from 'node:test';
import assert from 'node:assert/strict';
import { currentStructureSelection, retainedStructureSelection } from '../apps/web/src/project-structure-source-state.ts';

const captured = { projectId: 'project:a', revision: 7 };
const record = { projectId: 'project:a', id: 'nomad-structure:entry', recordSHA256: 'a'.repeat(64) };
const result = { projectId: 'project:a', revision: 8, created: true, record };
const current = { projectId: 'project:a', revision: 8 };

test('committed and already-retained references link only to their current saved record', () => {
  const selected = retainedStructureSelection(4, 4, captured, result, current, [record]);
  assert.deepEqual(selected, { kind: 'saved', context: current, requestId: 4, id: record.id });
  assert.equal(currentStructureSelection(selected, current, 4, [record]), record);
  const existing = retainedStructureSelection(4, 4, captured, { ...result, created: false, revision: 7 }, captured, [record]);
  assert.deepEqual(existing, { kind: 'saved', context: captured, requestId: 4, id: record.id });
});

test('newer requests, project switches and unrelated revisions cannot select a retained reference', () => {
  assert.equal(retainedStructureSelection(4, 5, captured, result, current, [record]), undefined);
  assert.equal(retainedStructureSelection(4, 4, captured, result, { ...current, projectId: 'project:b' }, [record]), undefined);
  assert.equal(retainedStructureSelection(4, 4, captured, result, { ...current, revision: 9 }, [record]), undefined);
  assert.equal(retainedStructureSelection(4, 4, captured, { ...result, projectId: 'project:b' }, current, [record]), undefined);
  assert.equal(retainedStructureSelection(4, 4, captured, { ...result, created: false }, current, [record]), undefined);
});

test('missing, conflicting and duplicate saved identities are never linked', () => {
  assert.equal(retainedStructureSelection(4, 4, captured, result, current, []), undefined);
  assert.equal(retainedStructureSelection(4, 4, captured, result, current, [{ ...record, recordSHA256: 'b'.repeat(64) }]), undefined);
  assert.equal(retainedStructureSelection(4, 4, captured, result, current, [{ ...record, projectId: 'project:b' }]), undefined);
  assert.equal(retainedStructureSelection(4, 4, captured, result, current, [record, record]), undefined);
});

test('a duplicate ID cannot hide a conflicting digest or project in either order', () => {
  for (const conflicting of [
    { ...record, recordSHA256: 'b'.repeat(64) },
    { ...record, projectId: 'project:b' },
  ]) {
    for (const saved of [[conflicting, record], [record, conflicting]]) {
      assert.equal(retainedStructureSelection(4, 4, captured, result, current, saved), undefined);
    }
  }
});
