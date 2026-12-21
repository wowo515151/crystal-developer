import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectJson, JsonWireError } from '../../packages/contracts/src/json.ts';

const code = (expected: JsonWireError['code']) => (error: unknown) => error instanceof JsonWireError && error.code === expected;
const invalid = (value: unknown) => assert.throws(() => inspectJson(value), code('SERIALIZATION_INVALID'));

test('accepted values match exact compact JSON UTF-8 size without changing data', () => {
  const shared = Object.freeze({ greeting: 'Å🙂\n\u0000"\\', value: -0 });
  const empty = Object.create(null) as Record<string, unknown>;
  empty.ok = true;
  for (const value of [null, false, true, 0, -0, 1e-7, -1e-7, 1e21, 1e308, '', [], {}, empty,
    [shared, shared, 'é', '中\u2028\u2029', '\b\t\r\f\u001f', 1234.25]]) {
    const before = JSON.stringify(value);
    assert.equal(inspectJson(value).bytes, new TextEncoder().encode(before).length);
    assert.equal(JSON.stringify(value), before);
  }
  assert.deepEqual(inspectJson({ a: [null, true] }), { bytes: 17, nodes: 4, depth: 2 });
});

test('rejects non-JSON values, non-plain objects and malformed strings', () => {
  for (const value of [undefined, NaN, Infinity, -Infinity, 1n, () => 1, Symbol('x'),
    new Date(), new Map(), new Set(), new Number(1), new Uint8Array(1),
    '\ud800', '\udc00', 'x\ud800y', ['\udc00'], { '\ud800': 1 }]) invalid(value);
  class Value { answer = 42; }
  class Values extends Array<number> {}
  invalid(new Value()); invalid(new Values());
  invalid({ value: undefined }); invalid([undefined]);
});

test('rejects getters and toJSON without invoking user callbacks', () => {
  let calls = 0;
  const object = Object.defineProperty({}, 'value', { enumerable: true, get() { calls++; return 1; } });
  invalid(object);
  const array = Object.defineProperty([1], '0', { get() { calls++; return 1; } });
  invalid(array);
  invalid({ toJSON() { calls++; return 1; } });
  invalid(Object.defineProperty({}, 'hidden', { get() { calls++; return 1; } }));
  assert.equal(calls, 0);
});

test('rejects cycles but permits repeated noncyclic aliases', () => {
  const self: Record<string, unknown> = {}; self.self = self; invalid(self);
  const a: unknown[] = []; const b = { a }; a.push(b); invalid(a);
  const common = { value: 1 };
  assert.equal(inspectJson([common, common]).nodes, 5);
});

test('rejects forbidden, symbolic, hidden and extra array properties', () => {
  for (const key of ['__proto__', 'prototype', 'constructor']) invalid(JSON.parse('{"' + key + '":1}'));
  invalid({ [Symbol('hidden')]: 1 });
  invalid(Object.defineProperty({}, 'hidden', { value: 1 }));
  invalid(new Array(1));
  const extra = [1] as number[] & { extra?: boolean }; extra.extra = true; invalid(extra);
  const symbolic = [1]; Object.defineProperty(symbolic, Symbol('x'), { value: 1 }); invalid(symbolic);
  const missing = [1, 2]; delete missing[0]; invalid(missing);
});

test('enforces byte, node, depth, array and property budgets at exact boundaries', () => {
  const value = { a: ['🙂'] };
  const stats = inspectJson(value);
  assert.equal(inspectJson(value, { maxBytes: stats.bytes, maxNodes: 3, maxDepth: 2 }).bytes, stats.bytes);
  for (const limits of [{ maxBytes: stats.bytes - 1 }, { maxNodes: 2 }, { maxDepth: 1 },
    { maxArrayLength: 0 }, { maxProperties: 0 }])
    assert.throws(() => inspectJson(value, limits), code('RESOURCE_LIMIT'));
  assert.deepEqual(inspectJson({}, { maxProperties: 0, maxDepth: 0 }), { bytes: 2, nodes: 1, depth: 0 });
  assert.deepEqual(inspectJson([], { maxArrayLength: 0 }), { bytes: 2, nodes: 1, depth: 0 });
  assert.throws(() => inspectJson(null, { maxNodes: 0 }), code('RESOURCE_LIMIT'));
  for (const maxBytes of [-1, 1.5, NaN, Infinity])
    assert.throws(() => inspectJson(null, { maxBytes }), code('SERIALIZATION_INVALID'));
});

test('iterative traversal bounds deep and broad data without stack overflow', () => {
  let deep: unknown = null;
  for (let index = 0; index < 10_000; index++) deep = [deep];
  assert.throws(() => inspectJson(deep), code('RESOURCE_LIMIT'));
  let broad: unknown = null;
  for (let index = 0; index < 10; index++) broad = [broad, ...new Array(9999).fill(null)];
  assert.throws(() => inspectJson(broad), code('RESOURCE_LIMIT'));
  assert.throws(() => inspectJson('x'.repeat(100_000), { maxBytes: 4 }), code('RESOURCE_LIMIT'));
});

test('oversized root and nested arrays reject before enumerating keys', () => {
  let enumerations = 0;
  const large = new Proxy(new Array(10001), {
    ownKeys() { enumerations++; throw Error('unexpected enumeration'); }
  });
  for (const value of [large, { nested: [large] }])
    assert.throws(() => inspectJson(value), code('RESOURCE_LIMIT'));
  assert.equal(enumerations, 0);
});

test('bounded arrays and objects enumerate keys once per wire occurrence', () => {
  let arrays = 0, objects = 0;
  const array = new Proxy([1, 2], { ownKeys(target) { arrays++; return Reflect.ownKeys(target); } });
  const object = new Proxy({ a: array }, { ownKeys(target) { objects++; return Reflect.ownKeys(target); } });
  assert.deepEqual(inspectJson([object, object]), { bytes: 25, nodes: 9, depth: 3 });
  assert.equal(arrays, 2);
  assert.equal(objects, 2);
});
