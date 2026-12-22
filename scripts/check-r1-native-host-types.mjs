import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

// Report the exact strict native-host boundary without printing diagnostic text
// or source bodies. OPEN is a finding, never a successful host typecheck.
assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/);
const { default: ts } = await import('typescript'); assert.equal(ts.version, '5.9.3');
const program = ts.createProgram(['apps/headless/src/r1-native.ts', 'tests/r1-native/thermoelectric-leg-sdk.ts',
  'packages/sdk/generated/crystal.d.ts'], {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true,
  allowSyntheticDefaultImports: true, types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'],
});
const diagnostics = ts.getPreEmitDiagnostics(program);
assert.ok(diagnostics.length < 10000);
const locations = diagnostics.slice(0, 5).map(d => {
  const relative = d.file ? path.relative(process.cwd(), d.file.fileName).replaceAll('\\', '/') : '';
  const file = /^(?:apps\/headless|packages\/[a-z-]+)\/src\/[A-Za-z0-9_.-]+$/.test(relative)
    ? path.basename(relative).replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 32) : 'OTHER';
  const line = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : 0;
  assert.ok(d.code >= 1000 && d.code < 100000 && line < 100000);
  return `TS${d.code}_${file}_L${line}`;
});
const report = diagnostics.length ? `OPEN_${diagnostics.length}_${locations.join('_')}` : 'PASS';
assert.match(report, /^[A-Za-z0-9_.-]{1,230}$/);
appendFileSync(process.env.GITHUB_OUTPUT, 'report=' + report + '\n');
