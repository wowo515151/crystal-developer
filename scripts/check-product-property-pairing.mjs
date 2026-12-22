import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

// Only fixed phase names reach the official step output. No fixture data or
// exception text is published. Observe bootstrap failures before imports.
const phases = ['GUARDS', 'TYPES', 'PAIRING', 'FIXTURE', 'BUILD', 'BUILD_SPECIES', 'BUILD_PROCESS', 'BUILD_SCENARIO',
  'BUILD_TRANSPORT', 'BUILD_INDEX', 'BUILD_SEARCH', 'BUILD_FLOW', 'BUILD_COST', 'ALTER', 'SPECIMENS', 'PROPERTIES',
  'RECIPES', 'PACK', 'LOAD', 'LOAD_PARTIAL', 'STUDIES', 'OPEN', 'SEARCH', 'PLAN', 'COST', 'VIEW', 'ASSERT',
  'STATUS', 'PAIR', 'ADMISSION', 'EVIDENCE', 'UNSUPPORTED', 'PASS'];
const codes = ['ERR_ASSERTION', 'DATA_CORRUPT', 'RESOURCE_LIMIT', 'VALIDATION_FAILED', 'UNSUPPORTED_CAPABILITY',
  'UNSUPPORTED', 'SYNTHETIC_REFERENCE_REJECTED', 'COVERAGE_UNAVAILABLE', 'TYPE_ERROR', 'OTHER'];
let lastPhase;
const phase = name => {
  assert.ok(phases.includes(name) || /^LOAD_(COMPOSITIONS|PHASES|SPECIMENS|PROPERTIES|RECIPES|INDEX|OTHER)_(DATA_CORRUPT|RESOURCE_LIMIT|CANCELLED|UNSUPPORTED_CAPABILITY|COVERAGE_UNAVAILABLE|OTHER)$/.test(name));
  lastPhase = name;
  appendFileSync(process.env.GITHUB_OUTPUT, 'phase=' + name + '\n');
};
phase('GUARDS');
assertHostedEnvironment();
assertNoRootExtensions(process.cwd());
assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/);
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
const mode = process.argv[2];
assert.ok(mode === 'types' || mode === 'pairing' || mode === 'film' || mode === 'piece');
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
if (diagnostics.length) {
  // Publish only a bounded compiler code and an allowlisted first-party location.
  const first = diagnostics[0];
  const file = first.file?.fileName.replaceAll('\\', '/') ?? '';
  const location = file.endsWith('/apps/headless/src/r1-science.ts') ? 'R1' :
    file.endsWith('/packages/applications/src/product-form-cost-context.ts') ? 'FORM' : 'OTHER';
  const line = first.file && first.start !== undefined ? first.file.getLineAndCharacterOfPosition(first.start).line + 1 : 0;
  assert.ok(Number.isSafeInteger(first.code) && first.code >= 1000 && first.code <= 99999 && line <= 99999);
  appendFileSync(process.env.GITHUB_OUTPUT, `typeIssue=TS${first.code}_${location}_${line}\n`);
}
assert.equal(diagnostics.length, 0, 'Strict type diagnostics present');
} else {
phase('PAIRING');
const validators = { ...await import('../packages/contracts/generated/validators.mjs'),
  elements: JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum };
const { default: Fraction } = await import('fraction.js');
const { default: Decimal } = await import('decimal.js');
const { checkProductPropertyPairing } = await import('../tests/r1-native/product-property-pairing.mjs');
try {
  const result = await checkProductPropertyPairing({ validators, Fraction, Decimal, checkpoint: phase }, mode === 'film' ? 'film' : mode === 'piece' ? 'ceramic-piece' : 'ceramic');
  assert.deepEqual(result, { matched: 2, missingContext: 2, unsupportedTransport: true,
    ...(mode === 'piece' ? { pieceBindings: 2, pieceAbstentions: 4 } : {}) });
  if (mode === 'film') {
    const conflict = await checkProductPropertyPairing({ validators, Fraction, Decimal, checkpoint: phase }, 'film-conflict');
    assert.deepEqual(conflict, { matched: 0, missingContext: 2, unsupportedTransport: true });
  }
} catch (error) {
  const code = codes.includes(error?.code) ? error.code : error instanceof TypeError ? 'TYPE_ERROR' : 'OTHER';
  appendFileSync(process.env.GITHUB_OUTPUT, 'phase=' + lastPhase + '_' + code + '\n');
  throw new Error('CD066_FIXED_CHECK_FAILED');
}
}
phase('PASS');
