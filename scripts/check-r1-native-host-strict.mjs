import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

// Strictly enforce the complete native host. Publish only bounded source
// locations and TypeScript codes, never diagnostic text or source bodies.
let phase = 'GUARDS';
let count = 'ERROR', groups = ['ERROR_GUARDS'];
try {
assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/);
phase = 'COMPILER';
const { default: ts } = await import('typescript');
assert.equal(ts.version, '5.9.3');
phase = 'PROGRAM';
const program = ts.createProgram(['apps/headless/src/r1-native.ts', 'tests/r1-native/thermoelectric-leg-sdk.ts',
  'packages/sdk/generated/crystal.d.ts'], {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true,
  allowSyntheticDefaultImports: true, types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'],
});
phase = 'DIAGNOSTICS';
const diagnostics = ts.getPreEmitDiagnostics(program);
assert.ok(diagnostics.length <= 200);
phase = 'LOCATIONS';
const locations = diagnostics.map(d => {
  const relative = d.file ? path.relative(process.cwd(), d.file.fileName).replaceAll('\\', '/') : 'GLOBAL';
  const safe = /^(?:[A-Za-z0-9_@.-]+\/)*[A-Za-z0-9_@.-]+$/.test(relative) &&
    !relative.split('/').includes('..') && relative.length <= 100 ? relative : 'OTHER';
  const line = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : 0;
  assert.ok(d.code >= 1000 && d.code < 100000 && line < 100000);
  return `${safe}:L${line}:TS${d.code}`;
});
phase = 'GROUPS';
const batches = [];
for (const location of locations) {
  if (!batches.length || (batches.at(-1) + ',' + location).length > 170) batches.push(location);
  else batches[batches.length - 1] += ',' + location;
}
assert.ok(batches.length <= 200);
count = String(diagnostics.length); groups = batches.length ? batches : ['PASS'];
} catch {
  groups = ['ERROR_' + phase];
}
appendFileSync(process.env.GITHUB_OUTPUT, 'count=' + count + '\n');
appendFileSync(process.env.GITHUB_OUTPUT, 'groups=' + JSON.stringify(groups) + '\n');
// The workflow's enforcing job requires count zero. Keeping this reporting
// job successful makes its bounded outputs available to dependent jobs.
