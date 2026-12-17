import test from 'node:test';
import assert from 'node:assert/strict';
import { FinancialArithmetic } from '../../packages/economics/src/decimal.ts';
import { RationalArithmetic } from '../../packages/core/src/rational.ts';
import { EconomicsEngine } from '../../packages/economics/src/evaluate.ts';
import { costScenario } from './fixtures.ts';

test('native financial arithmetic retains decimal strings and rounds half-even', () => {
  const m = new FinancialArithmetic();
  assert.equal(m.add('0.1', '0.2'), '0.3');
  assert.equal(m.sub('9007199254740993', '9007199254740992'), '1');
  assert.equal(m.fromRational('1/3'), '0.' + '3'.repeat(80));
  assert.equal(m.mul('0.' + '3'.repeat(80), '3'), '0.' + '9'.repeat(80));
  const half = '0.' + '0'.repeat(79) + '5';
  assert.equal(m.add('1.' + '0'.repeat(78) + '2', half), '1.' + '0'.repeat(78) + '2');
  assert.equal(m.add('1.' + '0'.repeat(78) + '3', half), '1.' + '0'.repeat(78) + '4');
  assert.equal(m.sub('-1.' + '0'.repeat(78) + '3', half), '-1.' + '0'.repeat(78) + '4');
  assert.equal(m.add('9.' + '9'.repeat(79), half), '10');
  assert.equal(m.display('1.005', 'CAD'), '1.00');
  assert.equal(m.display('-1.015', 'CAD'), '-1.02');
  assert.equal(m.display('123.5', 'JPY'), '124');
  assert.equal(m.div('-2', '-4'), '0.5');
  assert.equal(m.sub('1.' + '0'.repeat(78) + '1', '1'), '0.' + '0'.repeat(78) + '1');
});

test('native financial bounds and physical-number boundary fail closed', () => {
  const m = new FinancialArithmetic();
  assert.equal(m.physical(1e-7), '0.0000001');
  assert.equal(m.physical(-1e-7), '-0.0000001');
  assert.throws(() => m.physical(1e-200), /underflow/);
  assert.throws(() => m.physical(Infinity), /finite/);
  assert.throws(() => m.physical(1e16), /finite/);
  assert.throws(() => m.normalize('1e2'), /decimal/);
  assert.throws(() => m.normalize(1), /decimal/);
  assert.throws(() => m.div('1', '0'), /zero/);
  assert.throws(() => m.mul('1' + '0'.repeat(79), '1' + '0'.repeat(22)), /overflow/);
  assert.throws(() => m.mul('0.' + '0'.repeat(99) + '1', '0.1'), /underflow/);
  // (1 + 10^-79)(1 - 10^-79) * 10^-100 rounds to 10^-100.
  const x = '0.' + '0'.repeat(49) + '1' + '0'.repeat(78) + '1';
  const y = '0.' + '0'.repeat(50) + '9'.repeat(79);
  assert.equal(m.mul(x, y), '0.' + '0'.repeat(99) + '1');
  assert.throws(() => m.mul('0.' + '0'.repeat(49) + '1', '0.' + '0'.repeat(50) + '9'), /underflow/);
  assert.throws(() => m.display('1', 'XXX'), /currency/);
});

test('native rational tokens remain exact, bounded and owned by one request', () => {
  const r = new RationalArithmetic(), other = new RationalArithmetic();
  const a = r.signed('-2/4'), b = r.decimal('0.25');
  assert.equal(a.text, '-1/2');
  assert.equal(r.add(a, b).text, '-1/4');
  assert.equal(r.sub(b, a).text, '3/4');
  assert.equal(r.mul(a, b).text, '-1/8');
  assert.equal(r.div(a, b).text, '-2');
  assert.throws(() => other.text(a), /different arithmetic request/);
  assert.throws(() => r.div(a, r.signed('0')), /zero/);
  assert.throws(() => r.mul(r.signed('9'.repeat(40)), r.signed('9'.repeat(40))), /bound/);
  const limited = new RationalArithmetic(undefined, { maxOperations: 2 });
  const one = limited.signed('1'), two = limited.signed('2');
  assert.throws(() => limited.add(one, two), /budget/);
});

test('actual engine normalizes the existing assumption-only scenario without schema authority', () => {
  // This path does not call the generated composition/provenance validators.
  // Fail if it starts needing them. This is not a flow/evaluation qualification.
  const unavailable = () => { throw new Error('Generated validator unavailable'); };
  const contracts = { elements: [], validateComposition: unavailable, validateProvenance: unavailable };
  const engine = new EconomicsEngine(contracts);
  const scenario = costScenario();
  const normalized = engine.scenario(scenario);
  assert.equal(normalized.currency, 'CAD');
  assert.equal(normalized.stockPrices[0].replacement.value, '2');
  assert.equal(normalized.stockPrices[0].minimumOrder, '5');
  assert.equal(normalized.categories.length, 14);
  assert.equal(Object.isFrozen(normalized), true);
  scenario.stockPrices[0].replacement.value = '0';
  assert.throws(() => engine.scenario(scenario), /rationale/);
});
