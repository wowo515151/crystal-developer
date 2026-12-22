import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

// Only fixed phase names reach the official step output. No fixture data or
// exception text is published. Observe bootstrap failures before imports.
const phase = name => {
  assert.ok(['GUARDS', 'TYPES', 'PAIRING', 'FIXTURE', 'BUILD', 'ALTER', 'PACK', 'LOAD', 'OPEN', 'SEARCH', 'PLAN', 'COST', 'VIEW', 'ASSERT', 'PASS'].includes(name));
  appendFileSync(process.env.GITHUB_OUTPUT, 'phase=' + name + '\n');
};
phase('GUARDS');
assertHostedEnvironment();
assertNoRootExtensions(process.cwd());
assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/);
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
const mode = process.argv[2];
assert.ok(mode === 'types' || mode === 'pairing');
if (mode === 'types') {
phase('TYPES');
const { default: ts } = await import('typescript');
assert.equal(ts.version, '5.9.3');
const program = ts.createProgram(['apps/headless/src/r1-science.ts'], {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true,
  skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true,
  allowSyntheticDefaultImports: true, types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'],
});
const diagnostics = ts.getPreEmitDiagnostics(program);
assert.equal(diagnostics.length, 0, 'Strict type diagnostics present');
} else {
phase('PAIRING');
const validators = { ...await import('../packages/contracts/generated/validators.mjs'),
  elements: JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum };
const { default: Fraction } = await import('fraction.js');
const { default: Decimal } = await import('decimal.js');
const { checkProductPropertyPairing } = await import('../tests/r1-native/product-property-pairing.mjs');
const result = await checkProductPropertyPairing({ validators, Fraction, Decimal, checkpoint: phase });
assert.deepEqual(result, { matched: 2, missingContext: 2 });
}
phase('PASS');
