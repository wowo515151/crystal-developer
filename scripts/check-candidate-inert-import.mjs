import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { generateNativeContracts } from './generate-contracts-native.mjs';

// Import and inspect inert records only. Candidate authority is never invoked.
const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
assert.equal(existsSync(path.join(root, 'apps/web/owned-workbench/assets.mjs')), false);
const files = generateNativeContracts();
const temporary = mkdtempSync(path.join(tmpdir(), 'candidate-inert-import-'));
const validator = path.join(temporary, 'validators.mjs');
writeFileSync(validator, files['packages/contracts/generated/validators.mjs'], { flag: 'wx' });
const hook = registerHooks({ resolve(specifier, context, next) {
  if (specifier.startsWith('node:')) return next(specifier, context);
  if (!specifier.startsWith('.') && !specifier.startsWith('file:')) throw Error('Foreign import held');
  const target = path.resolve(fileURLToPath(new URL(specifier, context.parentURL)));
  if (target === path.join(root, 'packages/contracts/generated/validators.mjs'))
    return { url: pathToFileURL(validator).href, shortCircuit: true };
  if (!target.startsWith(root + path.sep) || target.split(path.sep).includes('node_modules')) throw Error('Outside owned graph');
  return next(specifier, context);
} });
try {
  const sdk = await import(pathToFileURL(path.join(root, 'packages/sdk/src/candidate-proposals.ts')).href);
  const result = await sdk.inspectCandidateTerminalEvidence([]);
  assert.deepEqual(result, { entries: [], authority: 'none', executed: false });
  console.log('CANDIDATE_INERT_IMPORT_PASSED');
} finally {
  hook.deregister(); unlinkSync(validator); rmdirSync(temporary);
}
