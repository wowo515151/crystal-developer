import test from 'node:test';
import assert from 'node:assert/strict';
import { managedOperationIds } from './prepare-managed-handoff.mjs';

const first = { target: 'management/tasks/CD-089.html', revision: 7, old: 'a'.repeat(64), next: 'b'.repeat(64) };
const second = { ...first, target: 'management/tasks/CD-093.html' };

test('equal revisions on different targets produce stable distinct native-compatible IDs', () => {
  const ids = managedOperationIds('conformance16-review', [first, second]);
  assert.notEqual(ids[0], ids[1]);
  assert.match(ids[0], /^[A-Za-z0-9][A-Za-z0-9._-]{7,127}$/);
  assert.deepEqual(managedOperationIds('conformance16-review', [second, first]), [...ids].reverse());
  assert.notEqual(managedOperationIds('conformance16-review', [{ ...first, next: 'c'.repeat(64) }])[0], ids[0]);
});

test('rejects duplicate targets and malformed paths before publication', () => {
  assert.throws(() => managedOperationIds('review', [first, { ...first, target: first.target.toUpperCase() }]), /Duplicate operation target/);
  for (const target of ['../Root.html', '/Root.html', 'C:/Root.html', 'management\\Root.html'])
    assert.throws(() => managedOperationIds('review', [{ ...first, target }]), /Invalid operation row/);
  assert.throws(() => managedOperationIds('invalid namespace', [first]), /Invalid operation namespace/);
});
