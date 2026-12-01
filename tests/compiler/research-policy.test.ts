import test from 'node:test';
import assert from 'node:assert/strict';
import { compilerPolicyFixtures, runCompilerPolicyChecks } from '../../scripts/check-compiler-policy.mjs';

test('real TypeScript AST and full semantic research-policy corpus', async () => {
  const result = await runCompilerPolicyChecks();
  assert.equal(result.fixtures.length, compilerPolicyFixtures.length);
  assert.ok(result.fixtures.some(fixture => fixture.accepted));
  assert.ok(result.fixtures.some(fixture => !fixture.accepted));
  assert.ok(result.checks.includes('emitted code never executed'));
});
