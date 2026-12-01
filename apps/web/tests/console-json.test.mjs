import test from 'node:test';
import assert from 'node:assert/strict';
import { parseConsoleJSON, ConsoleJSONError, consoleLimits, consoleResponseText } from '../src/console-json.ts';

const rejected = (text, code) => assert.throws(() => parseConsoleJSON(text), error => error instanceof ConsoleJSONError && error.code === code);
test('ordinary Unicode JSON survives without execution or numeric conversion of exact strings', () => {
  const value = { protocolVersion: 1, requestId: 'test:1', method: 'setSource', arguments: { source: 'const label = "🧪";\n', exact: '123.00000000000000000001' } };
  assert.deepEqual(parseConsoleJSON(JSON.stringify(value)), value);
});
test('duplicate keys are rejected at every level including Unicode escape aliases', () => {
  rejected('{"method":"getSource","method":"getInputs"}', 'INVALID_REQUEST');
  rejected('{"method":"getSource","\\u006dethod":"getInputs"}', 'INVALID_REQUEST');
  rejected('{"arguments":{"x":1,"x":2}}', 'INVALID_REQUEST');
});
test('invalid JSON grammar and host-code text cannot become a command', () => {
  for (const text of ['', '(() => 42)()', '{"x":1,}', '[1,]', 'true false', '01', '"\\q"', '{"x":NaN}']) rejected(text, 'INVALID_REQUEST');
});
test('UTF8 request byte ceiling is checked even below textarea character ceiling', () => {
  rejected(JSON.stringify({ text: 'é'.repeat(consoleLimits.requestBytes / 2) }), 'RESOURCE_LIMIT');
  rejected(' '.repeat(consoleLimits.requestBytes + 1), 'RESOURCE_LIMIT');
});
test('nesting array and property ceilings reject bounded but excessive requests', () => {
  rejected('['.repeat(66) + '0' + ']'.repeat(66), 'RESOURCE_LIMIT');
  rejected(JSON.stringify(Array(10001).fill(0)), 'RESOURCE_LIMIT');
  rejected(JSON.stringify(Object.fromEntries(Array.from({ length: 1025 }, (_, index) => ['x' + index, 0]))), 'RESOURCE_LIMIT');
  rejected(JSON.stringify(Array.from({ length: 101 }, () => Array(1000).fill(0))), 'RESOURCE_LIMIT');
});
test('nonfinite numbers prototype names and lone surrogates are never normalized into JSON wire', () => {
  rejected('1e999', 'SERIALIZATION_INVALID');
  rejected('{"__proto__":{}}', 'SERIALIZATION_INVALID');
  rejected('"\\ud800"', 'SERIALIZATION_INVALID');
});
test('response formatting preserves exact bounded data and rejects non-JSON values', () => {
  const value = { protocolVersion: 1, requestId: 'test:2', ok: true, value: { exact: '0.00000000000000000001', unknown: { status: 'unknown', reasons: ['synthetic'] } } };
  assert.deepEqual(JSON.parse(consoleResponseText(value)), value);
  assert.throws(() => consoleResponseText({ ...value, value: Infinity }));
});
