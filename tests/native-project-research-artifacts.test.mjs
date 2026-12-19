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
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-package-artifacts-'));
const validator = path.join(temporary, 'validators.mjs');
writeFileSync(validator, generated, { flag: 'wx' });
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('node:')) return next(specifier, context);
    if (!specifier.startsWith('.') && !specifier.startsWith('file:')) throw Error('Foreign import held');
    const target = path.resolve(fileURLToPath(new URL(specifier, context.parentURL)));
    if (target === validator) return next(specifier, context);
    if (target === path.join(root, 'packages/contracts/generated/validators.mjs'))
      return { url: pathToFileURL(validator).href, shortCircuit: true };
    if (!target.startsWith(root + path.sep) || target.split(path.sep).includes('node_modules')) throw Error('Outside owned graph');
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === pathToFileURL(validator).href) assert.equal(sha(readFileSync(validator)), sha(generated));
    return next(url, context);
  },
});
after(() => { hook.deregister(); unlinkSync(validator); rmdirSync(temporary); });
test('native research package cases preserve and verify inert artifact evidence', async () => {
  const { runProjectResearchPackageCases } = await import('./projects/project-research-package-cases.ts');
  const validators = await import(pathToFileURL(validator).href);
  const checks = [];
  await runProjectResearchPackageCases({ hash: async text => sha(text),
    timestamp: () => '2026-12-19T00:00:00.000Z', contracts: validators }, name => checks.push(name));
  assert.ok(checks.some(name => name.includes('fresh backend retains verified inert artifact evidence')));
});
