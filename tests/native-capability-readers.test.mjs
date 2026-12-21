import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { generateNativeContracts } from '../scripts/generate-contracts-native.mjs';

const generated = generateNativeContracts()['packages/contracts/generated/validators.mjs'];
const target = fileURLToPath(new URL('../packages/contracts/generated/validators.mjs', import.meta.url));
const hook = registerHooks({ resolve(specifier, context, next) {
  if (specifier.startsWith('.') && fileURLToPath(new URL(specifier, context.parentURL)) === target)
    return { url: 'data:text/javascript;base64,' + Buffer.from(generated).toString('base64'), shortCircuit: true };
  return next(specifier, context);
} });
try {
  const { r1Contracts, effectiveR1Contracts } = await import('../apps/headless/src/r1-contracts.ts');
  const names = ['studies.read', 'studies.readConditionalCost', 'studies.compareNistSeebeck', 'studies.readLiuDetectorResponse'];
  const keys = ['readSharedMaterialStudy', 'readSharedStudyConditionalCost', 'compareNistSeebeckReference', 'readLiuDetectorResponse'];
  const status = (contracts, name) => contracts.registry.methods.find(m => m.name === name).availability;
  test('native reader-dependent capabilities reflect the actual supplied readers', () => {
    for (const name of names) assert.equal(status(r1Contracts, name), 'implemented');
    const absent = effectiveR1Contracts({});
    for (const name of names) assert.equal(status(absent, name), 'unavailable');
    for (let i = 0; i < keys.length; i++) {
      const one = effectiveR1Contracts({ [keys[i]]: () => {} });
      for (let j = 0; j < names.length; j++) assert.equal(status(one, names[j]), i === j ? 'implemented' : 'unavailable');
    }
    assert.equal(status(absent, 'catalog.open'), status(r1Contracts, 'catalog.open'));
    assert.equal(status(absent, 'studies.read'), 'unavailable');
  });
} finally { hook.deregister(); }
