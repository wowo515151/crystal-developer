import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';
const projectTypeRoots = ['packages/projects/src/store.ts', 'packages/projects/src/dexie.ts', 'tests/projects/cases.ts', 'apps/headless/src/project-session.ts', 'apps/headless/src/project-manifest.ts', 'tests/projects/session-cases.ts'];
const researchPackageTypeRoots = ['packages/projects/src/research-package.ts', 'apps/headless/src/project-research-package.ts', 'tests/projects/project-research-package-cases.ts'];
const stagingTypeRoots = ['apps/headless/src/research-import-staging.ts'];
const archiveTypeRoots = ['apps/headless/src/import-package-archive.ts'];
const r1DomTypeRoots = ['apps/headless/src/r1-workbench.ts', 'apps/headless/src/r1-bootstrap.ts', 'apps/headless/src/workbench-session.ts', 'apps/headless/src/project-import-compat.ts', 'tests/runtime/build-assets.d.ts'];
const projectCaseFiles = ['tests/projects/research-import-staging.test.mjs', 'tests/projects/import-package-archive.test.mjs'];
const nonTypeFiles = ['.github/workflows/project-import-precommit.yml', 'docs/project-research-package.md', ...projectCaseFiles];
const typeRoots = [...projectTypeRoots, ...researchPackageTypeRoots, ...stagingTypeRoots, ...archiveTypeRoots, ...r1DomTypeRoots];
const sourceFiles = [...typeRoots, ...nonTypeFiles, 'scripts/check-projects.mjs'];
const report = { schema: 1, task: 'CD-044', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [], limitations: ['Native project semantics only. Actual Dexie reload, browser cache eviction and workbench integration need separate browser verification.'] };
function save() { mkdirSync('project-evidence', { recursive: true }); writeFileSync('project-evidence/report.json', JSON.stringify(report, null, 2) + '\n'); }
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  report.sourcePinGroups = { projectTypeRoots, researchPackageTypeRoots, stagingTypeRoots, archiveTypeRoots, r1DomTypeRoots, nonTypeFiles };
  report.sourceHashes = Object.fromEntries(sourceFiles.map(file => [file, createHash('sha256').update(readFileSync(file)).digest('hex')])); save();
  const { default: ts } = await import('typescript');
  const common = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true,
    allowSyntheticDefaultImports: true, jsx: ts.JsxEmit.ReactJSX, baseUrl: process.cwd(),
    paths: Object.fromEntries(['colors', 'GLViewer', 'GLShape', 'Label', 'specs', 'GLModel', 'WebGL', 'WebGL/*']
      .map(name => [name, ['node_modules/3dmol/build/types/' + name]])) };
  const projectProgram = ts.createProgram(projectTypeRoots, { ...common, types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] });
  const researchPackageProgram = ts.createProgram(researchPackageTypeRoots, { ...common, types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] });
  const stagingProgram = ts.createProgram(stagingTypeRoots, { ...common, types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] });
  const archiveProgram = ts.createProgram(archiveTypeRoots, { ...common, types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] });
  const r1Program = ts.createProgram(r1DomTypeRoots, { ...common, types: ['vite/client'], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] });
  const diagnostics = (name, program) => ts.getPreEmitDiagnostics(program).map(item => {
    const relative = item.file ? path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/') : undefined;
    const file = relative && !relative.startsWith('/') && relative.split('/').every(part => /^[A-Za-z0-9_@.+-]+$/.test(part) && part !== '.' && part !== '..') ? relative : undefined;
    const position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
    return { program: name, code: item.code, ...(file ? { file } : {}), ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
  });
  report.typeDiagnostics = [...diagnostics('project-native', projectProgram), ...diagnostics('research-package', researchPackageProgram),
    ...diagnostics('research-import-staging', stagingProgram), ...diagnostics('import-package-archive', archiveProgram), ...diagnostics('r1-dom', r1Program)];
  save(); assert.deepEqual(report.typeDiagnostics, []);
  const validators = await import('../packages/contracts/generated/validators.mjs');
  const { runProjectCases } = await import('../tests/projects/cases.ts');
  await runProjectCases({ hash: async value => createHash('sha256').update(value).digest('hex'), timestamp: () => '2026-12-01T06:00:00.000Z', contracts: validators }, name => { report.checks.push(name); save(); });
  const { runProjectSessionCases } = await import('../tests/projects/session-cases.ts');
  await runProjectSessionCases({ hash: async value => createHash('sha256').update(value).digest('hex'), timestamp: () => '2026-12-01T06:00:00.000Z', contracts: validators }, name => { report.checks.push(name); save(); });
  const { runProjectResearchPackageCases } = await import('../tests/projects/project-research-package-cases.ts');
  await runProjectResearchPackageCases({ hash: async value => createHash('sha256').update(value).digest('hex'), timestamp: () => '2026-12-01T06:00:00.000Z', contracts: validators }, name => { report.checks.push(name); save(); });
  const { spawnSync } = await import('node:child_process');
  for (const [file, field, expected] of [
    ['tests/projects/research-import-staging.test.mjs', 'researchImportStagingTests', 12],
    ['tests/projects/import-package-archive.test.mjs', 'importPackageArchiveTests', 9],
  ]) {
    const result = spawnSync(process.execPath, ['--test', file], { encoding: 'utf8', timeout: 30000, maxBuffer: 1048576 });
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
    const summary = { exitCode: result.status, signal: result.signal,
      tests: Number(output.match(/ℹ tests (\d+)/)?.[1] ?? output.match(/# tests (\d+)/)?.[1] ?? 0),
      passed: Number(output.match(/ℹ pass (\d+)/)?.[1] ?? output.match(/# pass (\d+)/)?.[1] ?? 0),
      failed: Number(output.match(/ℹ fail (\d+)/)?.[1] ?? output.match(/# fail (\d+)/)?.[1] ?? (result.status === 0 ? 0 : 1)) };
    report[field] = summary; save();
    assert.equal(result.status, 0, field + ' failed');
    assert.equal(summary.tests, expected, field + ' count changed');
    assert.equal(summary.passed, expected, field + ' did not all pass');
    assert.equal(summary.failed, 0, field + ' failed');
    report.checks.push(`${expected} synthetic ${field} cases passed; payloads and logs are not retained`); save();
  }
  report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = browserErrorMetadata(error); process.exitCode = 1; }
save();
