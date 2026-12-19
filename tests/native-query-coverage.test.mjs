import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { generateNativeContracts } from '../scripts/generate-contracts-native.mjs';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const sha = value => createHash('sha256').update(value).digest('hex');
const generated = generateNativeContracts()['packages/contracts/generated/validators.mjs'];
const temp = mkdtempSync(path.join(tmpdir(), 'crystal-native-query-'));
const validatorPath = path.join(temp, 'validators.mjs');
writeFileSync(validatorPath, generated, { flag: 'wx' });
const graph = new Map();
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('node:')) return next(specifier, context);
    if (!specifier.startsWith('.') && !specifier.startsWith('file:')) throw Error('Foreign import held: ' + specifier);
    const target = path.resolve(fileURLToPath(new URL(specifier, context.parentURL)));
    if (target !== validatorPath && (!target.startsWith(root + path.sep) || target.split(path.sep).includes('node_modules'))) throw Error('Outside owned graph: ' + target);
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith('node:')) return next(url, context);
    const target = path.resolve(fileURLToPath(url));
    if (target === validatorPath) assert.equal(sha(readFileSync(target)), sha(generated));
    else {
      if (!target.startsWith(root + path.sep)) throw Error('Outside owned load: ' + target);
      graph.set(path.relative(root, target).replaceAll('\\', '/'), sha(readFileSync(target)));
    }
    return next(url, context);
  },
});
after(() => {
  hook.deregister(); unlinkSync(validatorPath); rmdirSync(temp);
  if (process.env.CRYSTAL_NATIVE_QUERY_EVIDENCE === '1') console.log('NATIVE_QUERY_GRAPH ' + JSON.stringify({
    validatorSHA256: sha(generated), files: Object.fromEntries([...graph].sort(([a], [b]) => a.localeCompare(b))),
  }));
});
const local = file => import(pathToFileURL(path.join(root, file)).href);
const validators = await import(pathToFileURL(validatorPath).href);
const { RationalArithmetic } = await local('packages/core/src/rational.ts');
const { runDataQueryCases } = await local('tests/data-query/cases.mjs');
const contracts = { ...validators, elements: JSON.parse(readFileSync(path.join(root, 'packages/contracts/schemas/v1/Element.schema.json'), 'utf8')).enum };
test('existing query conformance cases use native contracts and arithmetic', async () => {
  const checks = await runDataQueryCases(contracts, () => new RationalArithmetic(), row => {
    if (process.env.CRYSTAL_NATIVE_QUERY_EVIDENCE === '1') console.log('NATIVE_QUERY_EVIDENCE ' + JSON.stringify(row));
  });
  assert.ok(checks.length > 1);
  assert.ok(checks.some(row => row.name === 'partial-property-partitions-withhold-only-affected-aggregate-decisions'));
  assert.ok(checks.every(row => row.state === 'passed'));
});
