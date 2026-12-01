import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';
const projectTypeRoots = ['packages/projects/src/store.ts', 'packages/projects/src/dexie.ts', 'tests/projects/cases.ts', 'apps/headless/src/project-session.ts', 'apps/headless/src/project-manifest.ts', 'tests/projects/session-cases.ts'];
const researchPackageTypeRoots = ['packages/projects/src/research-package.ts', 'apps/headless/src/project-research-package.ts', 'tests/projects/project-research-package-cases.ts'];
const r1DomTypeRoots = ['apps/headless/src/r1-workbench.ts', 'apps/headless/src/project-import-compat.ts', 'tests/runtime/build-assets.d.ts'];
const nonTypeFiles = ['.github/workflows/project-import-precommit.yml', 'docs/project-research-package.md'];
const typeRoots = [...projectTypeRoots, ...researchPackageTypeRoots, ...r1DomTypeRoots];
const sourceFiles = [...typeRoots, ...nonTypeFiles, 'scripts/check-projects.mjs'];
const report = { schema: 1, task: 'CD-044', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [], limitations: ['Native project semantics only. Actual Dexie reload, browser cache eviction and workbench integration need separate browser verification.'] };
function save() { mkdirSync('project-evidence', { recursive: true }); writeFileSync('project-evidence/report.json', JSON.stringify(report, null, 2) + '\n'); }
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  report.sourcePinGroups = { projectTypeRoots, researchPackageTypeRoots, r1DomTypeRoots, nonTypeFiles };
  report.sourceHashes = Object.fromEntries(sourceFiles.map(file => [file, createHash('sha256').update(readFileSync(file)).digest('hex')])); save();
  const { default: ts } = await import('typescript');
  const common = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true,
    allowSyntheticDefaultImports: true, jsx: ts.JsxEmit.ReactJSX, baseUrl: process.cwd(),
    paths: Object.fromEntries(['colors', 'GLViewer', 'GLShape', 'Label', 'specs', 'GLModel', 'WebGL', 'WebGL/*']
      .map(name => [name, ['node_modules/3dmol/build/types/' + name]])) };
  const projectProgram = ts.createProgram(projectTypeRoots, { ...common, types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] });
  const researchPackageProgram = ts.createProgram(researchPackageTypeRoots, { ...common, types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] });
  const r1Program = ts.createProgram(r1DomTypeRoots, { ...common, types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] });
  const diagnostics = (name, program) => ts.getPreEmitDiagnostics(program).map(item => {
    const relative = item.file ? path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/') : undefined;
    const file = relative && !relative.startsWith('/') && relative.split('/').every(part => /^[A-Za-z0-9_@.+-]+$/.test(part) && part !== '.' && part !== '..') ? relative : undefined;
    const position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
    return { program: name, code: item.code, ...(file ? { file } : {}), ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
  });
  report.typeDiagnostics = [...diagnostics('project-native', projectProgram), ...diagnostics('research-package', researchPackageProgram), ...diagnostics('r1-dom', r1Program)];
  save(); assert.deepEqual(report.typeDiagnostics, []);
  const validators = await import('../packages/contracts/generated/validators.mjs');
  const { runProjectCases } = await import('../tests/projects/cases.ts');
  await runProjectCases({ hash: async value => createHash('sha256').update(value).digest('hex'), timestamp: () => '2026-12-01T06:00:00.000Z', contracts: validators }, name => { report.checks.push(name); save(); });
  const { runProjectSessionCases } = await import('../tests/projects/session-cases.ts');
  await runProjectSessionCases({ hash: async value => createHash('sha256').update(value).digest('hex'), timestamp: () => '2026-12-01T06:00:00.000Z', contracts: validators }, name => { report.checks.push(name); save(); });
  const { runProjectResearchPackageCases } = await import('../tests/projects/project-research-package-cases.ts');
  await runProjectResearchPackageCases({ hash: async value => createHash('sha256').update(value).digest('hex'), timestamp: () => '2026-12-01T06:00:00.000Z', contracts: validators }, name => { report.checks.push(name); save(); });
  report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = browserErrorMetadata(error); process.exitCode = 1; }
save();
