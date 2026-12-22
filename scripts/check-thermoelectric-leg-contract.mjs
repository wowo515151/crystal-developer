import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

const phases = ['GUARDS', 'TYPES', 'PAIRING', 'FIXTURE', 'BUILD', 'BUILD_SPECIES', 'BUILD_PROCESS',
  'BUILD_SCENARIO', 'BUILD_TRANSPORT', 'BUILD_INDEX', 'BUILD_SEARCH', 'BUILD_FLOW', 'BUILD_COST',
  'ALTER', 'PACK', 'LOAD', 'LOAD_PARTIAL', 'STUDIES', 'OPEN', 'PLAN', 'COST', 'VIEW', 'PASS'];
const codes = ['ERR_ASSERTION', 'DATA_CORRUPT', 'RESOURCE_LIMIT', 'VALIDATION_FAILED', 'UNSUPPORTED_CAPABILITY',
  'UNSUPPORTED', 'SYNTHETIC_REFERENCE_REJECTED', 'COVERAGE_UNAVAILABLE', 'TYPE_ERROR', 'OTHER'];
let last;
const phase = name => {
  assert.ok(phases.includes(name) || /^LOAD_(COMPOSITIONS|PHASES|SPECIMENS|PROPERTIES|RECIPES|INDEX|OTHER)_(DATA_CORRUPT|RESOURCE_LIMIT|CANCELLED|UNSUPPORTED_CAPABILITY|COVERAGE_UNAVAILABLE|OTHER)$/.test(name));
  last = name; appendFileSync(process.env.GITHUB_OUTPUT, 'phase=' + name + '\n');
};
phase('GUARDS'); assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/);
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
const mode = process.argv[2];
assert.ok(mode === 'types' || mode === 'native');
try {
  if (mode === 'types') {
    phase('TYPES');
    const { default: ts } = await import('typescript'); assert.equal(ts.version, '5.9.3');
    const program = ts.createProgram(['apps/headless/src/r1-native.ts', 'packages/runner/src/bridge.ts',
      'tests/r1-native/thermoelectric-leg-sdk.ts', 'packages/sdk/generated/crystal.d.ts'], {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
      strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true,
      allowSyntheticDefaultImports: true, types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'],
    });
    const all = ts.getPreEmitDiagnostics(program);
    // The pre-existing Chain B .mjs import has no declaration. Keep this
    // unrelated baseline diagnostic exact; every other diagnostic still fails.
    const isExistingChainBDeclaration = diagnostic => diagnostic.code === 7016 &&
      diagnostic.file?.fileName.replaceAll('\\', '/').endsWith('/apps/headless/src/chain-b-replay.ts') &&
      diagnostic.start !== undefined && diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line === 6 &&
      ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n').includes('../../web/chain-b/issued.mjs');
    const diagnostics = all.filter(diagnostic => !isExistingChainBDeclaration(diagnostic));
    if (diagnostics.length) {
      const first = diagnostics[0], file = first.file?.fileName.replaceAll('\\', '/') ?? '';
      const location = file.endsWith('/r1-native.ts') ? 'NATIVE' : file.endsWith('/r1-science.ts') ? 'R1' :
        file.endsWith('/catalogue.ts') ? 'CATALOGUE' : file.endsWith('/thermoelectric-leg-sdk.ts') ? 'SDK' :
        file.endsWith('/product-form-cost-context.ts') ? 'FORM' : 'OTHER';
      const line = first.file && first.start !== undefined ? first.file.getLineAndCharacterOfPosition(first.start).line + 1 : 0;
      assert.ok(Number.isSafeInteger(first.code) && first.code >= 1000 && first.code <= 99999 && line <= 99999);
      appendFileSync(process.env.GITHUB_OUTPUT, `typeIssue=TS${first.code}_${location}_${line}\n`);
    }
    assert.equal(diagnostics.length, 0, 'Strict type diagnostics present');
  } else {
    phase('PAIRING');
    const validators = { ...await import('../packages/contracts/generated/validators.mjs'),
      elements: JSON.parse((await import('node:fs')).readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum };
    const { default: Fraction } = await import('fraction.js'), { default: Decimal } = await import('decimal.js');
    const { checkThermoelectricLegContract } = await import('../tests/r1-native/thermoelectric-leg-contract.mjs');
    assert.deepEqual(await checkThermoelectricLegContract({ validators, Fraction, Decimal, checkpoint: phase }),
      { positive: 2, noScaledCount: 2, legacy: 2, incompatible: 2, unsupported: 3 });
  }
  phase('PASS');
} catch (error) {
  const code = codes.includes(error?.code) ? error.code : error instanceof TypeError ? 'TYPE_ERROR' : 'OTHER';
  appendFileSync(process.env.GITHUB_OUTPUT, 'phase=' + last + '_' + code + '\n');
  throw new Error('CD066_FIXED_CHECK_FAILED');
}
