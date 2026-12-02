import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

const sources = ['packages/projects/src/research-package.ts', 'apps/web/src/research-package-zip.ts',
  'tests/projects/research-package.test.mjs', 'tests/projects/research-package-zip.test.mjs',
  'scripts/check-research-package.mjs', 'docs/research-package.md', 'docs/project-research-package.md', '.github/workflows/research-package.yml'];
const dependencies = ['package-lock.json', 'packages/imports/src/json.ts', 'packages/contracts/src/json.ts',
  'packages/contracts/generated/manifest.json', 'packages/contracts/generated/dtos.d.ts',
  'scripts/acquisition.mjs', 'scripts/bootstrap-policy.mjs', 'scripts/workflow-readiness.mjs',
  'scripts/generate-contracts.mjs', 'scripts/check-contracts.mjs'];
const sha = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 1, task: 'research-package-json-and-zip-integrity', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  limitations: ['Synthetic package fixtures only; no external source, data, model, or license acquisition.',
    'ZIP transport wraps the same bounded inert JSON package. No replay, source execution, scientific admission, or legal permission decision.',
    'Hosted artifact contains hashes, counts, type codes and outcomes only; package and fixture bodies remain in the process.'],
  typeDiagnosticCount: null, typeDiagnostics: [], fixtureTests: null };
const save = () => {
  mkdirSync('research-package-evidence', { recursive: true });
  const text = JSON.stringify(report, null, 2) + '\n';
  assert.ok(Buffer.byteLength(text) <= 65536);
  writeFileSync('research-package-evidence/report.json', text);
};
let phase = 'host-guards';
try {
  assertHostedEnvironment();
  assertNoRootExtensions(process.cwd());
  assert.equal(process.versions.node, '24.22.3');
  phase = 'strict-typecheck';
  const { default: ts } = await import('typescript');
  const program = ts.createProgram(['packages/projects/src/research-package.ts', 'apps/web/src/research-package-zip.ts'], {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true,
    skipLibCheck: false, allowImportingTsExtensions: true, types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts']
  });
  const diagnostics = ts.getPreEmitDiagnostics(program);
  report.typeDiagnosticCount = diagnostics.length;
  report.typeDiagnostics = diagnostics.slice(0, 128).map(item => {
    const relative = item.file ? path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/') : undefined;
    const file = relative && !relative.startsWith('/') && relative.split('/').every(part => /^[A-Za-z0-9_@.+-]+$/.test(part) && part !== '.' && part !== '..') ? relative : undefined;
    const position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
    return { code: item.code, ...(file ? { file } : {}), ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
  });
  assert.equal(diagnostics.length, 0, 'strict type check failed');
  phase = 'first-party-fixtures';
  const result = spawnSync(process.execPath, ['--test', 'tests/projects/research-package.test.mjs', 'tests/projects/research-package-zip.test.mjs'], {
    encoding: 'utf8', timeout: 30000, maxBuffer: 1024 * 1024
  });
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  report.fixtureTests = {
    exitCode: result.status,
    passed: Number(output.match(/ℹ pass (\d+)/)?.[1] ?? output.match(/# pass (\d+)/)?.[1] ?? 0),
    failed: Number(output.match(/ℹ fail (\d+)/)?.[1] ?? output.match(/# fail (\d+)/)?.[1] ?? (result.status === 0 ? 0 : 1))
  };
  assert.equal(result.status, 0, 'first-party fixtures failed');
  assert.equal(report.fixtureTests.failed, 0);
  report.state = 'succeeded';
} catch (error) {
  report.state = 'failed';
  report.failure = { phase, code: /^[A-Z0-9_]{1,64}$/.test(error?.code ?? '') ? error.code : 'CHECK_FAILED' };
  process.exitCode = 1;
}
report.sourceHashes = Object.fromEntries(sources.map(file => [file, sha(readFileSync(file))]));
report.dependencyHashes = Object.fromEntries(dependencies.map(file => [file, sha(readFileSync(file))]));
save();
