import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

const phases = ['GUARDS', 'TYPES', 'PAIRING', 'FIXTURE', 'BUILD', 'BUILD_SPECIES', 'BUILD_PROCESS',
  'BUILD_SCENARIO', 'BUILD_TRANSPORT', 'BUILD_INDEX', 'BUILD_SEARCH', 'BUILD_FLOW', 'BUILD_COST',
  'ALTER', 'PACK', 'LOAD', 'LOAD_PARTIAL', 'STUDIES', 'OPEN', 'PLAN', 'COST', 'VIEW', 'PASS',
  'WIRE', 'REJECT', 'ROUTES_0', 'ROUTES_1', 'ROUTES_2', 'ROUTES_OTHER', 'LEG_ASSERT', 'SCALED', 'LEGACY', 'INCOMPATIBLE',
  ...['VALIDATION_FAILED', 'HANDLE_INVALID', 'UNSUPPORTED', 'INTERNAL_ERROR', 'SCIENTIFIC_INVALID', 'DATA_INCOMPLETE', 'RESOURCE_LIMIT', 'UNAVAILABLE', 'OTHER'].map(code => 'BROKER_' + code),
  ...['OPEN', 'SCENARIO', 'SEARCH', 'PLAN', 'LEG', 'COST', 'PAGE', 'VIEW', 'OTHER'].flatMap(method =>
    ['VALIDATION_FAILED', 'HANDLE_INVALID', 'UNSUPPORTED', 'INTERNAL_ERROR', 'SCIENTIFIC_INVALID', 'DATA_INCOMPLETE', 'RESOURCE_LIMIT', 'UNAVAILABLE', 'OTHER'].map(code => 'BROKER_' + method + '_' + code)),
  ...['BridgeRequest', 'BridgeResponse', 'SynthesisPlanThermoelectricLegArguments', 'RouteSearchResult'].map(name => 'D_WIRE_' + name),
  ...['THERMOELECTRIC_INTENT_UNBOUND', 'SPECIMEN_PRODUCT_MISMATCH', 'HISTORY_BINDING_REJECTED', 'RECIPE_BINDING_MISSING',
    'NO_MATCHING_STATE_IN_SCOPE', 'REQUIRED_AND_INPUT_UNSUPPLIED', 'YIELD_OR_LOSS_UNKNOWN', 'FORWARD_REJECTED', 'FORWARD_UNKNOWN',
    'TARGET_BASIS_OR_MASS_MISSING', 'PROFILE_UNSUPPORTED', 'PUBLIC_NATIVE_LIMIT', 'DEPTH_LIMIT', 'RESOURCE_LIMIT', 'OTHER',
    ...['BALANCE', 'CHARGE', 'NOMINALMASS', 'DEPENDENCY', 'INVENTORY', 'PHASE', 'PROCESS', 'PRODUCTQUALITY', 'UNKNOWN', 'OTHER'].map(code => 'FORWARD_' + code)].map(code => 'D_' + code)];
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
    const program = ts.createProgram(['apps/headless/src/r1-science.ts', 'packages/runner/src/bridge.ts',
      'tests/r1-native/thermoelectric-leg-sdk.ts', 'apps/web/src/r1-thermoelectric-leg-study.ts', 'packages/sdk/generated/crystal.d.ts'], {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
      strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true,
      allowSyntheticDefaultImports: true, types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'],
    });
    // The full native host imports unrelated legacy .mjs modules without
    // declarations. Check the changed science/bridge and generated public SDK
    // strictly; the actual native handler is exercised by the broker check.
    const diagnostics = ts.getPreEmitDiagnostics(program);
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
    // The shared catalogue now accepts the explicit two-producer study.
    // Retain the existing one-producer ceramic-piece consumer unchanged.
    phase('PAIRING');
    const { checkProductPropertyPairing } = await import('../tests/r1-native/product-property-pairing.mjs');
    assert.deepEqual(await checkProductPropertyPairing({ validators, Fraction, Decimal }, 'ceramic-piece'),
      { matched: 2, missingContext: 2, unsupportedTransport: true, pieceBindings: 2, pieceAbstentions: 4 });
  }
  phase('PASS');
} catch (error) {
  const code = codes.includes(error?.code) ? error.code : error instanceof TypeError ? 'TYPE_ERROR' : 'OTHER';
  appendFileSync(process.env.GITHUB_OUTPUT, 'phase=' + last + '_' + code + '\n');
  throw new Error('CD066_FIXED_CHECK_FAILED');
}
